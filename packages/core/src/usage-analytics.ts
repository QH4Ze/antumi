import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { z } from 'zod'
import { UsageEvent, UsageScanStatus, forecastUsage, type AgentAccounts, type AgentUsage, AnnualWords, type AnnualReview, type AnnualReviewParams, type ChatItem, type ConversationStage, type ModelPrice,
  type UsageFilter, type UsageHistory, type QuotaSample } from '@antumi/protocol'
import { ScanCheckpoint, type ScanRequest, type ScanRoot } from './usage-scan'
import { meteredModels, usageEvent, withoutPrice } from './usage-events'
import type { QuickDeps } from './quick-request'
import type { SmallModelJob } from './small-model-store'
import type { ProjectLookup } from './usage-projects'
import { AnnualAnswer, type AnnualRequest } from './annual-review-worker-messages'
import { ReportAnswer, type ReportRequest } from './usage-report-worker-messages'

const FileMessage = z.object({ kind: z.literal('file'), file: z.string(), reset: z.boolean(), events: z.array(UsageEvent), checkpoint: ScanCheckpoint.nullable() })
const DoneMessage = z.object({ kind: z.literal('done'), files: z.number(), errors: z.array(z.string()) })
const Sample = z.object({ at: z.number(), used: z.number(), reset: z.number().nullable() })
export type UsageAnalyticsDeps = {
  roots(): ScanRoot[]
  opencode(): string[]
  // CC Switch's ledger, which counts only where nothing else does.
  ccSwitch?(): ScanRequest['ccSwitch']
  accounts(): AgentAccounts
  stages(session?: string): ConversationStage[]
  changed(): void
  cursor?(): Promise<UsageEvent[]>
  projects?(): ProjectLookup
  // The agent sessions that ran on a model provider, for what was recorded before UsageEvent.unpriced.
  routed?(): Set<string>
  // Prices for the models the bundled tables do not name.
  prices?(): Promise<readonly ModelPrice[]>
}

export class UsageAnalytics {
  private readonly db: DatabaseSync
  private worker: Worker | null = null
  private timer: ReturnType<typeof setInterval> | undefined
  private scanning: Promise<void> | null = null
  private rebuilding: Promise<void> | null = null
  private stopped = false
  private scanStatus: UsageScanStatus = { running: false, updatedAt: null, files: 0, errors: [] }
  private readonly starts = new Map<string, number>()
  private readonly reports = new Set<Worker>()
  // The repository each folder was found in, which still answers once a worktree is gone.
  private readonly folders = new Map<string, string>()

  constructor(private readonly file: string, private readonly deps: UsageAnalyticsDeps, private readonly now: () => number = Date.now) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  start(): void {
    void this.scan()
    this.timer = setInterval(() => void this.scan(), 60_000)
    this.timer.unref()
  }

  async close(): Promise<void> {
    this.stopped = true
    clearInterval(this.timer)
    await Promise.all([this.worker, ...this.reports].map((worker) => worker?.terminate()))
    await this.scanning
    await this.rebuilding
    this.db.close()
  }

  status(): UsageScanStatus { return this.scanStatus }

  quick(facts: Parameters<NonNullable<QuickDeps['observe']>>[0], origin: 'quick' | 'warmup' = 'quick'): void {
    if (this.stopped) return
    const id = facts.id ?? randomUUID()
    const previous = this.db.prepare('SELECT data FROM usage_records WHERE file=? LIMIT 1').get(`${origin}:${id}`)
    if (previous) return
    const events = meteredModels(facts.metering).map((tokens, index) => {
      const event = usageEvent(facts.agent, `${origin}:${id}/${index}`, facts.endedAt ?? this.now(), { session: null, model: tokens.model, cwd: null, turn: null }, tokens,
        { origin, source: 'antumi', account: facts.account, identity: facts.identity, startedAt: facts.startedAt })
      return facts.unpriced ? withoutPrice(event) : event
    })
    this.put(`${origin}:${id}`, events); this.deps.changed()
  }

  catchUp(items: (stage: ConversationStage) => ChatItem[], jobs: readonly SmallModelJob[]): Promise<void> {
    this.rebuilding ??= this.rebuild(items, jobs).finally(() => { this.rebuilding = null })
    return this.rebuilding
  }

  private async rebuild(items: (stage: ConversationStage) => ChatItem[], jobs: readonly SmallModelJob[]): Promise<void> {
    for (const stage of this.deps.stages()) {
      if (this.stopped) return
      if (stage.endedAt === null || this.db.prepare('SELECT stage FROM usage_rebuilt_stages WHERE stage=?').get(stage.id)) continue
      this.observe(stage, items(stage))
      this.db.prepare('INSERT OR IGNORE INTO usage_rebuilt_stages(stage) VALUES (?)').run(stage.id)
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    for (const job of jobs) {
      if (this.stopped) return
      if (job.kind !== 'helper' && job.endedAt !== null && job.metering) this.quick({
        id: job.id, endedAt: job.endedAt, agent: job.agent, account: null, identity: null, startedAt: job.startedAt, metering: job.metering,
        unpriced: job.prices.length === 0
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
  }

  private identity(stage: ConversationStage): string | null {
    const saved = this.db.prepare('SELECT identity FROM usage_stage_identities WHERE stage = ?').get(stage.id)
    if (saved) return typeof saved.identity === 'string' ? saved.identity : null
    const identity = stage.endedAt === null ? this.deps.accounts().accounts.find((account) => account.agent === stage.agent && account.id === stage.account)?.email ?? null : null
    this.db.prepare('INSERT OR IGNORE INTO usage_stage_identities(stage,identity) VALUES (?,?)').run(stage.id, identity)
    return identity
  }

  attribute(event: UsageEvent, stageCache?: Map<string, readonly ConversationStage[]>): UsageEvent {
    if (!event.session || (event.origin !== 'transcript' && event.origin !== 'cursor')) return event
    let stages = stageCache?.get(event.session)
    if (!stages) {
      stages = this.deps.stages(event.session)
      stageCache?.set(event.session, stages)
    }
    const candidates = stages.filter((stage) => stage.agent === event.agent && stage.providerSessionId === event.session &&
      event.at >= stage.startedAt && event.at <= (stage.endedAt ?? Infinity))
    const stage = candidates.length === 1 ? candidates[0] : undefined
    if (!stage) return event
    const owned: UsageEvent = { ...event, source: 'antumi', account: stage.account ?? (event.origin === 'cursor' ? 'default' : null), identity: this.identity(stage) ?? event.identity }
    return stage.route ? withoutPrice(owned) : owned
  }

  put(file: string, events: readonly UsageEvent[], reset = false): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (reset) this.db.prepare('DELETE FROM usage_records WHERE file = ?').run(file)
      const insert = this.db.prepare('INSERT INTO usage_records(file,id,at,data) VALUES (?,?,?,?) ON CONFLICT(file,id) DO UPDATE SET at=excluded.at,data=excluded.data')
      const stageCache = new Map<string, readonly ConversationStage[]>()
      for (const event of events) {
        const attributed = this.attribute(event, stageCache)
        insert.run(file, `${event.agent}/${event.id}`, event.at, JSON.stringify(attributed))
      }
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }

  observe(stage: ConversationStage, items: readonly ChatItem[]): void {
    if (this.stopped) return
    for (const item of items) {
      if (item.kind === 'user') this.starts.set(stage.id, item.at)
      if (item.kind !== 'turn' || !item.metering) continue
      const events = meteredModels(item.metering).map((tokens, index) => {
        const event = usageEvent(stage.agent, `live:${stage.id}/${item.id}/${index}`, item.at,
        { session: stage.providerSessionId, model: tokens.model, cwd: null, turn: item.providerRef ?? item.id }, tokens, {
          origin: 'live', ownTurn: true, source: 'antumi', account: stage.account ?? null, identity: this.identity(stage),
          startedAt: item.durationMs === null ? this.starts.get(stage.id) ?? stage.startedAt : item.at - item.durationMs
        })
        return stage.route ? withoutPrice(event) : event
      })
      this.put(`live:${stage.id}/${item.id}`, events, true)
      this.starts.delete(stage.id)
    }
  }

  observeQuota(usage: AgentUsage): void {
    if (this.stopped) return
    if (usage.status !== 'ok') return
    const identity = this.deps.accounts().accounts.find((entry) => entry.agent === usage.agent && entry.id === (usage.account ?? 'default'))?.email ?? null
    for (const window of usage.windows) {
      const scope = JSON.stringify([usage.agent, usage.account ?? 'default', window.kind, window.model])
      const previous = this.db.prepare('SELECT data FROM usage_quota_samples WHERE scope=? ORDER BY at DESC LIMIT 1').get(scope)
      const old = previous ? z.object({ identity: z.string().nullable(), used: z.number(), reset: z.number().nullable() }).safeParse(JSON.parse(String(previous.data))).data : null
      if (old && (old.identity !== identity || old.used > window.usedPercent || old.reset !== window.resetsAt)) this.db.prepare('DELETE FROM usage_quota_samples WHERE scope=?').run(scope)
      this.db.prepare('INSERT OR REPLACE INTO usage_quota_samples(scope,at,data) VALUES (?,?,?)').run(scope, usage.updatedAt,
        JSON.stringify({ at: usage.updatedAt, used: window.usedPercent, reset: window.resetsAt, identity }))
    }
    this.db.prepare('DELETE FROM usage_quota_samples WHERE at < ?').run(this.now() - 2 * 3600_000)
  }

  forecasts(readings: readonly AgentUsage[]) {
    return readings.flatMap((usage) => usage.windows.map((window) => {
      const scope = JSON.stringify([usage.agent, usage.account ?? 'default', window.kind, window.model])
      const samples: QuotaSample[] = this.db.prepare('SELECT data FROM usage_quota_samples WHERE scope=? ORDER BY at').all(scope)
        .map((row) => Sample.parse(JSON.parse(String(row.data))))
      return forecastUsage(usage, window, samples, this.now())
    }))
  }

  withRates(usage: AgentUsage): AgentUsage {
    if (this.stopped) return usage
    this.observeQuota(usage)
    const forecasts = this.forecasts([usage])
    return { ...usage, windows: usage.windows.map(({ recentRate: _previous, ...window }, index) => {
      const forecast = forecasts[index]
      return forecast && (forecast.basis === 'recent' || forecast.basis === 'idle') && forecast.percentPerHour !== null
        ? { ...window, recentRate: { percentPerHour: forecast.percentPerHour, measuredAt: usage.updatedAt } } : window
    }) }
  }

  scan(): Promise<void> {
    if (this.scanning) return this.scanning
    if (this.stopped) return Promise.resolve()
    this.scanning = this.scanNow().catch((error: unknown) => {
      this.scanStatus = { ...this.scanStatus, errors: [error instanceof Error ? error.message : 'scan failed'] }
    }).finally(() => {
      this.scanStatus = { ...this.scanStatus, running: false }
      this.scanning = null; this.deps.changed()
    })
    return this.scanning
  }

  private async scanNow(): Promise<void> {
    this.scanStatus = { ...this.scanStatus, running: true }; this.deps.changed()
    const checkpoints = Object.fromEntries(this.db.prepare('SELECT file,data FROM usage_scan_files').all()
      .map((row) => [String(row.file), ScanCheckpoint.parse(JSON.parse(String(row.data)))]))
    const request: ScanRequest = { roots: this.deps.roots(), opencode: this.deps.opencode(), ccSwitch: this.deps.ccSwitch?.(), checkpoints }
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './usage-scan-worker-dev.mjs' : './usage-scan-worker.mjs', import.meta.url), { workerData: request })
      this.worker = worker
      let done = false
      worker.on('message', (raw: unknown) => {
        try {
          const file = FileMessage.safeParse(raw)
          if (file.success) {
            this.put(file.data.file, file.data.events, file.data.reset)
            if (file.data.checkpoint) this.db.prepare('INSERT OR REPLACE INTO usage_scan_files(file,data) VALUES (?,?)').run(file.data.file, JSON.stringify(file.data.checkpoint))
            return
          }
          const result = DoneMessage.parse(raw)
          done = true
          this.scanStatus = { running: true, updatedAt: this.now(), files: result.files, errors: result.errors }
        } catch (error) { void worker.terminate(); reject(error) }
      })
      worker.once('error', reject)
      worker.once('exit', (code) => { this.worker = null; if (done || this.stopped) resolve(); else reject(new Error(`usage worker exited (${code})`)) })
    })
    if (this.stopped) return
    if (this.deps.cursor) {
      try { this.put('cursor:events', await this.deps.cursor()) }
      catch { this.scanStatus.errors.push('cursor: usage unavailable') }
    }
  }

  // Reads and adds up every record of the period, seconds of work on a long history, so it runs
  // beside core's main thread.
  async history(filter: UsageFilter): Promise<UsageHistory> {
    const prices = await this.deps.prices?.() ?? []
    const request: ReportRequest = { database: this.file, filter, now: this.now(), ...this.lookup(), folders: this.folders, routed: this.deps.routed?.() ?? new Set(), prices: [...prices] }
    const { report, folders } = await this.report('usage-report-worker', request, ReportAnswer)
    this.remember(folders)
    return { ...report, scan: this.status() }
  }

  async annual(params: AnnualReviewParams): Promise<AnnualReview> {
    const prices = await this.deps.prices?.() ?? []
    const request: AnnualRequest = { kind: 'review', database: this.file, params, lookup: this.lookup(), folders: this.folders, routed: this.deps.routed?.() ?? new Set(), prices: [...prices] }
    const { review, folders } = await this.report('annual-review-worker', request, AnnualAnswer)
    this.remember(folders)
    return review
  }

  annualWords(params: AnnualReviewParams): Promise<AnnualWords> {
    const prompts = [...new Set(this.deps.roots().map((root) => path.join(root.home, 'history.jsonl')))]
    return this.report('annual-review-worker', { kind: 'words', database: this.file, params, prompts }, AnnualWords)
  }

  private lookup(): ProjectLookup {
    return this.deps.projects?.() ?? { sessionsDir: null, sessions: new Map(), known: [] }
  }

  private remember(folders: ReadonlyMap<string, string>): void {
    for (const [folder, project] of folders) this.folders.set(folder, project)
  }

  private report<Answer>(name: 'usage-report-worker' | 'annual-review-worker', request: ReportRequest | AnnualRequest, schema: z.ZodType<Answer>): Promise<Answer> {
    return new Promise((resolve, reject) => {
      if (this.stopped) { reject(new Error('usage ledger closed')); return }
      const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? `./${name}-dev.mjs` : `./${name}.mjs`, import.meta.url), { workerData: request })
      this.reports.add(worker)
      worker.once('message', (raw: unknown) => {
        const answer = schema.safeParse(raw)
        if (answer.success) resolve(answer.data)
        else reject(answer.error)
      })
      worker.once('error', reject)
      worker.once('exit', (code) => { this.reports.delete(worker); reject(new Error(`${name} exited (${code})`)) })
    })
  }
}
