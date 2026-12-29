import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CoreEndpoint } from '@antumi/protocol'
import type { HostKey } from '../shared/backend-location'
import { BackendSessions, type HostSession } from './backend-sessions'
import { HostCalls, type HostCallsParts } from './host-calls'

const A = 'ssh:a'
const B = 'ssh:b'
const REFUSED = ['ssh:c', 'ssh:', 'elsewhere', '', null, undefined, 1, { key: A }]

const endpointAt = (port: number): CoreEndpoint => ({ port, token: `t${port}`, pid: port, protocolVersion: 1, version: `1.0.${port}` })

const local = () => ({
  where: null,
  start: async () => null,
  restoreCore: vi.fn(async () => {}),
  endpoint: async () => endpointAt(1),
  replaceOldDaemon: async () => {},
  setBrowserHost: () => {},
  stop: () => {},
  toBackendPath: (path: string) => path,
  fromBackendPath: (path: string) => path,
  dialogStart: () => undefined,
  files: () => null,
  socksPort: async () => null
}) satisfies HostSession

// Two servers with a file at the same path, each saying whose it is.
function server(name: string, port: number) {
  const files = {
    read: vi.fn(async (path: string) => ({ kind: 'file' as const, real: path, bytes: Buffer.from(name) })),
    isDirectory: vi.fn(async () => false),
    put: vi.fn(async (path: string) => ({ kind: 'ok' as const, path: `/${name}${path}` })),
    editors: [`editor-${name}`],
    editorUrl: (id: string, path: string) => id === `editor-${name}` ? `editor://${name}${path}` : null
  }
  const session = {
    where: { kind: 'ssh' as const, host: name },
    start: async () => null,
    endpoint: async () => endpointAt(port),
    replaceOldDaemon: async () => {},
    setBrowserHost: () => {},
    stop: () => {},
    toBackendPath: () => null,
    fromBackendPath: () => null,
    dialogStart: () => undefined,
    files: () => files,
    socksPort: async () => null
  } satisfies HostSession
  return { session, files }
}

const wsl = {
  ...local(),
  where: { kind: 'wsl' as const, distro: 'Ubuntu' },
  endpoint: async () => endpointAt(30),
  toBackendPath: (path: string) => path.startsWith('/win') ? `/mnt${path}` : null,
  fromBackendPath: (path: string) => `/share${path}`,
  dialogStart: () => '/share/home'
} satisfies HostSession

let folder: string
beforeEach(async () => { folder = await realpath(await mkdtemp(join(tmpdir(), 'antumi-host-calls-'))) })
afterEach(() => rm(folder, { recursive: true, force: true }))

async function setup() {
  const a = server('a', 10)
  const b = server('b', 20)
  const here = local()
  const sessions = new BackendSessions({
    local: here,
    open: async (location) => location.kind === 'wsl' ? wsl : location.kind === 'ssh' ? { a: a.session, b: b.session }[location.host] ?? null : null,
    hostId: async () => null
  })
  await sessions.connect({ kind: 'ssh', host: 'a' })
  await sessions.connect({ kind: 'ssh', host: 'b' })
  await sessions.connect({ kind: 'wsl', distro: 'Ubuntu' })
  const on: readonly HostKey[] = ['local', A, B, 'wsl:Ubuntu']
  const connected = (host: unknown) => on.find((each) => each === host) ?? null
  const shell = {
    showItemInFolder: vi.fn(),
    openPath: vi.fn(async () => ''),
    openExternal: vi.fn(async () => {}),
    trashItem: vi.fn(async () => {})
  }
  const openWith = vi.fn<HostCallsParts['openWith']>(async () => {})
  const confirmOpen = vi.fn<HostCallsParts['confirmOpen']>(async () => false)
  const app = (id: string) => ({ id, name: id, kind: 'editor' as const, path: `/Applications/${id}.app` })
  const calls = new HostCalls({ sessions, connected, settled: async (host) => connected(host) }, {
    text: (key, ..._values) => key,
    shell,
    home: folder,
    temp: folder,
    apps: async () => [app('editor-a'), app('editor-b')],
    openWith,
    confirmOpen
  })
  return { calls, a, b, here, shell, openWith, confirmOpen }
}

it('answers with the core and the place of the host named', async () => {
  const { calls, here } = await setup()
  expect((await calls.coreEndpoint('local', false))?.port).toBe(1)
  expect(here.restoreCore).not.toHaveBeenCalled()
  expect((await calls.coreEndpoint(A, false))?.port).toBe(10)
  expect((await calls.coreEndpoint(B, false))?.port).toBe(20)
  expect(await calls.access('local')).toEqual({ where: null, filesHere: true })
  expect(await calls.access(B)).toEqual({ where: { kind: 'ssh', host: 'b' }, filesHere: false })
})

it('refuses a host the app is not on, and touches no other', async () => {
  const { calls, a, b, here, shell, openWith } = await setup()
  const file = join(folder, 'a.txt')
  await writeFile(file, 'here')
  const choose = vi.fn(async () => file)
  for (const host of REFUSED) {
    expect(await calls.coreEndpoint(host, true)).toBeNull()
    expect(await calls.access(host)).toBeNull()
    expect(await calls.putDropped(host, file)).toEqual({ error: 'Native.couldNotPut' })
    expect(await calls.putWebFiles(host, folder)).toBeNull()
    expect(calls.backendPath(host, file)).toBeNull()
    expect(await calls.folderStart(host, folder)).toBeUndefined()
    expect(await calls.pick(host, choose)).toBeNull()
    expect(await calls.revealFile(host, [file])).toBeNull()
    expect(await calls.openFile(host, file)).toBe('Native.invalidFilePath')
    expect(await calls.openWithApps(host)).toEqual([])
    expect(await calls.openWith(host, file, 'editor-a')).toBe('Native.invalidFilePath')
    expect(await calls.trashNativeRuleFile(host, { path: file })).toMatchObject({ ok: false })
  }
  expect(choose).not.toHaveBeenCalled()
  expect(here.restoreCore).not.toHaveBeenCalled()
  for (const each of [a, b]) {
    expect(each.files.put).not.toHaveBeenCalled()
    expect(each.files.read).not.toHaveBeenCalled()
  }
  for (const each of [...Object.values(shell), openWith]) expect(each).not.toHaveBeenCalled()
})

it('puts a dropped file on the server named', async () => {
  const { calls, a, b } = await setup()
  expect(await calls.putDropped(B, '/tmp/x')).toEqual({ path: '/b/tmp/x' })
  expect(b.files.put).toHaveBeenCalledExactlyOnceWith('/tmp/x', 'drops')
  expect(a.files.put).not.toHaveBeenCalled()
  expect(await calls.putDropped('local', '/tmp/x')).toEqual({ error: 'Native.readsFilesItself' })
})

it('names a file of this machine as the host reads it', async () => {
  const { calls } = await setup()
  expect(calls.backendPath('local', '/win/x')).toBe('/win/x')
  expect(calls.backendPath('wsl:Ubuntu', '/win/x')).toBe('/mnt/win/x')
  expect(calls.backendPath(A, '/win/x')).toBeNull()
  expect(await calls.pick('wsl:Ubuntu', async () => '/win/x')).toEqual({ path: '/mnt/win/x' })
  expect(await calls.pick('wsl:Ubuntu', async () => '/net/x')).toEqual({ local: '/net/x', unreachable: 'Native.wslCannotReach' })
  expect(await calls.pick(A, async () => '/win/x')).toEqual({ local: '/win/x', unreachable: 'Native.otherMachineCannotReach' })
  expect(await calls.pick('local', async () => undefined)).toBeNull()
  expect(await calls.folderStart('wsl:Ubuntu', '/repo')).toBe('/share/repo')
  expect(await calls.folderStart('wsl:Ubuntu', undefined)).toBe('/share/home')
  expect(await calls.folderStart('local', '/repo')).toBe('/repo')
})

it('opens copies of one path on two servers apart', async () => {
  const { calls, shell } = await setup()
  expect(await calls.openFile(A, '/repo/notes.md')).toBe('')
  expect(await calls.openFile(B, '/repo/notes.md')).toBe('')
  expect(await calls.openFile(A, '/repo/notes.md')).toBe('')
  const opened = shell.openPath.mock.calls.map((call: unknown[]) => String(call[0]))
  expect(opened[0]).not.toBe(opened[1])
  expect(opened[2]).toBe(opened[0])
  expect(await Promise.all(opened.slice(0, 2).map((path) => readFile(path, 'utf8')))).toEqual(['a', 'b'])
})

it('names the copy after the path asked for, whatever the server says the real one is', async () => {
  const { calls, a, shell } = await setup()
  a.files.read.mockResolvedValueOnce({ kind: 'file', real: '/x/2026-final.PDF', bytes: Buffer.from('a') })
  expect(await calls.openFile(A, '/repo/report.pdf')).toBe('')
  const [opened] = shell.openPath.mock.calls.map((call: unknown[]) => String(call[0]))
  expect(basename(opened ?? '')).toBe('report.pdf')
  expect(await readFile(opened ?? '', 'utf8')).toBe('a')
})

it('opens nothing where the server answers with another type of file', async () => {
  const { calls, a, shell } = await setup()
  for (const real of ['/x/report.bat', '/x/report.pdf.command', '/x/report']) {
    a.files.read.mockResolvedValueOnce({ kind: 'file', real, bytes: Buffer.from('echo') })
    expect(await calls.openFile(A, '/repo/report.pdf')).toBe('Native.serverFileOtherType')
  }
  expect(shell.openPath).not.toHaveBeenCalled()
  expect(await readdir(folder)).toEqual([])
})

it('asks before opening a server\'s file that may run, and leaves nothing here on a no', async () => {
  const { calls, a, shell, confirmOpen } = await setup()
  for (const path of ['/repo/run.command', '/repo/program']) {
    expect(await calls.openFile(A, path)).toBe('')
    expect(confirmOpen).toHaveBeenLastCalledWith(basename(path), A)
  }
  expect(shell.openPath).not.toHaveBeenCalled()
  expect(await readdir(folder)).toEqual([])

  confirmOpen.mockResolvedValueOnce(true)
  expect(await calls.openFile(A, '/repo/run.command')).toBe('')
  const [opened] = shell.openPath.mock.calls.map((call: unknown[]) => String(call[0]))
  expect(basename(opened ?? '')).toBe('run.command')

  // A missing one is said to be, not asked about.
  confirmOpen.mockClear()
  a.files.read.mockRejectedValueOnce(new Error('gone'))
  expect(await calls.openFile(A, '/repo/run.command')).toBe('Native.cannotOpenFile')
  expect(confirmOpen).not.toHaveBeenCalled()
})

it('asks nothing for a server\'s documents, an editor, or a file of this machine', async () => {
  const { calls, shell, confirmOpen } = await setup()
  for (const path of ['/repo/notes.md', '/repo/photo.png', '/repo/report.pdf']) expect(await calls.openFile(A, path)).toBe('')
  expect(await calls.openWith(A, '/repo/run.command', 'editor-a')).toBe('')
  const own = join(folder, 'run.command')
  await writeFile(own, '')
  expect(await calls.openFile('local', own)).toBe('')
  expect(shell.openPath).toHaveBeenCalledTimes(4)
  expect(confirmOpen).not.toHaveBeenCalled()
})

it.runIf(process.platform === 'win32' || process.platform === 'darwin')('marks a server\'s file copied here as come from elsewhere, each time it opens', async () => {
  const { calls, shell } = await setup()
  const mark = async (file: string) => process.platform === 'win32'
    ? readFile(`${file}:Zone.Identifier`, 'utf8')
    : execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file], { encoding: 'utf8' })
  for (let time = 0; time < 2; time++) {
    expect(await calls.openFile(A, '/repo/notes.md')).toBe('')
    const opened = shell.openPath.mock.calls.map((call: unknown[]) => String(call[0]))
    expect(await mark(opened[time] ?? '')).toContain(process.platform === 'win32' ? 'ZoneId=3' : 'Antumi')
  }
  const own = join(folder, 'own.md')
  await writeFile(own, '')
  expect(await calls.openFile('local', own)).toBe('')
  await expect((async () => mark(own))()).rejects.toThrow()
})

it('shows and opens a file of this machine only for a host whose files are here', async () => {
  const { calls, shell, openWith } = await setup()
  const file = join(folder, 'a.txt')
  await writeFile(file, 'here')
  expect(await calls.revealFile(A, [file])).toBeNull()
  expect(await calls.revealFile('local', ['/nowhere/at/all', '~/a.txt'])).toBe(file)
  expect(shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(file)
  expect(await calls.openFile('local', file)).toBe('')
  expect(shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
  expect(await calls.openWith('local', file, 'editor-b')).toBe('')
  expect(openWith).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'editor-b' }), file)
})

it('opens a server file only in an editor that reaches that server', async () => {
  const { calls, shell, openWith } = await setup()
  expect((await calls.openWithApps(A)).map((app) => app.id)).toEqual(['editor-a'])
  expect((await calls.openWithApps(B)).map((app) => app.id)).toEqual(['editor-b'])
  expect((await calls.openWithApps('local')).map((app) => app.id)).toEqual(['editor-a', 'editor-b'])
  expect(await calls.openWith(B, '/repo/x', 'editor-b')).toBe('')
  expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('editor://b/repo/x')
  expect(await calls.openWith(B, '/repo/x', 'editor-a')).toBe('Native.appCannotOpenServerFiles')
  expect(openWith).not.toHaveBeenCalled()
})

it('trashes no rule file for a server', async () => {
  const { calls, shell } = await setup()
  expect(await calls.trashNativeRuleFile(A, { path: '/home/a/CLAUDE.md' })).toMatchObject({ ok: false, reason: 'remote-backend' })
  expect(shell.trashItem).not.toHaveBeenCalled()
})
