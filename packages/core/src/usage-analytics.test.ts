import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentAccounts, ConversationStage, UsageFilter } from '@antumi/protocol'
import { TaskStore } from './task-store'
import { UsageAnalytics } from './usage-analytics'
import { usageEvent } from './usage-events'
import { usageEvents, usageReach, usageReport } from './usage-report'

const now = Date.parse('2026-10-22T12:00:00Z')
const accounts: AgentAccounts = { accounts: [{ agent: 'codex', id: 'work', label: null, email: 'work@example.test', plan: null, signedIn: true, createdAt: 0 }], active: { codex: 'work' }, autoSwitch: true }
const stage: ConversationStage = { id: '00000000-0000-4000-8000-000000000001', conversationId: '00000000-0000-4000-8000-000000000002', agent: 'codex', providerSessionId: 'session', sessionId: null,
  receivedSequence: 0, startedAt: now - 2000, endedAt: null, exitCode: null, account: 'work' }
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanups.splice(0)) await close() })
async function setup(stages: ConversationStage[] = [], asked: (session?: string) => void = () => {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'antumi-usage-ledger-')), file = path.join(root, 'antumi.db')
  const tasks = new TaskStore(file)
  const ledger = new UsageAnalytics(file, { roots: () => [{ agent: 'claude', home: root }], opencode: () => [], accounts: () => accounts,
    stages: (session) => { asked(session); return stages }, changed: () => {} }, () => now)
  cleanups.push(async () => { await ledger.close(); tasks.close(); await rm(root, { recursive: true, force: true }) })
  // As history() has it, without starting a worker for each question.
  const history = (filter: UsageFilter, routed?: Set<string>) => {
    const db = new DatabaseSync(file, { readOnly: true })
    const oldest = db.prepare('SELECT min(at) AS at FROM usage_records').get()?.at
    try { return usageReport(usageEvents(db, usageReach(filter, now), routed), filter, { now, project: (event) => event.cwd, since: typeof oldest === 'number' ? oldest : null }) } finally { db.close() }
  }
  return { root, ledger, history }
}
const event = (id: string, at = now - 1000) => usageEvent('codex', id, at, { session: 'session', model: null, cwd: '/project', turn: 'turn' }, { input: 10, output: 2 })
const filter = { range: 7, timeZone: 'Asia/Shanghai' }

describe('usage ledger', () => {
  it('deduplicates shared and forked transcripts and attributes separate stages within the same session', async () => {
    const old = { ...stage, id: 'old-stage', account: 'personal', startedAt: now - 10_000, endedAt: now - 5000 }
    const { ledger, history } = await setup([old, stage])
    ledger.put('one', [event('old', now - 7000), event('new')])
    ledger.put('copy', [event('old', now - 7000), event('new')])
    expect(history(filter).totals).toMatchObject({ requests: 2, input: 20, output: 4, costUsd: null, priced: 0 })
    expect(history(filter).accounts.map((row) => row.account).sort()).toEqual(['personal', 'work'])
    expect(history({ ...filter, source: 'external' }).totals.requests).toBe(0)
  })
  it('looks up a session\'s stages once for each write, and again for the next', async () => {
    const stages = [stage], asked: Array<string | undefined> = []
    const { ledger, history } = await setup(stages, (session) => asked.push(session))
    ledger.put('one', [event('first'), event('second'), { ...event('other'), session: 'elsewhere' }])
    expect(asked).toEqual(['session', 'elsewhere'])
    stages[0] = { ...stage, account: 'personal' }
    ledger.put('two', [event('third')])
    expect(asked).toEqual(['session', 'elsewhere', 'session'])
    expect(history({ ...filter, source: 'antumi' }).accounts.map((row) => [row.account, row.input]).sort()).toEqual([['personal', 10], ['work', 20]])
  })
  it('does not change old external usage when the session is later imported or resumed', async () => {
    const { ledger, history } = await setup([stage])
    ledger.put('history', [event('outside', now - 20_000), event('inside')])
    expect(history({ ...filter, source: 'external' }).accounts).toMatchObject([{ account: null, input: 10 }])
    expect(history({ ...filter, source: 'antumi' }).accounts).toMatchObject([{ account: 'work', input: 10 }])
  })
  it('keeps the final streamed usage when an earlier fork copy sorts before the original', async () => {
    const { ledger, history } = await setup()
    ledger.put('a-copy', [{ ...event('request'), output: 1 }])
    ledger.put('z-original', [{ ...event('request'), output: 5 }])
    expect(history(filter).totals).toMatchObject({ requests: 1, output: 5 })
  })
  it('reconciles a live turn with its eventual native events without adding both', async () => {
    const { ledger, history } = await setup([stage])
    ledger.observe(stage, [{ kind: 'turn', id: 'turn:one', at: now, stageId: stage.id, revision: 1, state: 'completed', error: null, durationMs: 2000,
      providerRef: 'turn', metering: { models: [{ model: null, input: 20, output: 4, cacheRead: null, cacheWrite: null, cacheWrite1h: null, costUsd: null }], calls: 2, callsEstimated: false, reportedCostUsd: null } }])
    ledger.put('native', [event('one')])
    expect(history(filter).totals).toMatchObject({ input: 20, output: 4 })
    ledger.put('native', [event('two', now - 500)])
    expect(history(filter).totals).toMatchObject({ requests: 2, input: 20, output: 4 })
  })
  it('counts a Gemini or ZCode turn once, whether its log or its live record says more', async () => {
    const { ledger, history } = await setup()
    const request = (agent: 'gemini' | 'zcode', id: string, input: number) => usageEvent(agent, id, now - 1000, { session: 'session', model: 'model', cwd: null, turn: null }, { input, output: 0 })
    const turn = (agent: 'gemini' | 'zcode', input: number) => usageEvent(agent, 'live', now, { session: 'session', model: 'model', cwd: null, turn: 'live' }, { input, output: 0 },
      { origin: 'live', source: 'antumi', startedAt: now - 2000, ownTurn: true })
    // A subagent's request is under the same session, and the live count may leave it out.
    ledger.put('gemini', [request('gemini', 'own', 10), request('gemini', 'subagent', 5)])
    ledger.put('live:gemini', [turn('gemini', 10)])
    expect(history({ ...filter, agent: 'gemini' }).totals).toMatchObject({ requests: 2, input: 15 })
    // ZCode's live turn has its 80 cached tokens twice.
    ledger.put('zcode', [request('zcode', 'own', 100)])
    ledger.put('live:zcode', [turn('zcode', 180)])
    expect(history({ ...filter, agent: 'zcode' }).totals).toMatchObject({ requests: 1, input: 100 })
  })
  it('counts CC Switch only for an agent and day nothing else recorded, whichever was scanned first', async () => {
    const { root, ledger, history } = await setup()
    const proxied = (agent: 'codex' | 'claude', day: string) => usageEvent(agent, `cc-switch:${day}/model`, new Date(`${day}T12:00:00`).getTime(), { session: null, model: 'model', cwd: null, turn: null },
      { input: 500, output: 0 }, { proxied: { day, requests: 4 } })
    ledger.put('cc-switch', [proxied('codex', '2026-10-20'), proxied('codex', '2026-10-21'), proxied('claude', '2026-10-20')])
    const local = { ...filter, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
    expect(history(local).totals).toMatchObject({ requests: 12, input: 1500 })
    ledger.put('native', [event('late', new Date('2026-10-20T00:30:00').getTime())])
    expect(history({ ...local, agent: 'codex' }).totals).toMatchObject({ requests: 5, input: 510 })
    expect(history({ ...local, agent: 'claude' }).totals).toMatchObject({ requests: 4, input: 500 })
    // The day began before the report does.
    const db = new DatabaseSync(path.join(root, 'antumi.db'), { readOnly: true })
    try { expect(usageEvents(db, new Date('2026-10-20T06:00:00').getTime()).map((entry) => [entry.agent, entry.proxied?.day])).toEqual([['claude', '2026-10-20'], ['codex', '2026-10-21']]) } finally { db.close() }
  })
  it('counts a Claude turn recorded as the running total by the agent\'s own log', async () => {
    const claude: ConversationStage = { ...stage, agent: 'claude' }
    const { ledger, history } = await setup([claude])
    const live = (id: string, input: number) => usageEvent('claude', id, now, { session: 'session', model: null, cwd: null, turn: id }, { input, output: 0 }, { origin: 'live', source: 'antumi', startedAt: now - 2000 })
    ledger.put('live:old', [live('old', 9000)])
    ledger.put('native', [{ ...event('request'), agent: 'claude' }])
    expect(history(filter).totals).toMatchObject({ requests: 1, input: 10 })
    ledger.put('live:new', [{ ...live('new', 20), ownTurn: true }])
    expect(history(filter).totals).toMatchObject({ requests: 1, input: 20 })
  })
  it('counts what an agent spent between two turns once, under the turn whose running count took it in', async () => {
    const { ledger, history } = await setup()
    const request = (id: string, at: number, input: number) => usageEvent('claude', id, at, { session: 'session', model: 'model', cwd: null, turn: null }, { input, output: 0 })
    const turn = (id: string, at: number, input: number) => usageEvent('claude', id, at, { session: 'session', model: 'model', cwd: null, turn: id }, { input, output: 0 },
      { origin: 'live', source: 'antumi', startedAt: at - 2000, ownTurn: true })
    ledger.put('native', [request('first', now - 61_000, 10), request('between', now - 30_000, 50), request('second', now - 1000, 20)])
    ledger.put('live:one', [turn('one', now - 60_000, 10)])
    // 50 by a subagent after the first turn, 20 by this one's own request, 5 no log holds.
    ledger.put('live:two', [turn('two', now, 75)])
    expect(history(filter).totals).toMatchObject({ requests: 3, input: 85 })
  })
  it('prices at today\'s list what had no price when it was recorded, but never a model provider\'s plan', async () => {
    const { ledger, history } = await setup()
    const tokens = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }
    const recorded = (id: string, session: string) => ({ ...usageEvent('claude', id, now - 1000, { session, model: 'claude-fable-5-2', cwd: null, turn: null }, tokens), costUsd: null, costKind: null })
    ledger.put('history', [recorded('unknown then', 'own'), { ...recorded('priced lower then', 'own'), costUsd: 1, costKind: 'estimated' as const }, recorded('on a provider', 'routed')])
    ledger.quick({ id: 'marked', agent: 'claude', account: null, identity: null, startedAt: now, unpriced: true,
      metering: { models: [{ model: 'claude-fable-5-2', ...tokens, costUsd: null }], reportedCostUsd: null, calls: 1, callsEstimated: false } })
    expect(history(filter, new Set(['routed'])).totals).toMatchObject({ requests: 4, priced: 2, estimatedUsd: 16, costUsd: 16 })
  })
  it('prices from the online list only a model the bundled table does not name, and use from before a bundled price by the first one', async () => {
    const { root, ledger } = await setup()
    const rates = { input: 7, output: 7, cacheRead: 7, cacheWrite: 7, cacheWrite1h: 7 }
    const listed = ['claude-next-9', 'claude-fable-5-2', 'claude-opus-5-5'].map((model) => ({ model, source: 'list', updatedAt: '2026-10-22', validFrom: '2000-01-01', rates }))
    const tokens = { input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 }
    const used = (id: string, model: string, agent: 'claude' | 'opencode' = 'claude', at = now - 1000) => usageEvent(agent, id, at, { session: null, model, cwd: null, turn: null }, tokens)
    ledger.put('history', [used('new', 'claude-next-9-20261020'), used('bundled', 'claude-fable-5-2'), used('no table', 'claude-next-9', 'opencode'),
      used('before its bundled price', 'claude-opus-5-5', 'claude', Date.parse('2026-10-13T12:00:00Z'))])
    const db = new DatabaseSync(path.join(root, 'antumi.db'), { readOnly: true })
    const costs = (prices?: typeof listed) => Object.fromEntries(usageEvents(db, 0, undefined, prices).map((entry) => [entry.id, entry.costUsd]))
    try {
      expect(costs(listed)).toEqual({ new: 7, bundled: 8, 'no table': null, 'before its bundled price': 4 })
      expect(costs()).toMatchObject({ new: null, bundled: 8 })
    } finally { db.close() }
  })
  it('starts a day at its own midnight, in a time zone off the hour too', async () => {
    const { ledger, history } = await setup()
    ledger.put('history', [event('before', Date.parse('2026-10-20T18:14:59.999Z')), event('after', Date.parse('2026-10-20T18:15:00Z')), event('later', Date.parse('2026-10-21T02:00:00Z'))])
    const days = history({ range: 7, timeZone: 'Asia/Kathmandu' }).days
    expect(days.filter((day) => day.requests > 0).map((day) => [day.day, day.requests])).toEqual([['2026-10-20', 1], ['2026-10-21', 2]])
  })
  it('compares with as many days before, only where the ledger reaches back over them', async () => {
    const { ledger, history } = await setup()
    ledger.put('history', [event('now'), event('before', now - 9 * 86400_000), event('long before', now - 20 * 86400_000)])
    expect(history(filter)).toMatchObject({ totals: { requests: 1 }, previous: { requests: 1, input: 10 } })
    expect(history({ ...filter, range: 30 }).previous).toBeUndefined()
  })
  it('adds up each project, and narrows everything to one', async () => {
    const { ledger, history } = await setup()
    ledger.put('history', [event('one'), event('two'), { ...event('other'), cwd: '/other', input: 100 }, { ...event('none'), cwd: null }])
    expect(history(filter).projects?.map((row) => [row.project, row.requests])).toEqual([['/other', 1], ['/project', 2], [null, 1]])
    expect(history({ ...filter, project: '/project' })).toMatchObject({ totals: { requests: 2, input: 20 }, projects: [{ project: '/project' }] })
    expect(history({ ...filter, project: null }).totals.requests).toBe(1)
  })
  it('excludes session aggregates from time and model totals rather than assigning them to the last day', async () => {
    const { ledger, history } = await setup()
    ledger.put('session-db', [{ ...event('aggregate'), precision: 'session', input: 1000 }])
    expect(history(filter)).toMatchObject({ totals: { input: 0, requests: 0 }, unallocated: { input: 1000 }, models: [] })
  })
  it('keeps an unambiguous reported amount even when the model cannot be priced, but never prices a provider route', async () => {
    const { ledger, history } = await setup()
    const metering = { models: [{ model: null, input: 10, output: 2, cacheRead: null, cacheWrite: null, cacheWrite1h: null, costUsd: null }], reportedCostUsd: 0.2, calls: 1, callsEstimated: false }
    ledger.quick({ id: 'one', agent: 'codex', account: null, identity: null, startedAt: now, metering, unpriced: false })
    ledger.quick({ id: 'two', agent: 'codex', account: null, identity: null, startedAt: now, metering, unpriced: true })
    expect(history(filter).totals).toMatchObject({ requests: 2, priced: 1, reportedUsd: 0.2, costUsd: 0.2, input: 20 })
  })
  it('runs the packaged-worker entry contract against an isolated transcript home', async () => {
    const { root, ledger, history } = await setup()
    await mkdir(path.join(root, 'projects'), { recursive: true })
    await writeFile(path.join(root, 'projects', 'test.jsonl'), `${JSON.stringify({ type: 'assistant', sessionId: 'outside', timestamp: new Date(now).toISOString(),
      message: { id: 'msg', model: 'claude-sonnet-5-5', usage: { input_tokens: 7, output_tokens: 3 } } })}\n`)
    await ledger.scan()
    expect(ledger.status().errors).toEqual([])
    expect((await ledger.history(filter)).totals).toMatchObject({ input: 7, output: 3 })
    await ledger.scan()
    expect(await ledger.history(filter)).toMatchObject({ totals: { requests: 1 }, projects: [{ project: null }], scan: { running: false } })
  })
})
