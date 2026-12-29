import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { AGENT_KINDS, type AgentKind, type Conversation, type ExternalSession, type ExternalSessionRef, type SessionImportCursor, type SessionImportRange } from '@antumi/protocol'
import type { Transcript, TranscriptSource, TranscriptSummary } from './agent-transcripts'
import type { AttachmentStore } from './attachment-store'
import { adapterOf } from './agents'
import type { ConversationService } from './conversation-service'
import type { ConversationStore, ImportedItem, SessionImport } from './conversation-store'
import { projectGroupPath, projectGroupPaths } from './git-workspaces'
import { Rejection } from './rejection'

const MAX_LISTED = 500
const MAX_WITHIN = 2000
const DAY = 24 * 60 * 60 * 1000
const DAYS = { '30d': 30, '90d': 90, '180d': 180, '365d': 365 }
const SETTLE_MS = 2_000
export type TranscriptOrigin = { agent: AgentKind; transcripts: TranscriptSource }
type Found = TranscriptSummary & { agent: AgentKind }
const sessionKey = (summary: Found) => `${summary.agent}:${summary.sessionId}`
const nativeId = (summary: TranscriptSummary) => summary.nativeSessionId === undefined ? summary.sessionId : summary.nativeSessionId
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const messageKey = (message: Pick<Transcript['messages'][number], 'ref' | 'role'>) => `message:${message.ref}:${message.role}`
function manifest(transcript: Transcript, stageId: string | null): ImportedItem[] {
  return [
    ...transcript.entries.map(({ item }) => ({ key: `item:${item.id}`, fingerprint: fingerprint(item), stageId })),
    ...transcript.messages.map(({ at: _at, ...message }) => ({ key: messageKey(message), fingerprint: fingerprint(message), stageId }))
  ]
}
export function transcriptOrigins(): TranscriptOrigin[] {
  return AGENT_KINDS.flatMap((agent) => {
    const { transcripts } = adapterOf(agent)
    return transcripts ? [{ agent, transcripts }] : []
  })
}
function inside(dir: string, file: string): boolean {
  const relative = path.relative(dir, file)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
// The nearest root holds the folder: a worktree may sit inside another project.
function rootProject(roots: ReadonlyMap<string, string>, cwd: string): string | undefined {
  let nearest = ''
  for (const root of roots.keys()) if (root.length > nearest.length && inside(root, cwd)) nearest = root
  return roots.get(nearest)
}
// A temp folder the home sits inside is not scratch: HarmonyOS PC sets TMPDIR to the home itself,
// and every session under it would otherwise look like a throwaway.
export function scratchRoots(tmpdir: string, home: string, antumiHome: string, roots: readonly string[] = [tmpdir, '/tmp', '/private/tmp']): string[] {
  return [...new Set(roots.filter((dir) => !inside(dir, home) && !inside(dir, antumiHome)))]
}
async function isDirectory(dir: string): Promise<boolean> {
  return path.isAbsolute(dir) && ((await stat(dir).catch(() => null))?.isDirectory() ?? false)
}

export class SessionImports {
  private queue: Promise<unknown> = Promise.resolve()
  private warnings: Array<{ agent: AgentKind; message: string }> = []
  constructor(
    private readonly store: ConversationStore,
    private readonly conversations: Pick<ConversationService, 'create' | 'get' | 'importStage' | 'stageChatItems'>,
    private readonly antumiHome: string,
    private readonly origins: readonly TranscriptOrigin[] = transcriptOrigins(),
    private readonly scratch: readonly string[] = scratchRoots(os.tmpdir(), os.homedir(), antumiHome),
    private readonly attachments?: AttachmentStore,
    private readonly now: () => number = Date.now
  ) {}

  diagnostics(): Array<{ agent: AgentKind; message: string }> { return [...this.warnings] }

  private recent(scanned: Found[]): Found[] {
    const since = this.now() - DAYS['30d'] * DAY
    return scanned.filter((summary) => summary.modifiedAt >= since).slice(0, MAX_LISTED)
  }

  // Even a Git probe of an old working directory can prompt for access on macOS.
  discover(): Promise<AgentKind[]> {
    return this.serialize(async () => {
      const recent = this.recent(await this.scan())
      const imported = this.imports()
      return [...new Set(recent.filter((s) => !imported.has(`${s.agent}:${s.sessionId}`)).map((s) => s.agent))]
    })
  }

  list(): Promise<ExternalSession[]> { return this.serialize(() => this.listNow()) }

  listPage(range: SessionImportRange, cursor?: SessionImportCursor): Promise<{ sessions: ExternalSession[]; nextCursor?: SessionImportCursor }> {
    return this.serialize(async () => {
      const scanned = await this.scan(true)
      const asOf = cursor?.asOf ?? this.now()
      const since = range === 'all' ? -Infinity : asOf - DAYS[range] * DAY
      const page: Found[] = []
      let nextCursor: SessionImportCursor | undefined
      for (const summary of scanned) {
        if (summary.modifiedAt < since) break
        if (cursor && summary.modifiedAt > cursor.modifiedAt) continue
        if (cursor && summary.modifiedAt === cursor.modifiedAt && sessionKey(summary) <= cursor.key) continue
        if (page.length === MAX_LISTED) {
          const last = page[page.length - 1]!
          nextCursor = { asOf, modifiedAt: last.modifiedAt, key: sessionKey(last) }
          break
        }
        page.push(summary)
      }
      return { sessions: await this.describe(scanned, page), nextCursor }
    })
  }

  // Every session run in these folders, however long ago; roots maps each to the project it is listed under.
  listWithin(roots: ReadonlyMap<string, string>): Promise<ExternalSession[]> { return this.serialize(() => this.listNow(roots)) }

  private async listNow(roots?: ReadonlyMap<string, string>): Promise<ExternalSession[]> {
    const scanned = await this.scan()
    const recent = roots ? scanned.filter((summary) => rootProject(roots, summary.cwd)).slice(0, MAX_WITHIN)
      : this.recent(scanned)
    return this.describe(scanned, recent, roots)
  }

  private async describe(scanned: Found[], recent: Found[], roots?: ReadonlyMap<string, string>): Promise<ExternalSession[]> {
    const knownGroups = new Map<string, string>()
    for (const record of this.store.sessionImports()) {
      const current = this.conversations.get(record.conversationId)
      if (current.projectGroupPath) knownGroups.set(record.conversationId, current.projectGroupPath)
      if (!current.sessionId && !current.starting) {
        try { await this.observeEnded(record, scanned) } catch { this.warnings.push({ agent: record.agent, message: '无法核对已导入会话的更新，请稍后重试。' }) }
      }
    }
    const imports = this.imports()
    const listed = recent.map((summary) => {
      const record = imports.get(`${summary.agent}:${summary.sessionId}`)
      const knownProject = roots ? rootProject(roots, summary.cwd) : record && knownGroups.get(record.conversationId)
      return { summary, record, knownProject }
    })
    const groups = await projectGroupPaths(listed.filter(({ knownProject }) => !knownProject).map(({ summary }) => summary.cwd))
    return Promise.all(listed.map(async ({ summary, record, knownProject }): Promise<ExternalSession> => {
      const project = knownProject ?? groups.get(summary.cwd)
      return {
        agent: summary.agent, sessionId: summary.sessionId, cwd: summary.cwd, title: summary.title, firstPrompt: summary.firstPrompt,
        ...(project ? { projectGroupPath: project } : {}),
        startedAt: summary.startedAt, updatedAt: summary.modifiedAt,
        status: !record ? 'new' : this.updated(summary, record) ? 'updated' : 'imported', conversationId: record?.conversationId ?? null,
        problem: await isDirectory(summary.cwd) ? null : 'missing-cwd',
        ...(summary.source ? { source: summary.source } : {}),
        continuation: nativeId(summary) === null || adapterOf(summary.agent).session.nativeResume === false ? 'handoff' : 'native'
      }
    }))
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.catch(() => {}).then(work)
    this.queue = run
    return run
  }

  import(refs: readonly ExternalSessionRef[]): Promise<Conversation[]> { return this.serialize(() => this.importNow(refs)) }

  // A durable before/after boundary also works when a provider gives every turn the same clock.
  beforeResume(id: string, agent: AgentKind, providerSessionId: string): Promise<void> {
    return this.serialize(async () => {
      const record = this.store.sessionImports().find((entry) => entry.conversationId === id && entry.agent === agent)
      if (!record) return
      const summary = (await this.scan()).find((entry) => entry.agent === agent && entry.sessionId === record.sessionId && nativeId(entry) === providerSessionId)
      const origin = this.origins.find((entry) => entry.agent === agent)
      if (!summary || !origin) return
      const transcript = await origin.transcripts.read(summary.file, this.attachments)
      this.store.saveImportObservation(record, manifest(transcript, null))
    }).catch((error: unknown) => { console.error('[antumi-core] observing session before resume failed:', error) })
  }

  afterResume(id: string): Promise<void> {
    return this.serialize(async () => {
      const record = this.store.sessionImports().find((entry) => entry.conversationId === id)
      if (record) await this.observeEnded(record, await this.scan())
    }).catch((error: unknown) => { console.error('[antumi-core] observing session after resume failed:', error) })
  }

  private async observeEnded(record: SessionImport, found: Found[]): Promise<void> {
    const before = this.store.importObservation(record.conversationId)
    if (!before) return
    const summary = found.find((entry) => entry.agent === record.agent && entry.sessionId === record.sessionId)
    const origin = this.origins.find((entry) => entry.agent === record.agent)
    if (!summary || !origin) return
    const transcript = await origin.transcripts.read(summary.file, this.attachments)
    const previous = new Map(before.map((item) => [item.key, item.fingerprint]))
    this.store.recordImportedItems(record, manifest(transcript, null).filter((item) => previous.get(item.key) !== item.fingerprint))
    this.store.clearImportObservation(record.conversationId)
    this.store.recordSessionImport({ ...record, sourceModifiedAt: summary.modifiedAt })
  }

  private async importNow(refs: readonly ExternalSessionRef[]): Promise<Conversation[]> {
    const found = await this.scan()
    const done: Conversation[] = []
    const projects = new Map<string, string | undefined>()
    for (const ref of refs) {
      if (!ref.sessionId || ref.sessionId.length > 200 || /[\x00-\x1f/\\]|\.\./.test(ref.sessionId)) throw new Rejection('invalid-params', 'not a session id')
      const summary = found.find((each) => each.agent === ref.agent && each.sessionId === ref.sessionId)
      const origin = this.origins.find((each) => each.agent === ref.agent)
      if (!summary || !origin) throw new Rejection('session-not-found', '找不到这个会话')
      if (!await isDirectory(summary.cwd)) throw new Rejection('invalid-workspace', `会话所在的目录已不存在：${summary.cwd}`)
      const record = this.imports().get(`${summary.agent}:${summary.sessionId}`)
      const current = record ? this.conversations.get(record.conversationId) : null
      if (current?.sessionId || current?.starting) throw new Rejection('conversation-running')
      if (record) await this.observeEnded(record, found)
      const transcript = await origin.transcripts.read(summary.file, this.attachments)
      if (!transcript.entries.some((entry) => entry.item.kind === 'user')) throw new Rejection('session-empty', '会话没有可导入的消息')
      const through = transcript.entries.reduce((max, entry) => Math.max(max, entry.at), record?.importedThrough ?? 0)
      let conversation: Conversation
      if (!record) {
        if (!projects.has(summary.cwd)) projects.set(summary.cwd, await projectGroupPath(summary.cwd))
        const created = await this.conversations.create(summary.agent, [summary.cwd], undefined, { deferStart: true, projectGroupPath: projects.get(summary.cwd) })
        conversation = this.conversations.importStage(created.id, summary.agent, nativeId(summary), transcript, { text: summary.title, locked: summary.named }, undefined, { account: summary.account ?? null, backend: summary.backend ?? null })
        const saved = { agent: summary.agent, sessionId: summary.sessionId, conversationId: conversation.id, importedThrough: through, sourceModifiedAt: summary.modifiedAt }
        this.store.recordSessionImport(saved)
        const stage = this.store.stages(conversation.id).at(-1)!
        this.store.recordImportedItems(saved, manifest(transcript, stage.id))
      } else {
        this.seedLegacy(record)
        const known = new Map(this.store.importedItems(record.agent, record.sessionId).map((item) => [item.key, item]))
        const groups = new Map<string | null, Transcript>()
        const entries = new Map(transcript.entries.map((entry) => [`item:${entry.item.id}`, entry]))
        const messages = new Map(transcript.messages.map((message) => [messageKey(message), message]))
        const turnStages = new Map<string, string | null>()
        let userStage: string | null = null
        for (const entry of transcript.entries) {
          if (entry.item.kind === 'user') userStage = known.get(`item:${entry.item.id}`)?.stageId ?? null
          turnStages.set(`item:${entry.item.id}`, userStage)
        }
        for (const message of transcript.messages) turnStages.set(messageKey(message), known.get(`item:u:${message.ref}`)?.stageId ?? null)
        const changed = manifest(transcript, null).filter((item) => {
          const old = known.get(item.key)
          if (old?.stageId === null || old?.fingerprint === item.fingerprint) return false
          const at = entries.get(item.key)?.at ?? messages.get(item.key)?.at
          return old !== undefined || summary.clockless || at === undefined || !this.ranHere(record.conversationId, at)
        })
        for (const item of changed) {
          const stageId = known.get(item.key)?.stageId ?? turnStages.get(item.key) ?? null
          const group = groups.get(stageId) ?? { entries: [], messages: [] }
          const entry = entries.get(item.key)
          const message = messages.get(item.key)
          if (entry) group.entries.push(entry)
          if (message) group.messages.push(message)
          groups.set(stageId, group)
        }
        conversation = this.conversations.get(record.conversationId)
        for (const [existingStageId, group] of groups) {
          conversation = this.conversations.importStage(record.conversationId, summary.agent, nativeId(summary), group, null,
            existingStageId ? { stageId: existingStageId, order: transcript.entries.map((entry) => entry.item.id) } : undefined,
            { account: summary.account ?? null, backend: summary.backend ?? null })
          const stageId = existingStageId ?? this.store.stages(conversation.id).at(-1)!.id
          this.store.recordImportedItems(record, manifest(group, stageId))
        }
      }
      this.store.recordSessionImport({ agent: summary.agent, sessionId: summary.sessionId, conversationId: conversation.id, importedThrough: through, sourceModifiedAt: summary.modifiedAt })
      done.push(conversation)
    }
    return done
  }

  private seedLegacy(record: SessionImport): void {
    if (this.store.importedItems(record.agent, record.sessionId).length) return
    for (const stage of this.store.stages(record.conversationId).filter((stage) => stage.sessionId === null)) {
      const entries = this.conversations.stageChatItems(record.conversationId, stage.id).map(({ stageId: _stage, revision: _revision, at, ...item }) => ({ at, item }))
      const messages = this.store.messages(record.conversationId).filter((message) => message.stageId === stage.id).map((message) => ({
        at: message.createdAt, role: message.role, text: message.text, ref: message.eventKey.replace(/^chat:/, '').replace(/:(user|assistant)$/, '')
      }))
      this.store.recordImportedItems(record, manifest({ entries, messages }, stage.id))
    }
  }

  private updated(summary: Found, record: SessionImport): boolean {
    return summary.modifiedAt > record.sourceModifiedAt && !this.ranHere(record.conversationId, summary.modifiedAt)
  }
  private ranHere(conversationId: string, at: number): boolean {
    return this.store.stages(conversationId).some((stage) => stage.sessionId !== null && at >= stage.startedAt && at <= (stage.endedAt ?? Infinity) + SETTLE_MS)
  }
  private imports(): Map<string, SessionImport> {
    return new Map(this.store.sessionImports().map((record) => [`${record.agent}:${record.sessionId}`, record]))
  }
  private async scan(paged = false): Promise<Found[]> {
    const warnings: typeof this.warnings = []
    const scanned = await Promise.all(this.origins.map(async ({ agent, transcripts }) => {
      try {
        const summaries = await transcripts.scan()
        warnings.push(...(transcripts.diagnostics?.() ?? []).map((message) => ({ agent, message })))
        return summaries.map((summary): Found => ({ ...summary, agent }))
      } catch {
        warnings.push({ agent, message: '无法读取会话来源，请检查文件权限、数据库占用或版本兼容性。' })
        return []
      }
    }))
    this.warnings = warnings
    const owned = this.store.providerSessions()
    const imported = this.imports()
    const seen = new Set<string>()
    return scanned.flat().filter((summary) => {
      if (imported.has(`${summary.agent}:${summary.sessionId}`)) return true
      const provider = nativeId(summary)
      return !(provider !== null && owned.has(`${summary.agent}:${provider}`)) && !inside(this.antumiHome, summary.cwd) && !this.scratch.some((dir) => inside(dir, summary.cwd))
    }).sort((a, b) => {
      if (!paged || a.modifiedAt !== b.modifiedAt) return b.modifiedAt - a.modifiedAt
      const left = sessionKey(a)
      const right = sessionKey(b)
      return left < right ? -1 : left > right ? 1 : 0
    }).filter((summary) => {
      const key = sessionKey(summary)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
}
