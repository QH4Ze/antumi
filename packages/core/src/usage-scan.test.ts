import { mkdtemp, mkdir, readFile, writeFile, appendFile, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { scanJsonl, scanOpenCode, scanUsageFiles, type ScanCheckpoint, type ScanFile, type ScanRequest } from './usage-scan'
import { emptyParser, parseUsageLine } from './usage-events'

const roots: string[] = []
async function root() { const dir = await mkdtemp(path.join(os.tmpdir(), 'antumi-usage-scan-')); roots.push(dir); return dir }
afterEach(async () => { for (const dir of roots.splice(0)) await rm(dir, { recursive: true, force: true }) })
const claude = (output: number) => JSON.stringify({ type: 'assistant', timestamp: '2026-10-22T10:00:00Z', sessionId: 'session', message: {
  id: 'message', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: output, cache_read_input_tokens: 5, cache_creation_input_tokens: 0 }
} })

describe('native usage scanning', () => {
  it('resumes only completed lines and replaces growing Claude snapshots, including after truncation', async () => {
    const file = path.join(await root(), 'session.jsonl')
    await writeFile(file, `${claude(1)}\n${claude(4).slice(0, 50)}`)
    const first = await scanJsonl(file, 'claude', undefined)
    expect(first?.events).toMatchObject([{ input: 15, output: 1 }])
    await appendFile(file, `${claude(4).slice(50)}\n`)
    const next = await scanJsonl(file, 'claude', first?.checkpoint ?? undefined)
    expect(next).toMatchObject({ reset: false, events: [{ id: 'message/', output: 4 }] })
    expect(await scanJsonl(file, 'claude', next?.checkpoint ?? undefined)).toBeNull()
    await writeFile(file, `${claude(2)}\n`)
    expect(await scanJsonl(file, 'claude', next?.checkpoint ?? undefined)).toMatchObject({ reset: true, events: [{ output: 2 }] })
  })
  it('reads packed rollouts and discovers shared account directories only once', async () => {
    const dir = await root(), own = path.join(dir, 'own'), other = path.join(dir, 'other')
    await mkdir(path.join(own, 'sessions'), { recursive: true }); await mkdir(other)
    await symlink(path.join(own, 'sessions'), path.join(other, 'sessions'), process.platform === 'win32' ? 'junction' : 'dir')
    const file = path.join(own, 'sessions', 'rollout.jsonl.zst')
    await writeFile(file, zstdCompressSync(Buffer.from(`${JSON.stringify({ type: 'session_meta', payload: { id: 's', model: 'gpt-6.1-sol' } })}\n${JSON.stringify({ type: 'event_msg', timestamp: '2026-10-22T10:00:00Z', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 50 }, last_token_usage: { input_tokens: 50, output_tokens: 5 } } } })}\n`)))
    const found: ScanFile[] = []
    const result = await scanUsageFiles({ roots: [{ agent: 'codex', home: own }, { agent: 'codex', home: other }], checkpoints: {}, opencode: [] }, (file) => found.push(file))
    expect(result).toEqual({ files: 1, errors: [] }); expect(found[0]?.events[0]).toMatchObject({ input: 50, output: 5 })
  })
  it('keeps equal billable Codex deltas when totals grow and gives fork copies the same event identity', () => {
    const state = emptyParser()
    const line = (total: number) => JSON.stringify({ type: 'event_msg', timestamp: `2026-10-22T10:00:0${total === 20 ? 1 : 2}Z`, payload: {
      type: 'token_count', info: { total_token_usage: { input_tokens: total }, last_token_usage: { input_tokens: 10, output_tokens: 2 } }
    } })
    const one = parseUsageLine('codex', line(20), state)
    expect(parseUsageLine('codex', line(20), state)).toBeNull()
    const two = parseUsageLine('codex', line(30), state)
    expect(two?.input).toBe(10); expect(two?.id).not.toBe(one?.id)
    expect(parseUsageLine('codex', line(20), { ...emptyParser(), session: 'fork' })?.id).toBe(one?.id)
  })
  it('reads v2 messages without recounting migrated v1 sessions and leaves session aggregates unallocated', async () => {
    const file = path.join(await root(), 'opencode.db'), db = new DatabaseSync(file)
    db.exec(`CREATE TABLE session(id TEXT, directory TEXT); CREATE TABLE session_v2(id TEXT, directory TEXT);
      CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
      CREATE TABLE session_message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
      INSERT INTO session VALUES ('s','old'); INSERT INTO session_v2 VALUES ('s','new');`)
    const data = JSON.stringify({ role: 'assistant', modelID: 'model', providerID: 'provider', cost: 0,
      tokens: { input: 10, output: 2, reasoning: 4, cache: { read: 3, write: 0 } } })
    db.prepare('INSERT INTO message VALUES (?,?,?,?)').run('m', 's', Date.now(), data)
    db.prepare('INSERT INTO session_message VALUES (?,?,?,?)').run('m', 's', Date.now(), data)
    db.close()
    const result = scanOpenCode(file)
    expect(result.events).toMatchObject([{ cwd: 'new', input: 13, output: 6, model: 'provider/model', costUsd: 0 }])
    expect(result.events).toHaveLength(1)
  })
})

// Scans as core does, each time from the checkpoints the last one left.
function scanner(request: Omit<ScanRequest, 'checkpoints' | 'opencode'>) {
  const checkpoints: Record<string, ScanCheckpoint> = {}
  return async () => {
    const found: ScanFile[] = []
    const result = await scanUsageFiles({ opencode: [], ...request, checkpoints }, (file) => { found.push(file); if (file.checkpoint) checkpoints[file.file] = file.checkpoint })
    return { ...result, found, events: found.flatMap((file) => file.events) }
  }
}
async function write(file: string, content: string) { await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, content) }
const lines = (...rows: unknown[]) => rows.map((row) => `${JSON.stringify(row)}\n`).join('')

describe('Gemini CLI logs', () => {
  const message = (id: string, tokens: object | null, extra: object = {}) => ({ id, type: 'gemini', timestamp: '2026-10-22T10:00:00Z', model: 'gemini-2.5-pro', content: 'secret words', tokens, ...extra })
  const tokens = { input: 100, output: 10, cached: 60, thoughts: 5, tool: 7, total: 122 }

  it('counts thoughts as output and the cache once, in a log of lines, across rewinds and rewritten messages', async () => {
    const home = await root(), project = path.join(home, 'tmp', 'demo')
    await write(path.join(project, '.project_root'), '/work/demo')
    const file = path.join(project, 'chats', 'session-2026-10-22T10-00-abcd.jsonl')
    await write(file, lines({ sessionId: 'main', projectHash: 'x', kind: 'main' }, message('one', null), message('one', tokens), { $rewindTo: 'one' }, { $set: { messages: [message('one', tokens)] } }))
    const scan = scanner({ roots: [{ agent: 'gemini', home }] })
    const first = await scan()
    expect(first.events).toMatchObject([{ agent: 'gemini', id: 'one', session: 'main', cwd: '/work/demo', model: 'gemini-2.5-pro', input: 107, output: 15, cacheRead: 60, cacheWrite: 0, requestInputs: [107] }])
    expect(JSON.stringify(first.found)).not.toContain('secret')
    expect(await scan()).toMatchObject({ files: 1, errors: [], found: [] })
    await appendFile(file, lines(message('two', tokens)))
    expect(await scan()).toMatchObject({ found: [{ reset: false, events: [{ id: 'two', session: 'main', cwd: '/work/demo' }] }] })
  })
  it('reads a whole-document session, keeping its events while the file is half written', async () => {
    const home = await root(), file = path.join(home, 'tmp', 'demo', 'chats', 'session-old.json')
    await write(path.join(home, 'projects.json'), JSON.stringify({ projects: { '/work/listed': 'demo' } }))
    const document = JSON.stringify({ sessionId: 'old', messages: [{ id: 'u', type: 'user', timestamp: '2026-10-22T10:00:00Z', content: 'hi' }, message('one', tokens)] }, null, 2)
    await write(file, document)
    const scan = scanner({ roots: [{ agent: 'gemini', home }] })
    expect((await scan()).found).toMatchObject([{ reset: true, events: [{ id: 'one', session: 'old', cwd: '/work/listed', input: 107 }] }])
    expect((await scan()).found).toEqual([])
    await writeFile(file, document.slice(0, 80))
    expect(await scan()).toMatchObject({ errors: [], found: [{ reset: false, events: [] }] })
  })
  it('files what a subagent used under the session that called it', async () => {
    const home = await root()
    await write(path.join(home, 'tmp', 'demo', 'chats', 'main', 'child.jsonl'), lines({ sessionId: 'child', kind: 'subagent', directories: ['/work/demo'] }, message('sub', tokens)))
    expect((await scanner({ roots: [{ agent: 'gemini', home }] })()).events).toMatchObject([{ id: 'sub', session: 'main', cwd: '/work/demo' }])
  })
  it('finds nothing, quietly, in a missing folder or an unknown shape', async () => {
    const home = await root()
    await write(path.join(home, 'tmp', 'demo', 'chats', 'session-x.jsonl'), lines([1], { type: 'gemini', tokens: 'many' }) + 'not json\n')
    expect(await scanner({ roots: [{ agent: 'gemini', home }, { agent: 'gemini', home: path.join(home, 'gone') }, { agent: 'antigravity', home }, { agent: 'zcode', home: path.join(home, 'gone.sqlite') }],
      ccSwitch: { file: path.join(home, 'gone.db'), apps: [] } })()).toMatchObject({ files: 1, errors: [], events: [] })
  })
})

describe('Antigravity logs', () => {
  const step = (index: number, extra: object = {}) => ({ type: 'PLANNER_RESPONSE', step_index: index, created_at: '2026-10-22T10:00:00Z', model: 'gemini-3-pro', input_tokens: 10, output_tokens: 4, cache_read_tokens: 90, cache_write_tokens: 5, content: 'secret words', ...extra })
  const log = (home: string, folder: string, session: string, name = 'transcript.jsonl') => path.join(home, folder, 'brain', session, '.system_generated', 'logs', name)

  it('adds the cache to the input, names the workspace and reads a session in several folders once', async () => {
    const home = await root()
    await write(log(home, 'antigravity', 's'), lines({ type: 'USER_INPUT', created_at: '2026-10-22T09:59:00Z', content: 'hi' }, step(1), step(2)))
    await write(log(home, 'antigravity', 's', 'transcript_full.jsonl'), lines(step(1), step(2)))
    await write(log(home, 'antigravity-ide', 's'), lines(step(1), step(2)))
    await write(log(home, 'antigravity-cli', 'full-only', 'transcript_full.jsonl'), lines(step(1)))
    // Antumi's own runs, recorded as they went.
    await write(log(home, 'antigravity-cli-acp', 'own'), lines(step(1)))
    const db = new DatabaseSync(path.join(home, 'antigravity', 'conversation_summaries.db'))
    db.exec('CREATE TABLE conversation_summaries(conversation_id TEXT, workspace_uris TEXT)')
    db.prepare('INSERT INTO conversation_summaries VALUES (?,?)').run('s', JSON.stringify([process.platform === 'win32' ? 'file:///C:/work/demo' : 'file:///work/my%20demo']))
    db.close()
    const scan = scanner({ roots: [{ agent: 'antigravity', home }] })
    const first = await scan()
    expect(first.events.map((event) => event.id)).toEqual(['s/1', 's/2', 'full-only/1'])
    expect(first.events[0]).toMatchObject({ agent: 'antigravity', session: 's', cwd: process.platform === 'win32' ? 'C:\\work\\demo' : '/work/my demo', model: 'gemini-3-pro', input: 105, output: 4, cacheRead: 90, cacheWrite: 5 })
    expect(JSON.stringify(first.found)).not.toContain('secret')
    expect(await scan()).toMatchObject({ files: 2, found: [] })
  })
})

describe('ZCode database', () => {
  it('leaves cached input and thinking where they are counted, and files a subagent under its caller', async () => {
    const file = path.join(await root(), 'db.sqlite'), db = new DatabaseSync(file)
    db.exec(`CREATE TABLE session(id TEXT, parent_id TEXT, directory TEXT); CREATE TABLE message(id TEXT,session_id TEXT,time_created INTEGER,data TEXT);
      INSERT INTO session VALUES ('main',NULL,'/work'),('child','main','/work'),('deep','child','/work');`)
    const add = db.prepare('INSERT INTO message VALUES (?,?,?,?)')
    const data = (input: number) => JSON.stringify({ role: 'assistant', modelId: 'glm-5', providerId: 'zai', cost: 0, tokens: { input, output: 20, reasoning: 8, cache: { read: 70, write: 10 } } })
    add.run('m', 'main', 1000, data(100)); add.run('d', 'deep', 1001, data(90)); add.run('u', 'main', 999, JSON.stringify({ role: 'user' }))
    add.run('empty', 'main', 1002, JSON.stringify({ role: 'assistant', cost: 0, tokens: { input: 0, output: 0 } }))
    db.close()
    const before = await readFile(file)
    const scan = scanner({ roots: [{ agent: 'zcode', home: file }] })
    const first = await scan()
    expect(first.events).toHaveLength(2)
    expect(first.events).toMatchObject([
      { agent: 'zcode', id: 'm', session: 'main', cwd: '/work', model: 'zai/glm-5', input: 100, output: 20, cacheRead: 70, cacheWrite: 10, costUsd: null },
      { id: 'd', session: 'main', input: 90 }
    ])
    expect(await scan()).toMatchObject({ files: 1, errors: [], found: [] })
    expect(await readFile(file)).toEqual(before)
  })
})

describe('CC Switch ledger', () => {
  const apps = [{ agent: 'claude', app: 'claude', inputIncludesCache: false }, { agent: 'codex', app: 'codex', inputIncludesCache: true }] as const
  it('adds up its log and its daily sums, each input with its cache, and its copies of the agents\' logs once', async () => {
    const file = path.join(await root(), 'cc-switch.db'), db = new DatabaseSync(file)
    db.exec(`CREATE TABLE usage_daily_rollups(date TEXT, app_type TEXT, provider_id TEXT, model TEXT, request_count INTEGER, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, input_token_semantics INTEGER);
      CREATE TABLE proxy_request_logs(request_id TEXT, app_type TEXT, model TEXT, input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_creation_tokens INTEGER, input_token_semantics INTEGER, created_at INTEGER, data_source TEXT);
      INSERT INTO usage_daily_rollups VALUES ('2026-09-01','claude','a','opus',3,10,5,100,20,0),('2026-09-01','claude','b','opus',2,10,5,0,0,2),
        ('2026-09-01','codex','a','gpt',1,100,5,60,7,0),('2026-09-02','codex','a','gpt',1,100,5,60,7,1),('2026-09-03','codex','a','gpt',1,40,5,60,7,2),
        ('2026-09-01','grokbuild','a','grok',1,1,1,0,0,0),('bad','claude','a','opus',1,1,1,0,0,0);`)
    const at = new Date('2026-10-22T10:00:00').getTime() / 1000
    const log = db.prepare('INSERT INTO proxy_request_logs VALUES (?,?,?,?,?,?,?,?,?,?)')
    log.run('one', 'claude', 'opus', 10, 5, 0, 0, 0, at, 'proxy'); log.run('two', 'claude', 'opus', 10, 5, 0, 0, 0, at + 60, 'proxy')
    log.run('copy', 'claude', 'opus', 10, 5, 0, 0, 0, at, 'session_log'); log.run('failed', 'claude', 'opus', 0, 0, 0, 0, 0, at, 'proxy')
    db.close()
    const scan = scanner({ roots: [], ccSwitch: { file, apps: [...apps] } })
    const { events } = await scan()
    expect(Object.fromEntries(events.map((event) => [`${event.agent} ${event.proxied?.day}`, [event.input, event.output, event.proxied?.requests]]))).toEqual({
      'claude 2026-09-01': [140, 10, 5], 'codex 2026-09-01': [107, 5, 1], 'codex 2026-09-02': [100, 5, 1], 'codex 2026-09-03': [107, 5, 1], 'claude 2026-10-22': [20, 10, 2]
    })
    expect((await scan()).found).toEqual([])
  })
  it('keeps what it read before when the tables are gone', async () => {
    const file = path.join(await root(), 'cc-switch.db'), db = new DatabaseSync(file)
    db.exec('CREATE TABLE other(id TEXT)'); db.close()
    expect(await scanner({ roots: [], ccSwitch: { file, apps: [...apps] } })()).toMatchObject({ errors: [], found: [{ reset: false, events: [] }] })
  })
})
