import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, parse } from 'node:path'
import { urlPath } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HostKey } from '../shared/backend-location'
import { previewOrigin } from '../shared/file-preview'
import { AgentPreviewPages } from './agent-preview-pages'
import { BackendSessions, type HostSession } from './backend-sessions'
import { servePreview } from './file-preview'

const session = (over: Partial<HostSession> = {}): HostSession => ({
  where: null,
  start: async () => null,
  endpoint: async () => null,
  replaceOldDaemon: async () => {},
  setBrowserHost: () => {},
  stop: () => {},
  toBackendPath: (path) => path,
  fromBackendPath: (path) => path,
  dialogStart: () => undefined,
  files: () => null,
  socksPort: async () => null,
  ...over
})

function server(name: string) {
  const read = vi.fn(async (path: string) => path === '/repo/page.html'
    ? { kind: 'file' as const, real: path, bytes: Buffer.from(`<p>${name}</p>`) }
    : { kind: 'missing' as const })
  const files = { read, isDirectory: async () => false, put: async (path: string) => ({ kind: 'ok' as const, path }), editors: [], editorUrl: () => null }
  return { read, session: session({ where: { kind: 'ssh', host: name }, fromBackendPath: () => null, files: () => files }) }
}

let folder: string
beforeEach(async () => { folder = await realpath(await mkdtemp(join(tmpdir(), 'antumi-previews-'))) })
afterEach(() => rm(folder, { recursive: true, force: true }))

async function setup(on: readonly HostKey[] = ['local', 'ssh:a', 'ssh:b', 'wsl:Ubuntu']) {
  const a = server('a')
  const b = server('b')
  const wsl = session({ where: { kind: 'wsl', distro: 'Ubuntu' }, fromBackendPath: (path) => join(folder, 'share', path) })
  const sessions = new BackendSessions({
    local: session(),
    open: async (location) => location.kind === 'wsl' ? wsl : location.kind === 'ssh' && location.host === 'a' ? a.session : b.session,
    hostId: async () => null
  })
  await sessions.connect({ kind: 'ssh', host: 'a' })
  await sessions.connect({ kind: 'ssh', host: 'b' })
  await sessions.connect({ kind: 'wsl', distro: 'Ubuntu' })
  const connected = (host: unknown) => on.find((each) => each === host) ?? null
  const get = (url: string) => servePreview(new Request(url), { sessions, connected, settled: async (host) => connected(host) })
  return { a, b, get }
}

it('reads a file from the host its URL names', async () => {
  const { a, b, get } = await setup()
  const shown = await get(`${previewOrigin('ssh:b')}/repo/page.html?v=1`)
  expect(shown.status).toBe(200)
  expect(await shown.text()).toContain('<p>b</p>')
  expect(b.read).toHaveBeenCalledExactlyOnceWith('/repo/page.html', expect.any(Number))
  expect(a.read).not.toHaveBeenCalled()
  // The page loads from its own host only.
  expect(shown.headers.get('content-security-policy')).toContain(`img-src ${previewOrigin('ssh:b')} `)
  expect(shown.headers.get('content-security-policy')).not.toMatch(/antumi-preview:(?!\/\/)/)
  expect((await get(`${previewOrigin('ssh:a')}/repo/none.html`)).status).toBe(404)
})

it('reads one path of this machine and of WSL each where it is', async () => {
  const { get } = await setup()
  const distroFolder = '/' + folder.slice(parse(folder).root.length).split('\\').join('/')
  await mkdir(join(folder, 'share', distroFolder), { recursive: true })
  await writeFile(join(folder, 'a.txt'), 'here')
  await writeFile(join(folder, 'share', distroFolder, 'a.txt'), 'distro')
  expect(await (await get(`${previewOrigin('local')}${urlPath(join(folder, 'a.txt'))}`)).text()).toBe('here')
  expect(await (await get(`${previewOrigin('wsl:Ubuntu')}${urlPath(`${distroFolder}/a.txt`)}`)).text()).toBe('distro')
})

// Every part of a path, folders and the file alike, as names on a disk may be.
describe('a path in a preview URL', () => {
  const NAMES = ['预览 dir', '图 #1?.png', '100% done', '%20', '%2e%2e', '%E9%A2', 'a+b & c=d', 'ends in space ', ' starts', 'semi;colon:12', "quote's (1) [2]", 'e\u0301 é', '😀', 'a\\b']
  const onDisk = process.platform === 'win32' ? NAMES.filter((name) => !/[?:\\]|\s$/.test(name)) : NAMES

  it.each(onDisk)('opens the file it was made of on this machine: %j', async (name) => {
    const { get } = await setup()
    const file = join(folder, name, 'in it', name)
    await mkdir(join(folder, name, 'in it'), { recursive: true })
    await writeFile(file, name)
    const shown = await get(`${previewOrigin('local')}${urlPath(file)}?v=1`)
    expect(shown.status).toBe(200)
    expect(await shown.text()).toBe(name)
  })

  it.each(NAMES)('is asked of a server as it is there: %j', async (name) => {
    const { b, get } = await setup()
    const file = `/repo/${name}/in it/${name}`
    await get(`${previewOrigin('ssh:b')}${urlPath(file)}`)
    expect(b.read).toHaveBeenCalledExactlyOnceWith(file, expect.any(Number))
  })

  it.each([
    ['C:\\Users\\me\\预览 dir\\图 #1.png', 'C:/Users/me/预览 dir/图 #1.png'],
    ['d:/100% done/a+b/%20.png', 'd:/100% done/a+b/%20.png'],
    ['\\\\wsl.localhost\\Ubuntu\\home\\me\\预览 dir\\a.png', '//wsl.localhost/Ubuntu/home/me/预览 dir/a.png']
  ])('is spelled for Windows again: %s', async (path, spelled) => {
    const fromBackendPath = vi.fn(() => null)
    const sessions = new BackendSessions({ local: session({ fromBackendPath }), open: async () => null })
    await servePreview(new Request(`${previewOrigin('local')}${urlPath(path)}`), { sessions, connected: () => 'local', settled: async () => 'local' }, 'win32')
    expect(fromBackendPath).toHaveBeenCalledExactlyOnceWith(spelled)
  })

  it('leads a page to what lies beside it, in a folder of any name', async () => {
    const { get } = await setup()
    await mkdir(join(folder, '预览 dir', 'res'), { recursive: true })
    await writeFile(join(folder, '预览 dir', 'res', '图#1.png'), 'picture')
    const page = `${previewOrigin('local')}${urlPath(join(folder, '预览 dir', 'page.html'))}`
    expect(await (await get(new URL('res/%E5%9B%BE%231.png', page.replace('antumi-preview:', 'http:')).href.replace('http:', 'antumi-preview:'))).text()).toBe('picture')
  })
})

it('shows nothing of a host the app is not on', async () => {
  const { a, get } = await setup(['ssh:b'])
  await writeFile(join(folder, 'a.txt'), 'here')
  for (const origin of [previewOrigin('local'), 'antumi-preview://file', 'antumi-preview://nowhere', 'antumi-preview://ssh']) {
    expect((await get(`${origin}${urlPath(join(folder, 'a.txt'))}`)).status, origin).toBe(404)
  }
  expect((await get(`${previewOrigin('ssh:a')}/repo/page.html`)).status).toBe(404)
  expect(a.read).not.toHaveBeenCalled()
})

it('refuses a path that becomes a network share', async () => {
  const { b, get } = await setup()
  expect((await get(`${previewOrigin('ssh:b')}//evil.example/share/a.png`)).status).toBe(404)
  expect(b.read).not.toHaveBeenCalled()
})

it('serves an agent page from the core of its conversation\'s host', async () => {
  const pages = new AgentPreviewPages()
  const reference = { conversationId: 'c1', path: '/repo/page.html' }
  const a = pages.create(1, 'ssh:a', reference)
  const b = pages.create(1, 'ssh:b', reference)
  const read = async ({ host }: { host: HostKey }) => new Response(host)
  const get = (id: string) => pages.serve(new Request(`antumi-agent-preview://${id}/repo/page.html`), read)
  expect(await (await get(a)).text()).toBe('ssh:a')
  expect(await (await get(b)).text()).toBe('ssh:b')
  pages.remove(1, a)
  expect((await get(a)).status).toBe(404)
  expect((await get(b)).status).toBe(200)
})
