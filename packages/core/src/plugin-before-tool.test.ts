import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginToolCall } from '@antumi/protocol'
import { PluginBeforeTool } from './plugin-before-tool'
import { backendService, pluginFixture } from './plugin-fixtures'
import { PluginRateLimits, PLUGIN_RATE_LIMITS } from './plugin-rate-limits'

const ACCESS = { antumi: [{ scope: 'conversations:content' }, { scope: 'tools:refuse' }] }
const DECLARED = { label: 'Pushes', match: { kinds: ['command'], keywords: ['git push'] } }
const push: PluginToolCall = { conversationId: 'c1', kind: 'command', tool: 'Bash', title: 'git push', command: 'git push --force' }

describe('asking plugins before an agent acts, through real plugin processes', () => {
  let root: string
  let backend: Awaited<ReturnType<typeof backendService>>
  let hook: PluginBeforeTool
  let scope: 'visible' | 'member' | 'hidden'
  let lines: string[]
  const make = (limits = new PluginRateLimits()) => new PluginBeforeTool({
    targets: () => backend.plugins.beforeToolTargets(),
    ask: (id, call, signal) => backend.plugins.askBeforeTool(id, call, signal),
    scope: () => scope, limits, changed: () => backend.plugins.refresh(), log: (line) => lines.push(line)
  })
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'antumi-plugin-before-tool-'))
    backend = await backendService(root, { beforeTool: { paused: (id) => hook?.paused(id) ?? null, reset: (id) => hook?.reset(id) } }, () => hook?.rebuild(), '0.27.0')
    hook = make()
    scope = 'visible'
    lines = []
  })
  afterEach(async () => { await backend.close(); await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) })

  const install = async (id: string, behavior: Record<string, unknown> = {}, declared: unknown = DECLARED, engines?: string) => {
    const from = path.join(root, `input-${id}`)
    await pluginFixture(from, { id, source: null, behavior: { features: ['beforeTool'], ...behavior }, extra: { name: id.split('.')[1], access: ACCESS, contributes: { beforeTool: declared }, ...(engines ? { engines: { antumi: engines } } : {}) } })
    return backend.plugins.install({ kind: 'local', path: from })
  }
  const calls = async (id: string) => (await readFile(path.join(root, 'plugins', id, '1.0.0', 'calls.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })

  it('lists the declaration, tells the plugin of a matching call and takes its refusal, on record', async () => {
    const info = await install('acme.guard', { beforeTool: { deny: ' No force pushes. ' } })
    expect(info.beforeTool).toEqual(DECLARED)
    expect(hook.kinds('visible')).toEqual(['command'])
    expect(await hook.ask(push)).toEqual({ refusedBy: { plugin: 'acme.guard', name: 'guard', text: 'No force pushes.' }, notes: [] })
    expect(await calls(info.id)).toMatchObject([{ method: 'beforeTool', params: { ...push, context: { dataDir: expect.any(String) } } }])
    expect(backend.plugins.runs(info.id).runs[0]).toMatchObject({ kind: 'beforeTool', name: 'Bash', outcome: 'ok' })
  })

  it('starts nothing for another kind, a call that does not match, or a conversation plugins cannot see', async () => {
    const info = await install('acme.guard', { beforeTool: { deny: 'no' } })
    expect(hook.ask({ ...push, command: 'git status' })).toBeNull()
    expect(hook.ask({ conversationId: 'c1', kind: 'edit', tool: 'Write', title: 'git push', paths: ['git push'] })).toBeNull()
    scope = 'hidden'
    expect(hook.ask(push)).toBeNull()
    expect(await calls(info.id)).toEqual([])
  })

  it('watches team and delegated members only for guards that opt in, and knows nothing of locked or group conversations', async () => {
    const normal = await install('acme.guard', { beforeTool: { deny: 'no' } })
    const member = await install('acme.members', { beforeTool: { deny: 'members no' } }, { label: 'Edits for members', match: { kinds: ['edit'] }, members: true }, '>=0.27.0')
    expect(member.beforeTool).toEqual({ label: 'Edits for members', match: { kinds: ['edit'] }, members: true })
    scope = 'member'
    const edit = { conversationId: 'm1', kind: 'edit' as const, tool: 'Write', title: 'git push', paths: ['git push'] }
    expect(hook.kinds('member')).toEqual(['edit'])
    expect(hook.kinds('visible')).toEqual(expect.arrayContaining(['command', 'edit']))
    expect(await hook.ask(edit)).toEqual({ refusedBy: { plugin: 'acme.members', name: 'members', text: 'members no' }, notes: [] })
    expect(await hook.ask({ ...push, conversationId: 'm1' })).toBeNull()
    expect(await calls(normal.id)).toEqual([])
    expect(await calls(member.id)).toHaveLength(1)
    scope = 'hidden'
    expect(hook.ask(edit)).toBeNull()
    expect(await calls(member.id)).toHaveLength(1)
  })

  it('looks the conversation up only for a call that matches', async () => {
    await install('acme.guard')
    const see = vi.fn(() => 'hidden' as const)
    const own = new PluginBeforeTool({ targets: () => backend.plugins.beforeToolTargets(), ask: vi.fn(), scope: see, limits: new PluginRateLimits(), changed() {} })
    own.rebuild()
    expect(own.ask({ ...push, command: 'git status' })).toBeNull()
    expect(see).not.toHaveBeenCalled()
    expect(own.ask(push)).toBeNull()
    expect(see).toHaveBeenCalledOnce()
  })

  it('collects notes, lets a refusal go before them without waiting for the rest, and asks three at most', async () => {
    await install('b.note', { beforeTool: { note: 'Pushes to main.' } })
    await install('c.quiet')
    expect(await hook.ask(push)).toEqual({ refusedBy: null, notes: [{ plugin: 'b.note', name: 'note', text: 'Pushes to main.' }] })
    await install('a.slow', { replyDelay: 2500 })
    await install('a.no', { beforeTool: { deny: 'no' } })
    const started = Date.now()
    expect(await hook.ask(push)).toMatchObject({ refusedBy: { plugin: 'a.no' }, notes: [] })
    expect(Date.now() - started).toBeLessThan(2300)
    expect(lines).toContain('before tool: 4 plugins matched, c.quiet not asked')
  }, 15_000)

  it.each([
    ['says yes', { beforeTool: { allow: true } }],
    ['fails', { replyError: 'boom' }],
    ['runs out of time', { replyDelay: 30_000 }]
  ])('goes on as if not asked where the plugin %s', async (_name, behavior) => {
    await install('acme.broken', behavior)
    const started = Date.now()
    expect(await hook.ask(push)).toEqual({ refusedBy: null, notes: [] })
    expect(Date.now() - started).toBeLessThan(3800)
    expect(lines.some((line) => line.includes('failed before a tool'))).toBe(true)
  }, 10_000)

  it('stops asking after five failures in a row, shows it, and asks again once resumed', async () => {
    const info = await install('acme.broken', { replyError: 'boom' })
    for (let n = 0; n < 5; n++) await hook.ask(push)
    expect(backend.plugins.list()[0]!.beforeToolPaused).toMatchObject({ error: expect.stringContaining('boom') })
    expect(hook.ask(push)).toBeNull()
    expect(backend.plugins.resumeBeforeTool(info.id).beforeToolPaused).toBeUndefined()
    expect(hook.ask(push)).not.toBeNull()
  }, 15_000)

  it('goes on unasked past the hourly limit, and for a plugin off or whose SDK does not answer it', async () => {
    hook = make(new PluginRateLimits(Date.now, { ...PLUGIN_RATE_LIMITS, beforeTool: 1 }))
    const info = await install('acme.guard', { beforeTool: { deny: 'no' } })
    expect(await hook.ask(push)).toMatchObject({ refusedBy: { plugin: 'acme.guard' } })
    expect(await hook.ask(push)).toEqual({ refusedBy: null, notes: [] })
    expect(await calls(info.id)).toHaveLength(1)
    await backend.plugins.setEnabled('acme.guard', false)
    expect(hook.size).toBe(0)
    await install('acme.old', { features: ['view'] })
    expect(hook.size).toBe(0)
  })

  it('looks at nothing while no plugin declares it', () => {
    const see = vi.fn(() => 'visible' as const)
    const idle = new PluginBeforeTool({ targets: () => [], ask: vi.fn(), scope: see, limits: new PluginRateLimits(), changed() {} })
    idle.rebuild()
    const lower = vi.spyOn(String.prototype, 'toLowerCase')
    expect(idle.ask(push)).toBeNull()
    expect(lower).not.toHaveBeenCalled()
    expect(see).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
