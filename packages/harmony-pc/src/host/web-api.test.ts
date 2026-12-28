import type { BackendFileRead, BackendFiles } from '../../../desktop/src/main/linux-backend/backend-elsewhere'
import type { BackendAccess, ConnectedHost, HostChange, HostPlaces } from '../../../desktop/src/shared/backend-location'
import { describe, expect, it, vi } from 'vitest'
import { createWebApi, type HostBackendApi } from './web-api'
import type { WebApiRequest } from './static-server'

// The backend the routes ask, standing in for the host's: answers preset, calls watched.
class FakeBackend implements HostBackendApi {
  accessResult: BackendAccess = { where: null, filesHere: true }
  hostsResult: ConnectedHost[] = [{ key: 'local', location: { kind: 'local' }, name: null, on: true, state: 'up', problem: null, access: this.accessResult, version: null, newer: false, mismatch: null, distro: null }]
  setOn = vi.fn(async (): Promise<HostChange> => 'done')
  addServer = vi.fn(async (): Promise<HostChange> => 'done')
  editServer = vi.fn(async (): Promise<HostChange> => 'done')
  removeServer = vi.fn(async (): Promise<HostChange> => 'last')
  read: BackendFileRead = { kind: 'missing' }
  hasFiles = true

  async access(): Promise<BackendAccess> {
    return this.accessResult
  }

  async hosts(): Promise<ConnectedHost[]> {
    return this.hostsResult
  }

  async places(): Promise<HostPlaces> {
    return { ssh: true, wsl: 'no' }
  }

  async files(): Promise<BackendFiles | null> {
    if (!this.hasFiles) return null
    return {
      read: async (_path: string, _maxBytes: number): Promise<BackendFileRead> => this.read,
      isDirectory: async (_path: string): Promise<boolean | null> => null,
      put: async () => ({ kind: 'failed' as const, detail: 'not in test' }),
      editors: [],
      editorUrl: () => null
    }
  }
}

function request(method: 'GET' | 'POST', path: string, query = '', body = ''): WebApiRequest {
  return { method, path, query: new URLSearchParams(query), body: async () => Buffer.from(body) }
}

describe('web api', () => {
  it('answers where the backend runs and whether its files are here', async () => {
    const backend = new FakeBackend()
    backend.accessResult = { where: { kind: 'ssh', host: 'server.example' }, filesHere: false }
    const response = await createWebApi(backend, async () => {})(request('GET', '/antumi/backend-access'))
    expect(response?.status).toBe(200)
    expect(JSON.parse(String(response?.body))).toEqual(backend.accessResult)
  })

  it('answers which hosts there are and where else it can go', async () => {
    const backend = new FakeBackend()
    const api = createWebApi(backend, async () => {})
    const hosts = await api(request('GET', '/antumi/hosts'))
    expect(hosts?.status).toBe(200)
    expect(JSON.parse(String(hosts?.body))).toEqual(backend.hostsResult)
    expect(JSON.parse(String((await api(request('GET', '/antumi/host-places')))?.body))).toEqual({ ssh: true, wsl: 'no' })
  })

  it('makes each change and publishes the handshake again', async () => {
    const backend = new FakeBackend()
    const publish = vi.fn(async (): Promise<unknown> => undefined)
    const api = createWebApi(backend, publish)
    const post = async (path: string, body: unknown): Promise<unknown> => JSON.parse(String((await api(request('POST', path, '', JSON.stringify(body))))?.body))
    expect(await post('/antumi/host-on', { host: 'ssh:server.example', on: true })).toBe('done')
    expect(backend.setOn).toHaveBeenCalledWith('ssh:server.example', true)
    expect(await post('/antumi/server-add', { host: 'server.example', name: 'Box' })).toBe('done')
    expect(backend.addServer).toHaveBeenCalledWith({ host: 'server.example', name: 'Box' })
    expect(await post('/antumi/server-edit', { key: 'ssh:server.example', name: '' })).toBe('done')
    expect(backend.editServer).toHaveBeenCalledWith({ key: 'ssh:server.example', name: '' })
    expect(await post('/antumi/server-remove', 'ssh:server.example')).toBe('last')
    expect(backend.removeServer).toHaveBeenCalledWith('ssh:server.example')
    expect(publish).toHaveBeenCalledTimes(4)
  })

  it('rejects a change the schema refuses, without touching the backend', async () => {
    const backend = new FakeBackend()
    const publish = vi.fn(async (): Promise<unknown> => undefined)
    for (const [path, body] of [['/antumi/host-on', 'not json'], ['/antumi/host-on', '{"host":"ssh:-o","on":true}'], ['/antumi/server-add', '{"host":"two words"}'], ['/antumi/server-remove', '"nope"']] as const) {
      const response = await createWebApi(backend, publish)(request('POST', path, '', body))
      expect(response?.status).toBe(400)
    }
    for (const call of [backend.setOn, backend.addServer, backend.removeServer, publish]) expect(call).not.toHaveBeenCalled()
  })

  it('answers that a change failed, not an error', async () => {
    const backend = new FakeBackend()
    backend.setOn = vi.fn(async (): Promise<HostChange> => { throw new Error('cannot') })
    const response = await createWebApi(backend, async () => {})(request('POST', '/antumi/host-on', '', '{"host":"local","on":true}'))
    expect(response?.status).toBe(200)
    expect(JSON.parse(String(response?.body))).toBe('failed')
  })

  it('serves a preview of the backend\'s machine with the preview\'s headers', async () => {
    const backend = new FakeBackend()
    backend.read = { kind: 'file', real: '/srv/site/index.html', bytes: Buffer.from('<pre>hi</pre>') }
    const response = await createWebApi(backend, async () => {})(request('GET', '/antumi/preview', 'path=/srv/site/index.html'))
    expect(response?.status).toBe(200)
    expect(response?.type).toBe('text/html; charset=utf-8')
    expect(response?.headers).toEqual({ 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox' })
    expect(String(response?.body)).toBe('<pre>hi</pre>')
  })

  it('types a preview by what the asked path resolves to', async () => {
    const backend = new FakeBackend()
    backend.read = { kind: 'file', real: '/srv/pics/logo.svg', bytes: Buffer.from('<svg/>') }
    const response = await createWebApi(backend, async () => {})(request('GET', '/antumi/preview', 'path=/link'))
    expect(response?.type).toBe('image/svg+xml')
  })

  it('answers 404 for a preview without an absolute path or a files tunnel', async () => {
    const backend = new FakeBackend()
    const api = createWebApi(backend, async () => {})
    expect((await api(request('GET', '/antumi/preview')))?.status).toBe(404)
    expect((await api(request('GET', '/antumi/preview', 'path=relative')))?.status).toBe(404)
    backend.hasFiles = false
    expect((await api(request('GET', '/antumi/preview', 'path=/srv/site/index.html')))?.status).toBe(404)
  })

  it('answers 502 for an unreachable backend and 413 for a too-large file', async () => {
    const backend = new FakeBackend()
    const api = createWebApi(backend, async () => {})
    backend.read = { kind: 'unreachable', detail: 'down' }
    expect((await api(request('GET', '/antumi/preview', 'path=/srv/x')))?.status).toBe(502)
    backend.read = { kind: 'too-large' }
    expect((await api(request('GET', '/antumi/preview', 'path=/srv/x')))?.status).toBe(413)
  })

  it('leaves unknown routes and methods to the server', async () => {
    const api = createWebApi(new FakeBackend(), async () => {})
    expect(await api(request('GET', '/antumi/unknown'))).toBeNull()
    expect(await api(request('POST', '/antumi/backend-access'))).toBeNull()
    expect(await api(request('GET', '/'))).toBeNull()
  })
})
