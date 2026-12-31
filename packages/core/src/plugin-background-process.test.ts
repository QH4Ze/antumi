import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginWidenedRefusal } from '@antumi/protocol'
import { pluginFixture, systemFixture } from './plugin-fixtures'

const VERSION = '0.27.0'
const extra = (more: Record<string, unknown> = {}) => ({ access: { antumi: [] }, engines: { antumi: '>=0.27.0 <1.0.0' }, contributes: { background: { label: 'Inbox' }, ...more } })
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

let root: string
let running: Awaited<ReturnType<typeof systemFixture>> | undefined
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'plugin-background-')) })
afterEach(async () => {
  await running?.close()
  running = undefined
  await rm(root, { recursive: true, force: true })
})

type Logged = { what: unknown; params: { context: { settings: Record<string, unknown> } }; pid: number }
const logged = async (version = '1.0.0', id = 'demo.source'): Promise<Logged[]> => {
  const text = await readFile(path.join(root, 'plugins', id, version, 'background.log'), 'utf8').catch(() => '')
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line))
}
const starts = async (version?: string) => (await logged(version)).filter((each) => each.what === 'start')

const pidOf = async () => {
  const [first] = await starts()
  if (!first) throw new Error('never started')
  return first.pid
}

async function installed(behavior: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  const directory = path.join(root, 'package')
  await pluginFixture(directory, { source: null, behavior: { features: ['background'], ...behavior }, extra: extra(more) })
  running = await systemFixture(root, undefined, VERSION)
  running.system.backgrounds.start()
  await running.plugins.install({ kind: 'local', path: directory })
  return running.plugins
}

describe('a plugin process that stays', () => {
  it('starts with the plugin, and ends in order when it is turned off', async () => {
    const plugins = await installed()
    await vi.waitFor(async () => expect(await starts()).toHaveLength(1), { timeout: 4000 })
    const pid = await pidOf()
    expect(plugins.list()[0]).toMatchObject({ background: { label: 'Inbox' }, backgroundState: { state: 'running' }, hasData: true })
    expect((await plugins.runsNow('demo.source')).running?.memoryBytes).toBeGreaterThan(1024 * 1024)
    await plugins.setEnabled('demo.source', false)
    await vi.waitFor(() => expect(alive(pid)).toBe(false), { timeout: 4000 })
    expect((await logged()).map((each) => each.what)).toEqual(['start', 'stop'])
    expect(plugins.list()[0]?.backgroundState).toBeUndefined()
    // Ended as asked is no failure of the plugin's.
    expect(plugins.runs('demo.source').runs[0]).toMatchObject({ kind: 'background', outcome: 'cancelled' })
    expect(plugins.runs('demo.source').running).toBeUndefined()
  })

  it('is started anew with saved settings', async () => {
    const plugins = await installed({}, { settings: [{ key: 'port', type: 'text', label: 'Port', required: false, default: '1' }] })
    await vi.waitFor(async () => expect(await starts()).toHaveLength(1), { timeout: 4000 })
    await plugins.saveSettings('demo.source', { port: '2' })
    await vi.waitFor(async () => expect((await starts()).map((each) => each.params.context.settings.port)).toEqual(['1', '2']), { timeout: 4000 })
    expect((await logged()).map((each) => each.what)).toEqual(['start', 'stop', 'start'])
  })

  it('waits for a required setting before it starts', async () => {
    const plugins = await installed({}, { settings: [{ key: 'token', type: 'text', label: 'Token', required: true }] })
    expect(plugins.list()[0]).toMatchObject({ settingsMissing: true })
    expect(plugins.list()[0]?.backgroundState).toBeUndefined()
    await plugins.saveSettings('demo.source', { token: 'x' })
    await vi.waitFor(async () => expect(await starts()).toHaveLength(1), { timeout: 4000 })
  })

  it('says why it ended and starts again', async () => {
    const plugins = await installed({ backgroundExit: 50, backgroundError: '    at x\nError: listen EADDRINUSE: address already in use 127.0.0.1:1\n    at y\n' })
    await vi.waitFor(() => expect(plugins.list()[0]?.backgroundState).toMatchObject({ state: 'restarting', error: 'Error: listen EADDRINUSE: address already in use 127.0.0.1:1' }), { timeout: 4000 })
    await vi.waitFor(async () => expect((await starts()).length).toBeGreaterThan(1), { timeout: 4000 })
  })

  it.skipIf(process.platform === 'win32')('is killed when it does not end, before an uninstall removes its data', async () => {
    const plugins = await installed({ ignoresStop: true })
    await vi.waitFor(async () => expect(await starts()).toHaveLength(1), { timeout: 4000 })
    const pid = await pidOf()
    await plugins.uninstall('demo.source', true)
    expect(alive(pid)).toBe(false)
  }, 15_000)

  it('refuses host calls past so many a minute, without ending it', async () => {
    await installed({ backgroundHostCalls: 125 })
    await vi.waitFor(async () => expect((await logged()).at(-1)?.what).toHaveLength(125), { timeout: 4000 })
    const codes = (await logged()).at(-1)?.what
    expect(codes).toEqual([...Array.from({ length: 120 }, () => 'ok'), ...Array.from({ length: 5 }, () => 'rate-limited')])
    expect(await starts()).toHaveLength(1)
  })

  it('leaves none behind when core closes', async () => {
    await installed()
    await vi.waitFor(async () => expect(await starts()).toHaveLength(1), { timeout: 4000 })
    const pid = await pidOf()
    await running?.close()
    running = undefined
    expect(alive(pid)).toBe(false)
  })
})

describe('consent to a process that stays', () => {
  it('is asked for by a first install whose approval did not name it', async () => {
    const directory = path.join(root, 'package')
    await pluginFixture(directory, { source: null, extra: extra() })
    running = await systemFixture(root, undefined, VERSION)
    const { plugins } = running
    expect(await plugins.inspect({ kind: 'local', path: directory })).toMatchObject({ background: { label: 'Inbox' } })
    const approval = { id: 'demo.source', version: '1.0.0' }
    const refused = await plugins.install({ kind: 'local', path: directory }, false, approval).catch((error: unknown) => error)
    expect(refused).toMatchObject({ reason: 'plugin-access-widened' })
    expect(PluginWidenedRefusal.parse(refused instanceof Error && 'payload' in refused ? refused.payload : null).added).toEqual({ antumi: [], network: [], files: [], processes: [], background: true })
    expect(plugins.list()).toEqual([])
    await plugins.install({ kind: 'local', path: directory }, false, { ...approval, background: true })
    expect(plugins.list()).toHaveLength(1)
  })

  it('is asked for by an update that starts to keep one', async () => {
    const first = path.join(root, 'first')
    const second = path.join(root, 'second')
    await pluginFixture(first, { extra: { access: { antumi: [] } } })
    await pluginFixture(second, { version: '1.1.0', extra: extra() })
    running = await systemFixture(root, undefined, VERSION)
    const { plugins } = running
    await plugins.install({ kind: 'local', path: first })
    const approval = { id: 'demo.source', version: '1.1.0' }
    await expect(plugins.install({ kind: 'local', path: second }, false, approval)).rejects.toMatchObject({ reason: 'plugin-access-widened' })
    await plugins.install({ kind: 'local', path: second }, false, { ...approval, added: { antumi: [], network: [], files: [], processes: [], background: true } })
    expect(plugins.list()[0]?.version).toBe('1.1.0')
  })
})
