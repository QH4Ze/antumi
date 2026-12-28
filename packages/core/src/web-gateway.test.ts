import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import {
  coreUrl, decodeWebScanLink, isRpcMethod, PREVIEW_MEDIA_SCRIPT, PROTOCOL_VERSION, rpcSchemas, urlPath, WebFrame, WebScanOpened, WebSession, WebSignedIn, WebDrop, webMayCall,
  type AgentPreviewRef
} from '@antumi/protocol'
import { until } from './fake-connection'
import { Rejection } from './rejection'
import { startRpcServer, type RpcHandlers, type RpcServer } from './rpc-server'
import { WebAccessService, type WebGatewayLauncher } from './web-access-service'
import { dropName } from './web-drops'
import { WEB_PAGE_GONE_MS } from './web-frames'
import { MAX_SIGN_INS, SCAN_OPEN_PER_MINUTE, SCAN_WAIT_PER_MINUTE, SIGN_IN_PER_MINUTE, WebGateway } from './web-gateway'
import { createCoreAsks } from './web-gateway-asks'
import type { WebGatewayToCore } from './web-gateway-ipc'
import { acceptedEncoding } from './web-interface-files'

const VERSION = '9.9.9'
const OUTSIDE = 'https://antumi.example.com'
const CONVERSATION = '22222222-2222-4222-8222-222222222222'
const SCRIPT = `console.log("${'antumi '.repeat(400)}")`

type Answer = { status: number; headers: http.IncomingHttpHeaders; body: Buffer; text: string }
type Page = { socket: WebSocket; frames: string[]; call(method: string, params?: unknown): Promise<{ result?: unknown; error?: { data?: { reason: string } } }>; closed: Promise<number> }

// The gateway against core's real RPC server and web access service, over real sockets.
describe('WebGateway', () => {
  let home: string
  let core: RpcServer
  let service: WebAccessService
  let gateway: WebGateway
  let port: number
  let now: number
  let phones: string | null
  let open: WebSocket[]
  let reads: (AgentPreviewRef & { resource?: string })[]
  let reached: string[]
  let written: string[]

  const local = () => `localhost:${port}`

  const ask = (method: string, url: string, options: { headers?: http.OutgoingHttpHeaders; body?: string | Buffer; to?: string } = {}): Promise<Answer> => new Promise((resolve, reject) => {
    const request = http.request({ host: options.to ?? '127.0.0.1', port, method, path: url, agent: false, headers: { host: local(), ...options.headers } }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        const body = Buffer.concat(chunks)
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body, text: body.toString('utf8') })
      })
      response.on('error', reject)
    })
    request.on('error', reject)
    request.end(options.body)
  })
  const get = (url: string, headers?: http.OutgoingHttpHeaders) => ask('GET', url, headers ? { headers } : {})
  const api = (method: string, url: string, token: string | null, body?: unknown, headers: http.OutgoingHttpHeaders = {}) => ask(method, url, {
    headers: { origin: `http://${local()}`, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: Buffer.isBuffer(body) ? body : JSON.stringify(body) })
  })
  const signIn = async (code = service.beginSignIn().code) => WebSignedIn.parse(JSON.parse((await api('POST', '/api/sign-in', null, { code, name: 'Chrome' })).text))

  const dial = (token: string | null, options: { host?: string; origin?: string | null; page?: string; path?: string } = {}): WebSocket => {
    const { host = local(), origin = `http://${local()}`, page = randomUUID() } = options
    const socket = new WebSocket(`ws://127.0.0.1:${port}${options.path ?? '/rpc'}`, ['antumi-web', ...(token ? [`antumi-token.${token}`] : []), `antumi-page.${page}`], { headers: { host, ...(origin ? { origin } : {}) } })
    socket.on('error', () => {})
    open.push(socket)
    return socket
  }
  // The status a WebSocket is turned away with, or 101.
  const refusal = (socket: WebSocket) => new Promise<number>((resolve) => {
    socket.once('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode ?? 0) })
    socket.once('open', () => resolve(101))
  })
  const page = async (token: string, options: Parameters<typeof dial>[1] = {}): Promise<Page> => {
    const socket = dial(token, options)
    const frames: string[] = []
    socket.on('message', (data) => frames.push(data.toString()))
    const closed = new Promise<number>((resolve) => socket.once('close', resolve))
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('close', () => reject(new Error('closed'))) })
    let id = 100
    const opened: Page = {
      socket, frames, closed,
      call: async (method, params = {}) => {
        const mine = ++id
        socket.send(JSON.stringify({ jsonrpc: '2.0', id: mine, method, params }))
        return await until(() => {
          const found = frames.map((frame) => JSON.parse(frame)).find((frame) => frame.id === mine)
          return found
        }, 10_000)
      }
    }
    // Answered once the gateway has declared the connection to core.
    await opened.call('web.status')
    return opened
  }

  beforeEach(async () => {
    home = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-webgw-')))
    now = 1_800_000_000_000
    phones = 'c0ffee'
    open = []
    reads = []
    reached = []
    written = []
    const files = path.join(home, 'renderer')
    mkdirSync(path.join(files, 'assets'), { recursive: true })
    writeFileSync(path.join(files, 'web.html'), '<!doctype html><title>Antumi</title>')
    writeFileSync(path.join(files, 'index.html'), 'the desktop\'s own')
    writeFileSync(path.join(files, 'web-build.json'), JSON.stringify({ version: VERSION, build: 'b1' }))
    writeFileSync(path.join(files, 'assets', 'app-1a2b.js'), SCRIPT)
    writeFileSync(path.join(files, 'worklet.js'), 'go()')
    writeFileSync(path.join(home, 'secret.js'), 'the token')
    symlinkSync(path.join(home, 'secret.js'), path.join(files, 'assets', 'link.js'))
    symlinkSync(home, path.join(files, 'assets', 'up'))

    const refuse = () => { throw new Rejection('not-in-test') }
    const implemented: Partial<RpcHandlers> = {
      'system.hello': ({ client, reads: named }, connection) => {
        connection.reads = new Set(named ?? [])
        // What core tells every client may come before the answer to its first word.
        core.broadcast('git.changed', {})
        if (client?.kind === 'web') service.authorize(connection, client.deviceId)
        return { protocolVersion: PROTOCOL_VERSION, serverVersion: VERSION, features: [], hostId: 'studio-id', hostName: 'Studio' }
      },
      'web.status': () => service.status(),
      'web.revoke': ({ deviceId }, connection) => service.revoke(deviceId, connection),
      'sessions.write': ({ sessionId, data }, connection) => {
        written.push(data)
        connection.notify('sessions.data', { sessionId, data, offset: 0 })
        return { ok: true }
      },
      'previews.read': ({ conversationId, path: named, resource }) => {
        reads.push({ conversationId, path: named, ...(resource ? { resource } : {}) })
        const found: Record<string, string> = { '/w/page.html': '<!doctype html><p>hi</p>', '/w/my style.css': 'p{}' }
        const body = found[resource ?? named]
        return body === undefined ? null : { data: Buffer.from(body).toString('base64') }
      }
    }
    // Tests only: every other method refuses, and says it was reached.
    const handlers = Object.fromEntries(Object.keys(rpcSchemas).filter(isRpcMethod).map((method) => [method, implemented[method] ?? (() => { reached.push(method); return refuse() })])) as RpcHandlers
    core = await startRpcServer({ port: 0, token: 'core-token', handlers })

    const launch: WebGatewayLauncher = (onMessage) => {
      const asks = createCoreAsks(onMessage)
      return {
        send: (message) => {
          if (message.type === 'start') {
            gateway = new WebGateway({
              ...message.config, port: 0, now: () => now, maxDropBytes: 64 * 1024, asks
            })
            void gateway.start().then((bound) => { port = bound; onMessage({ type: 'listening', port: bound }) })
          } else if (message.type === 'devices') gateway.setDevices(message.devices)
          else if (message.type === 'origins') gateway.setOrigins(message.origins)
          else asks.answered(message)
        },
        stop: () => gateway.stop()
      }
    }
    service = new WebAccessService({
      home, version: VERSION, ownFiles: files, launch, now: () => now, connections: () => core.connections,
      changed: (status) => core.broadcast('web.changed', { status }), phones: () => phones
    })
    await service.start(coreUrl({ port: core.port, token: 'core-token' }))
    await service.setEnabled(true)
    await until(() => service.status().state === 'running' || undefined)
  })

  afterEach(async () => {
    open.forEach((socket) => socket.terminate())
    await service.stop()
    await core.close()
    vi.restoreAllMocks()
    rmSync(home, { recursive: true, force: true })
  })

  describe('who is asking', () => {
    it('answers to this machine\'s names on any port, and to no other name', async () => {
      for (const host of [local(), '127.0.0.1:9000', 'localhost', 'LOCALHOST:1']) expect((await get('/', { host })).status, host).toBe(200)
      for (const host of ['evil.example', `evil.example:${port}`, '192.168.1.5:7840', 'localhost.evil.example', 'localhost:7840@evil.example', 'antumi.example.com']) {
        expect((await get('/', { host })).status, host).toBe(403)
      }
      const { token } = await signIn()
      expect(await refusal(dial(token, { host: 'evil.example', origin: 'http://evil.example' }))).toBe(403)
    })

    it('answers to an address the user registered, over https alone', async () => {
      const { token } = await signIn()
      await service.setOrigins([OUTSIDE])
      const host = 'antumi.example.com'
      expect((await get('/', { host })).status).toBe(200)
      expect(await refusal(dial(token, { host, origin: OUTSIDE }))).toBe(101)
      expect(await refusal(dial(token, { host, origin: 'http://antumi.example.com' }))).toBe(403)
      expect(await refusal(dial(token, { host, origin: 'https://other.example.com' }))).toBe(403)
      expect((await api('GET', '/api/session', token, undefined, { host, origin: OUTSIDE })).status).toBe(200)
      const live = await page(token, { host, origin: OUTSIDE })
      await service.setOrigins([])
      expect(await live.closed).toBe(1008)
      expect((await get('/', { host })).status).toBe(403)
    })

    // Reached by its own network address, this machine is to the gateway as another one would be.
    const network = Object.values(os.networkInterfaces()).flat().find((each) => each?.family === 'IPv4' && !each.internal)?.address
    it.skipIf(!network)('lets a proxy on the local network in when allowed, by a registered address alone', async () => {
      const to = network!
      const host = 'antumi.example.com'
      await service.setOrigins([OUTSIDE])
      await expect(ask('GET', '/', { to, headers: { host } })).rejects.toThrow()
      await service.setLanProxy(true)
      await until(() => service.status().state === 'running' || undefined)
      expect((await ask('GET', '/', { to, headers: { host } })).status).toBe(200)
      for (const other of [local(), `127.0.0.1:${port}`, `${to}:${port}`]) {
        expect((await ask('GET', '/', { to, headers: { host: other } })).status, other).toBe(403)
      }
      expect((await get('/')).status).toBe(200)
      const { token } = await signIn()
      const dialled = (named: string, origin: string) => {
        const socket = new WebSocket(`ws://${to}:${port}/rpc`, ['antumi-web', `antumi-token.${token}`, `antumi-page.${randomUUID()}`], { headers: { host: named, origin } })
        socket.on('error', () => {})
        open.push(socket)
        return socket
      }
      expect(await refusal(dialled(host, OUTSIDE))).toBe(101)
      expect(await refusal(dialled(local(), `http://${local()}`))).toBe(403)
    })

    it('refuses a page of another port on this machine, and one that does not say where it is from', async () => {
      const { token } = await signIn()
      for (const origin of ['http://localhost:3000', `http://127.0.0.1:${port}`, `https://${local()}`, 'null', null]) {
        expect(await refusal(dial(token, { origin })), String(origin)).toBe(403)
        const headers = { authorization: `Bearer ${token}`, ...(origin ? { origin } : {}) }
        expect((await ask('POST', '/api/frames', { headers, body: '{}' })).status, String(origin)).toBe(403)
        expect((await ask('POST', '/api/sign-in', { headers: origin ? { origin } : {}, body: '{}' })).status, String(origin)).toBe(403)
      }
      expect((await get('/api/session', { authorization: `Bearer ${token}` })).status).toBe(200)
      expect((await get('/api/session', { authorization: `Bearer ${token}`, origin: 'http://localhost:3000' })).status).toBe(403)
    })

    it('moves a page opened by IPv6 address to the name its policies can say', async () => {
      const answer = await get('/', { host: '[::1]:7840' })
      expect(answer.status).toBe(302)
      expect(answer.headers.location).toBe('http://localhost:7840/')
    })
  })

  describe('signing in with a phone', () => {
    const openScan = async () => WebScanOpened.parse(JSON.parse((await api('POST', '/api/scan', null, { name: 'Chrome' })).text))
    const wait = async (token: string) => JSON.parse((await api('POST', '/api/scan/wait', null, { token })).text).state

    it('lets the page in that shows the code, once the phone says so', async () => {
      const { code, link, token } = await openScan()
      expect(decodeWebScanLink(link)).toEqual({ computer: 'c0ffee', code })
      expect(link).not.toContain(token)
      expect(service.scanRequest(code)).toMatchObject({ name: 'Chrome', origin: `http://${local()}` })
      expect((await api('GET', '/api/session', token)).status).toBe(401)
      const waiting = wait(token)
      await service.answerScan(code, true, 'Pixel')
      expect(await waiting).toBe('allowed')
      expect((await api('GET', '/api/session', token)).status).toBe(200)
      expect(service.status().devices).toMatchObject([{ name: 'Chrome', approvedBy: 'Pixel' }])
    })

    it('says no where no phone could, and to other sites\' pages', async () => {
      expect((await ask('POST', '/api/scan', { headers: { origin: 'http://localhost:3000' }, body: '{"name":"x"}' })).status).toBe(403)
      expect((await api('POST', '/api/scan', null, {})).status).toBe(400)
      phones = null
      expect((await api('POST', '/api/scan', null, { name: 'Chrome' })).status).toBe(404)
      expect(await wait('nonsense')).toBe('expired')
    })

    it('forgets who was waiting once web access is off', async () => {
      const { code } = await openScan()
      await service.setEnabled(false)
      expect(() => service.scanRequest(code)).toThrow('no browser is waiting')
      await service.setEnabled(true)
      await until(() => service.status().state === 'running' || undefined)
      expect(() => service.scanRequest(code)).toThrow('no browser is waiting')
    })
  })

  describe('signing in', () => {
    it('takes a code once', async () => {
      const { code } = service.beginSignIn()
      const { token, deviceId } = await signIn(code)
      expect((await api('POST', '/api/sign-in', null, { code, name: 'x' })).status).toBe(403)
      const session = WebSession.parse(JSON.parse((await api('GET', '/api/session', token)).text))
      expect(session).toMatchObject({ deviceId, build: 'b1' })
      expect(session.files).toMatch(/^\/files\/[\w-]{43}$/)
    })

    it('refuses a late, replaced, malformed or oversized one', async () => {
      const first = service.beginSignIn().code
      const second = service.beginSignIn().code
      expect((await api('POST', '/api/sign-in', null, { code: first, name: 'x' })).status).toBe(403)
      now += 5 * 60_000
      expect((await api('POST', '/api/sign-in', null, { code: second, name: 'x' })).status).toBe(403)
      expect((await api('POST', '/api/sign-in', null, { code: second })).status).toBe(400)
      expect((await api('POST', '/api/sign-in', null, Buffer.from('not json'))).status).toBe(400)
      expect((await api('POST', '/api/sign-in', null, { code: 'x'.repeat(10_000), name: 'x' })).status).toBe(413)
    })

    it('needs the token everywhere else', async () => {
      const { token } = await signIn()
      for (const wrong of [null, 'nonsense', `${token}x`]) {
        expect((await api('GET', '/api/session', wrong)).status).toBe(401)
        expect((await api('POST', '/api/frames', wrong, {})).status).toBe(401)
        expect((await api('POST', '/api/drops?name=a', wrong, 'x')).status).toBe(401)
        expect((await api('DELETE', '/api/frames/x', wrong)).status).toBe(401)
        expect(await refusal(dial(wrong))).toBe(401)
      }
      expect(readdirSync(home)).not.toContain('drops')
      expect(await refusal(dial(token, { page: 'mine' }))).toBe(400)
      expect(await refusal(dial(token, { path: '/other' }))).toBe(404)
    })

    it('ends a sign-in unused for thirty days, but not one in use', async () => {
      const { token } = await signIn()
      const other = await signIn()
      await page(other.token)
      now += 30 * 24 * 60 * 60_000
      expect((await api('GET', '/api/session', token)).status).toBe(401)
      expect(await refusal(dial(token))).toBe(401)
      expect((await api('GET', '/api/session', other.token)).status).toBe(200)
    })

    it('closes a browser\'s pages the moment it is signed out, and leaves the others', async () => {
      const [a, b] = [await signIn(), await signIn()]
      const [one, two, other] = [await page(a.token), await page(a.token), await page(b.token)]
      expect(service.status().devices.map((device) => device.online)).toEqual([true, true])
      const { files } = WebSession.parse(JSON.parse((await api('GET', '/api/session', a.token)).text))
      const frame = WebFrame.parse(JSON.parse((await api('POST', '/api/frames', a.token, { kind: 'document', pageId: randomUUID(), document: 'x' })).text))
      await service.revoke(a.deviceId)
      await Promise.all([one.closed, two.closed])
      expect((await api('GET', '/api/session', a.token)).status).toBe(401)
      expect(await refusal(dial(a.token))).toBe(401)
      expect((await get(frame.url)).status).toBe(404)
      expect((await get(`${files}${urlPath(path.join(home, 'x.png'))}`)).status).toBe(404)
      expect((await other.call('web.status')).result).toMatchObject({ devices: [{ id: b.deviceId, online: true }] })
    })

    it('lets a browser sign itself out and hear so, but no other', async () => {
      const [a, b] = [await signIn(), await signIn()]
      const one = await page(a.token)
      expect((await one.call('web.revoke', { deviceId: b.deviceId })).error?.data?.reason).toBe('web-self-only')
      expect((await one.call('web.revoke', { deviceId: a.deviceId })).result).toMatchObject({ devices: [{ id: b.deviceId }] })
      await one.closed
    })
  })

  describe('the connection to core', () => {
    it('refuses what widens who can connect, whatever the page says it is', async () => {
      const { token, deviceId } = await signIn()
      const one = await page(token)
      const denied = Object.keys(rpcSchemas).filter(isRpcMethod).filter((method) => !webMayCall(method))
      expect(denied.length).toBeGreaterThan(30)
      const refused = async () => {
        for (const method of denied) expect((await one.call(method)).error?.data?.reason, method).toBe('web-not-allowed')
      }
      await refused()
      for (const client of [{ kind: 'web', deviceId }, { kind: 'web', deviceId: 'other' }, { kind: 'mobile', deviceId: 'phone' }, { kind: 'channel-tools', conversationId: CONVERSATION }, null]) {
        expect((await one.call('system.hello', { protocolVersion: PROTOCOL_VERSION, client })).error?.data?.reason).toBe('web-not-allowed')
      }
      expect((await one.call('system.hello', { protocolVersion: PROTOCOL_VERSION, reads: ['something'] })).result).toMatchObject({ hostId: 'studio-id', hostName: 'Studio' })
      expect([...core.connections].map((connection) => connection.web)).toEqual([{ deviceId }])
      expect([...core.connections][0]?.reads).toEqual(new Set(['something']))
      await refused()
      expect(reached).toEqual([])
      // Everything else reaches its handler.
      await one.call('projects.recent')
      await one.call('mobile.projectFolders')
      expect(reached).toEqual(['projects.recent', 'mobile.projectFolders'])
    })

    it('keeps the pairing notifications and what came before the page from it', async () => {
      const { token } = await signIn()
      const one = await page(token)
      // The gateway's own exchange with core stays its own, notifications before the answer included.
      expect(one.frames.filter((frame) => frame.includes('"id":0'))).toEqual([])
      expect(one.frames.filter((frame) => frame.includes('git.changed'))).toEqual([])
      core.connections.forEach((connection) => connection.notify('wechatRemote.changed', JSON.parse('{}')))
      core.broadcast('mobile.changed', JSON.parse('{"status":"pairing-code"}'))
      core.broadcast('git.changed', {})
      await until(() => one.frames.some((frame) => frame.includes('git.changed')) || undefined)
      expect(one.frames.join()).not.toContain('pairing-code')
      expect(one.frames.join()).not.toContain('wechatRemote')
    })

    it('says nothing back of the token it was given', async () => {
      const { token } = await signIn()
      const one = await page(token)
      expect(one.socket.protocol).toBe('antumi-web')
    })

    it('passes large frames both ways as they are, to a page that reads slowly too', async () => {
      const { token } = await signIn()
      const one = await page(token)
      const texts = [1, 2, 3].map((n) => `${n}${'界面🙂"\\\n'.repeat(400_000)}`)
      one.socket.pause()
      const answers = texts.map((data) => one.call('sessions.write', { sessionId: 's', data }))
      await until(() => written.length === 3 || undefined, 10_000)
      one.socket.resume()
      expect((await Promise.all(answers)).map((answer) => answer.result)).toEqual([{ ok: true }, { ok: true }, { ok: true }])
      const heard = one.frames.map((frame) => JSON.parse(frame)).filter((frame) => frame.method === 'sessions.data').map((frame) => frame.params.data)
      // Compared by hand: a failed match of this size would print all of it.
      expect(written.every((data, index) => data === texts[index])).toBe(true)
      expect(heard.length === 3 && heard.every((data, index) => data === texts[index])).toBe(true)
    }, 20_000)

    it('ends with core\'s side of it', async () => {
      const { token } = await signIn()
      const one = await page(token)
      core.connections.forEach((connection) => connection.close?.())
      expect(await one.closed).toBe(1001)
    })
  })

  describe('the interface\'s files', () => {
    it('serves the page uncached under its policy', async () => {
      const answer = await get('/')
      expect(answer.text).toContain('<title>Antumi</title>')
      expect(answer.headers).toMatchObject({ 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-type': 'text/html; charset=utf-8' })
      const policy = String(answer.headers['content-security-policy']).split('; ')
      expect(policy).toContain("script-src 'self'")
      expect(policy).toContain(`connect-src 'self' ws://${local()} blob:`)
      expect(policy).toContain(`frame-src http://${local()}/frame/`)
      expect(policy).toContain("frame-ancestors 'none'")
      await service.setOrigins([OUTSIDE])
      const outside = String((await get('/', { host: 'antumi.example.com' })).headers['content-security-policy'])
      expect(outside).toContain("connect-src 'self' wss://antumi.example.com blob:")
      expect(outside).toContain('frame-src https://antumi.example.com/frame/')
    })

    it('compresses as the browser takes it, and lets hashed names be kept', async () => {
      const plain = await get('/assets/app-1a2b.js')
      expect(plain.text).toBe(SCRIPT)
      expect(plain.headers['content-encoding']).toBeUndefined()
      expect(plain.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(plain.headers.vary).toBe('Accept-Encoding')
      for (let round = 0; round < 2; round++) {
        const br = await get('/assets/app-1a2b.js', { 'accept-encoding': 'gzip, deflate, br' })
        expect(br.headers['content-encoding']).toBe('br')
        expect(brotliDecompressSync(br.body).toString()).toBe(SCRIPT)
        const zipped = await get('/assets/app-1a2b.js', { 'accept-encoding': 'gzip, br;q=0' })
        expect(zipped.headers['content-encoding']).toBe('gzip')
        expect(gunzipSync(zipped.body).toString()).toBe(SCRIPT)
      }
      const small = await get('/worklet.js', { 'accept-encoding': 'br' })
      expect(small.headers['content-encoding']).toBeUndefined()
      expect(small.headers['cache-control']).toBe('no-cache')
      const head = await ask('HEAD', '/assets/app-1a2b.js')
      expect(head.body).toHaveLength(0)
      expect(head.headers['content-length']).toBe(String(Buffer.byteLength(SCRIPT)))
      expect(acceptedEncoding('br;q=0.0, gzip;q=0.5')).toBe('gzip')
      expect(acceptedEncoding(undefined)).toBeNull()
    })

    it('serves nothing outside its folder, by path or by link', async () => {
      const outside = [
        '/../secret.js', '/assets/../../secret.js', '/%2e%2e/secret.js', '/..%2fsecret.js', '/assets/..%5c..%5csecret.js', '//secret.js',
        '/assets/link.js', '/assets/up/secret.js', '/assets/', '/assets', '/%', '/%00', '/index.html', '/web.html', urlPath(path.join(home, 'secret.js'))
      ]
      for (const url of outside) {
        const answer = await get(url)
        expect(answer.status, url).toBe(404)
        expect(answer.text).not.toContain('token')
      }
      expect((await ask('POST', '/', { headers: { origin: `http://${local()}` } })).status).toBe(405)
      expect((await get('http://evil.example/')).status).toBe(400)
    })

    it('serves a rebuild made in place', async () => {
      const files = path.join(home, 'renderer')
      const { token } = await signIn()
      writeFileSync(path.join(files, 'assets', 'app-9z.js'), 'new()')
      expect((await get('/assets/app-9z.js')).status).toBe(404)
      writeFileSync(path.join(files, 'web-build.json'), JSON.stringify({ version: VERSION, build: 'build-two' }))
      expect(JSON.parse((await api('GET', '/api/session', token)).text).build).toBe('build-two')
      expect((await get('/assets/app-9z.js')).text).toBe('new()')
    })
  })

  describe('previews', () => {
    const add = async (token: string, body: unknown) => {
      const answer = await api('POST', '/api/frames', token, body)
      expect(answer.status, answer.text).toBe(200)
      return WebFrame.parse(JSON.parse(answer.text))
    }
    const policyOf = (answer: Answer) => String(answer.headers['content-security-policy']).split('; ')

    it('serves a conversation\'s page through core, sandboxed, with its own files alone', async () => {
      const { token } = await signIn()
      const frame = await add(token, { kind: 'preview', pageId: randomUUID(), conversationId: CONVERSATION, path: '/w/page.html' })
      expect(frame.url).toBe(`/frame/${frame.id}/w/page.html`)
      const answer = await get(frame.url)
      expect(answer.text).toBe(`<!doctype html><script>${PREVIEW_MEDIA_SCRIPT}</script><p>hi</p>`)
      const source = `http://${local()}/frame/${frame.id}/`
      expect(policyOf(answer)).toEqual(expect.arrayContaining(['sandbox allow-scripts', "default-src 'none'", `script-src ${source} 'unsafe-inline'`, "connect-src 'none'", "frame-src 'none'", `frame-ancestors http://${local()}`]))
      expect(answer.headers).toMatchObject({ 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'content-type': 'text/html; charset=utf-8' })
      const style = await get(`/frame/${frame.id}/w/my%20style.css`)
      expect(style.text).toBe('p{}')
      expect(policyOf(style)[0]).toBe('sandbox allow-scripts')
      expect(reads.at(-1)).toEqual({ conversationId: CONVERSATION, path: '/w/page.html', resource: '/w/my style.css' })
      expect((await get(`/frame/${frame.id}/w/missing.png`)).status).toBe(404)
      expect((await get(`/frame/${frame.id}/w/tool.exe`)).status).toBe(404)
      // Its reads were made as this browser, held to what one may do.
      expect([...core.connections].every((connection) => connection.web)).toBe(true)
    })

    it('serves a document and a plugin\'s page, each under its own policy', async () => {
      const { token } = await signIn()
      const pageId = randomUUID()
      const document = await add(token, { kind: 'document', pageId, document: '<p>chart</p>' })
      const shown = await get(document.url)
      expect(shown.text).toBe('<p>chart</p>')
      expect(policyOf(shown)[0]).toBe('sandbox allow-scripts')
      expect(shown.headers['content-security-policy']).toContain('https://cdnjs.cloudflare.com')
      expect((await get(`${document.url}more`)).status).toBe(404)
      const files = [{ path: 'my page.html', base64: Buffer.from('<p>plugin</p>').toString('base64') }, { path: 'js/a.js', base64: Buffer.from('go()').toString('base64') }]
      const plugin = await add(token, { kind: 'plugin', pageId, page: { version: '1.0.0', entry: 'my page.html', files } })
      const opened = await get(plugin.url)
      expect(opened.text).toBe('<p>plugin</p>')
      expect(policyOf(opened)).toEqual(expect.arrayContaining(['sandbox allow-scripts', `script-src http://${local()}/frame/${plugin.id}/`]))
      expect((await get(`/frame/${plugin.id}/js/a.js`)).text).toBe('go()')
      expect((await get(`/frame/${plugin.id}/js/../../${document.id}/`)).status).toBe(404)
      const viewer = await add(token, { kind: 'plugin', pageId, page: { version: '1.0.0', entry: 'my page.html', viewer: true, files } })
      const policy = policyOf(await get(viewer.url))
      expect(policy).toEqual(expect.arrayContaining(['sandbox allow-scripts', `img-src http://${local()}/frame/${viewer.id}/ data: blob:`, 'worker-src blob:', "connect-src 'none'"]))
      expect(policy.join(' ')).not.toContain('https:')
      expect((await api('POST', '/api/frames', token, { kind: 'plugin', pageId, page: { version: '1.0.0', entry: '../x.html', files } })).status).toBe(400)
    })

    it('forgets one its browser removed, but not at another\'s word', async () => {
      const [a, b] = [await signIn(), await signIn()]
      const frame = await add(a.token, { kind: 'document', pageId: randomUUID(), document: 'x' })
      expect((await api('DELETE', `/api/frames/${frame.id}`, b.token)).status).toBe(204)
      expect((await get(frame.url)).status).toBe(200)
      expect((await api('DELETE', `/api/frames/${frame.id}`, a.token)).status).toBe(204)
      expect((await get(frame.url)).status).toBe(404)
    })

    it('holds a page to its share, and lets go of what a page left', async () => {
      const { token } = await signIn()
      const pageId = randomUUID()
      const document = 'x'.repeat(6_000_000)
      const frames: WebFrame[] = []
      for (let index = 0; index < 5; index++) frames.push(await add(token, { kind: 'document', pageId, document }))
      expect((await api('POST', '/api/frames', token, { kind: 'document', pageId, document })).status).toBe(413)
      expect((await api('POST', '/api/frames', token, Buffer.alloc(13 * 1024 * 1024))).status).toBe(413)
      const other = await add(token, { kind: 'document', pageId: randomUUID(), document })
      const live = await page(token, { page: pageId })
      now += WEB_PAGE_GONE_MS
      gateway.heartbeat()
      expect((await get(other.url)).status).toBe(404)
      expect((await get(frames[0]!.url)).status).toBe(200)
      live.socket.close()
      await until(() => core.connections.size === 0 || undefined)
      gateway.heartbeat()
      expect((await get(frames[0]!.url)).status).toBe(200)
      now += WEB_PAGE_GONE_MS
      gateway.heartbeat()
      expect((await get(frames[0]!.url)).status).toBe(404)
    }, 20_000)

    it('ends a connection whose page stopped answering', async () => {
      const { token } = await signIn()
      const alive = await page(token)
      const dead = await page(token)
      dead.socket.pause()
      gateway.heartbeat()
      await until(() => core.connections.size === 2 || undefined)
      await new Promise((resolve) => setTimeout(resolve, 50))
      gateway.heartbeat()
      await until(() => core.connections.size === 1 || undefined)
      expect((await alive.call('web.status')).result).toBeDefined()
    })
  })

  describe('pictures and drops', () => {
    it('serves pictures from the disk to the browser that holds the key, and no other file', async () => {
      const { token } = await signIn()
      const { files } = WebSession.parse(JSON.parse((await api('GET', '/api/session', token)).text))
      const at = (name: string, body: string) => { writeFileSync(path.join(home, name), body); return `${files}${urlPath(path.join(home, name))}` }
      const shot = await get(at('my #1 shot.png', 'png'))
      expect(shot.text).toBe('png')
      expect(shot.headers).toMatchObject({ 'content-type': 'image/png', 'x-content-type-options': 'nosniff' })
      expect(shot.headers['access-control-allow-origin']).toBeUndefined()
      expect((await get(at('a.svg', '<svg/>'))).headers['content-security-policy']).toMatch(/^sandbox;/)
      for (const name of ['page.html', 'a.js', 'notes.txt', 'credentials.json', 'plain']) expect((await get(at(name, 'x'))).status, name).toBe(404)
      symlinkSync(path.join(home, 'secret.js'), path.join(home, 'picture.png'))
      expect((await get(`${files}${urlPath(path.join(home, 'picture.png'))}`)).status).toBe(404)
      expect((await get(`${files}${urlPath(home)}`)).status).toBe(404)
      expect((await get(`${files}//evil.example/share/a.png`)).status).toBe(404)
      expect((await get(`/files/${'x'.repeat(43)}${urlPath(path.join(home, 'a.svg'))}`)).status).toBe(404)
    })

    it('saves a drop under a safe name', async () => {
      const { token } = await signIn()
      const bytes = Buffer.from(Array.from({ length: 60_000 }, (_, index) => index % 256))
      const saved = WebDrop.parse(JSON.parse((await api('POST', `/api/drops?name=${encodeURIComponent('../../报告 1.pdf')}`, token, bytes)).text)).path
      expect(path.relative(path.join(home, 'drops'), saved)).toMatch(/^[0-9a-f-]{36}[\\/]报告 1\.pdf$/)
      expect(readFileSync(saved).equals(bytes)).toBe(true)
      if (process.platform !== 'win32') expect(statSync(saved).mode & 0o777).toBe(0o600)
      for (const [given, name] of [['', 'file'], ['..', 'file'], ['a/b\\c.txt', 'c.txt'], ['a\u0000:b?.txt. ', 'ab.txt'], ['con.txt', '_con.txt'], ['.env', '.env']] as const) expect(dropName(given)).toBe(name)
      expect(Buffer.byteLength(dropName(`${'长'.repeat(200)}.tar.gz`))).toBeLessThanOrEqual(200)
      expect(dropName(`${'长'.repeat(200)}.png`)).toMatch(/长\.png$/)
    })

    it('refuses one over the limit, declared or not, and leaves nothing of it', async () => {
      const { token } = await signIn()
      const body = Buffer.alloc(65 * 1024)
      expect((await api('POST', '/api/drops?name=big', token, body)).status).toBe(413)
      expect((await api('POST', '/api/drops?name=big', token, body, { 'transfer-encoding': 'chunked' })).status).toBe(413)
      const drops = path.join(home, 'drops')
      expect(readdirSync(drops)).toEqual([])
      // One given up half way.
      const request = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/api/drops?name=half', agent: false, headers: { host: local(), origin: `http://${local()}`, authorization: `Bearer ${token}`, 'content-length': 1000 } })
      request.on('error', () => {})
      request.write('part')
      await until(() => readdirSync(drops).length === 1 || undefined)
      request.destroy()
      await until(() => readdirSync(drops).length === 0 || undefined)
    })
  })

  describe('auth limits and cleanup', () => {
    it('rate limits /api/scan, /api/sign-in and /api/scan/wait per source with a sliding window', async () => {
      let firstCode = ''
      for (let index = 0; index < SCAN_OPEN_PER_MINUTE; index++) {
        const answer = await api('POST', '/api/scan', null, { name: `Chrome ${index}` })
        expect(answer.status).toBe(200)
        if (index === 0) firstCode = WebScanOpened.parse(JSON.parse(answer.text)).code
      }
      const blockedScan = await api('POST', '/api/scan', null, { name: 'Flood' })
      expect(blockedScan.status).toBe(429)
      expect(Number(blockedScan.headers['retry-after'])).toBeGreaterThanOrEqual(1)
      // Spoofed proxy headers must not bypass the peer rate limit.
      expect((await api('POST', '/api/scan', null, { name: 'Spoof' }, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(429)
      // The first open scan session was not evicted by the flood.
      expect(service.scanRequest(firstCode)).toMatchObject({ name: 'Chrome 0' })

      for (let index = 0; index < SIGN_IN_PER_MINUTE; index++) {
        expect((await api('POST', '/api/sign-in', null, { code: 'wrong', name: 'Chrome' })).status).toBe(403)
      }
      expect((await api('POST', '/api/sign-in', null, { code: 'wrong', name: 'Chrome' })).status).toBe(429)

      for (let index = 0; index < SCAN_WAIT_PER_MINUTE; index++) {
        expect((await api('POST', '/api/scan/wait', null, { token: 'unknown' })).status).toBe(200)
      }
      expect((await api('POST', '/api/scan/wait', null, { token: 'unknown' })).status).toBe(429)

      now += 60_000
      gateway.heartbeat()
      expect((await api('POST', '/api/scan', null, { name: 'After window' })).status).toBe(200)
      expect((await api('POST', '/api/sign-in', null, { code: 'wrong', name: 'After window' })).status).toBe(403)
    })

    const network = Object.values(os.networkInterfaces()).flat().find((each) => each?.family === 'IPv4' && !each.internal)?.address
    it.skipIf(!network)('isolates rate limits by peer address when lanProxy is enabled', async () => {
      const to = network!
      const host = 'antumi.example.com'
      await service.setOrigins([OUTSIDE])
      await service.setLanProxy(true)
      await until(() => service.status().state === 'running' || undefined)
      for (let index = 0; index < SCAN_OPEN_PER_MINUTE; index++) {
        const answer = await ask('POST', '/api/scan', { to, headers: { host, origin: OUTSIDE }, body: JSON.stringify({ name: 'LAN' }) })
        expect(answer.status).toBe(200)
      }
      expect((await ask('POST', '/api/scan', { to, headers: { host, origin: OUTSIDE }, body: JSON.stringify({ name: 'LAN' }) })).status).toBe(429)
      // Loopback keeps its own bucket.
      expect((await api('POST', '/api/scan', null, { name: 'Local' })).status).toBe(200)
    })

    it('bounds concurrent in-flight asks, cleans up on client disconnect, and returns 504 on timeout', async () => {
      const sent: WebGatewayToCore[] = []
      const asks = createCoreAsks((message) => sent.push(message), { timeoutMs: 80, waitTimeoutMs: 5_000 })
      const localGateway = new WebGateway({
        port: 0, lanProxy: false, coreUrl: coreUrl({ port: core.port, token: 'core-token' }),
        files: path.join(home, 'renderer'), drops: path.join(home, 'drops'), origins: [], devices: [], asks, now: () => now
      })
      const bound = await localGateway.start()
      const host = `localhost:${bound}`
      const post = (url: string, body: unknown) => new Promise<Answer>((resolve, reject) => {
        const request = http.request({ host: '127.0.0.1', port: bound, method: 'POST', path: url, agent: false, headers: { host, origin: `http://${host}` } }, (response) => {
          const chunks: Buffer[] = []
          response.on('data', (chunk: Buffer) => chunks.push(chunk))
          response.on('end', () => {
            const payload = Buffer.concat(chunks)
            resolve({ status: response.statusCode ?? 0, headers: response.headers, body: payload, text: payload.toString('utf8') })
          })
          response.on('error', reject)
        })
        request.on('error', reject)
        request.end(JSON.stringify(body))
      })

      try {
        const waiters: Promise<Answer>[] = []
        const rawRequests: http.ClientRequest[] = []
        for (let index = 0; index < MAX_SIGN_INS; index++) {
          if (index === MAX_SIGN_INS - 1) {
            const request = http.request({ host: '127.0.0.1', port: bound, method: 'POST', path: '/api/scan/wait', agent: false, headers: { host, origin: `http://${host}` } })
            request.on('error', () => {})
            request.end(JSON.stringify({ token: `t-${index}` }))
            rawRequests.push(request)
          } else {
            waiters.push(post('/api/scan/wait', { token: `t-${index}` }))
          }
        }
        await until(() => asks.pending() === MAX_SIGN_INS || undefined)

        // All MAX_SIGN_INS slots are held while IPC awaits replies, so the next ask is refused.
        expect((await post('/api/sign-in', { code: 'c', name: 'Chrome' })).status).toBe(503)

        // Disconnecting one waiting client frees both its pending IPC waiter and its concurrency slot.
        rawRequests[0]!.destroy()
        await until(() => asks.pending() === MAX_SIGN_INS - 1 || undefined)

        // With a slot free, a timed-out ask returns 504 and clears its pending waiter.
        expect((await post('/api/sign-in', { code: 'c', name: 'Chrome' })).status).toBe(504)
        expect(asks.pending()).toBe(MAX_SIGN_INS - 1)

        // Answering the remaining waits completes them cleanly.
        for (const message of sent) {
          if (message.type === 'scanWait') asks.answered({ type: 'scanState', requestId: message.requestId, state: 'waiting' })
        }
        const answers = await Promise.all(waiters)
        expect(answers.every((answer) => answer.status === 200)).toBe(true)
        expect(asks.pending()).toBe(0)
      } finally {
        await localGateway.stop()
      }
    })
  })
})
