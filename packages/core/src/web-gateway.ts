import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import http, { type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import type { Duplex, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { WebSocket, WebSocketServer } from 'ws'
import type { z } from 'zod'
import {
  connectRpc, decodePreviewRequestPath, MAX_WEB_DROP_BYTES, PREVIEW_MAX_BYTES, PREVIEW_TYPES, previewHtml, PROTOCOL_VERSION,
  RPC_MAX_FRAME_BYTES, RpcFrame, WEB_PAGE_SUBPROTOCOL, WEB_SUBPROTOCOL, WEB_TOKEN_SUBPROTOCOL, WebFrameRequest, WebPageId, WebScanOpenRequest,
  WebScanWaitRequest, WebSignInRequest,
  type AgentPreviewRef, type RpcConnection, type WebDrop, type WebScanAnswer, type WebSession, type WebSignedIn
} from '@antumi/protocol'
import { DropTooLarge, saveDrop } from './web-drops'
import { FramesFull, WebFrames, type FrameAnswer } from './web-frames'
import { AskAborted, AskTimedOut, type CoreAsks } from './web-gateway-asks'
import { WEB_IDLE_MS, type WebGatewayConfig, type WebGatewayDevice } from './web-gateway-ipc'
import { WebInterfaceFiles } from './web-interface-files'

// The web gateway's server (docs/WEB.md): the interface's files, the few things a page asks over
// HTTP, and each signed-in page's JSON-RPC carried to core over a loopback connection of its own,
// which core then holds to what a browser may do. It checks who is asking and from which page, and
// decides nothing else; core does.

export const MAX_WEB_SOCKETS = 64
export const MAX_SIGN_INS = 16
export const SIGN_IN_PER_MINUTE = 10
export const SCAN_OPEN_PER_MINUTE = 8
export const SCAN_WAIT_PER_MINUTE = 30
const RATE_WINDOW_MS = 60_000
const MAX_RATE_KEYS = 10_000
const MAX_CONNECTIONS = 512
const HEARTBEAT_MS = 30_000
const HELLO_TIMEOUT_MS = 10_000
const SEND_HIGH_WATER = 4 * 1024 * 1024
const SIGN_IN_BYTES = 4 * 1024
// A plugin page's files, in base64 inside JSON.
const FRAME_BYTES = 12 * 1024 * 1024
// How long a connection that only reads previews is kept for the next one.
const READER_IDLE_MS = 30_000
// Room for a large drop over a slow line; Node's five minutes is not.
const REQUEST_TIMEOUT_MS = 60 * 60_000

const PLAIN_HEADERS = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' }

export type WebGatewayOptions = Omit<WebGatewayConfig, 'port'> & {
  // 0 in tests.
  port: number
  asks: CoreAsks
  now?: () => number
  maxDropBytes?: number
}

type Session = { page: WebSocket; core: WebSocket; deviceId: string; origin: string; alive: boolean; end(code: number, reason: string): void }
type Reader = { rpc: Promise<RpcConnection>; idle: NodeJS.Timeout | null; reading: number }

class BodyTooLarge extends Error {}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

// The interface page's own policy: the desktop's (electron.vite.config.ts) with this address in
// place of the app's schemes. `origin` spells the WebSocket out, as Safari's 'self' leaves it out,
// and the only frames are the ones served here, so none can leave for another site.
export function webPagePolicy(origin: string): string {
  return [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:",
    `connect-src 'self' ${origin.replace(/^http/, 'ws')} blob:`, `frame-src ${origin}/frame/`,
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"
  ].join('; ')
}

export class WebGateway {
  private readonly server: http.Server
  private readonly sockets = new WebSocketServer({
    noServer: true,
    maxPayload: RPC_MAX_FRAME_BYTES,
    // The token among the offered ones is never sent back.
    handleProtocols: () => WEB_SUBPROTOCOL
  })
  private readonly files: WebInterfaceFiles
  private readonly frames: WebFrames
  private readonly sessions = new Set<Session>()
  private readonly readers = new Map<string, Reader>()
  private readonly rateHits = new Map<string, number[]>()
  private byToken = new Map<string, WebGatewayDevice>()
  private byFilesKey = new Map<string, WebGatewayDevice>()
  private origins: ReadonlySet<string> = new Set()
  private signingIn = 0
  private timer: NodeJS.Timeout | null = null
  private readonly now: () => number

  constructor(private readonly options: WebGatewayOptions) {
    this.now = options.now ?? Date.now
    this.files = new WebInterfaceFiles(options.files)
    this.frames = new WebFrames(this.now)
    this.setOrigins(options.origins)
    this.setDevices(options.devices)
    this.server = http.createServer({ requestTimeout: REQUEST_TIMEOUT_MS }, (request, response) => {
      this.handle(request, response).catch((error: unknown) => this.failed(response, error))
    })
    this.server.maxConnections = MAX_CONNECTIONS
    this.server.on('upgrade', (request, socket, head) => this.upgrade(request, socket, head))
  }

  async start(): Promise<number> {
    // Fails here rather than on a page's first request.
    await this.files.build()
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.options.port, this.options.lanProxy ? '0.0.0.0' : '127.0.0.1', () => {
        this.server.off('error', reject)
        resolve()
      })
    })
    this.timer = setInterval(() => this.heartbeat(), HEARTBEAT_MS)
    this.timer.unref()
    const address = this.server.address()
    return typeof address === 'object' && address !== null ? address.port : this.options.port
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer)
    for (const session of this.sessions) {
      session.page.terminate()
      session.core.terminate()
    }
    for (const deviceId of this.readers.keys()) this.closeReader(deviceId)
    if (!this.server.listening) return
    const closed = new Promise<void>((resolve) => this.server.close(() => resolve()))
    this.server.closeAllConnections()
    await closed
  }

  // A device gone from the list is signed out at once, with all that is its own.
  setDevices(devices: readonly WebGatewayDevice[]): void {
    const gone = new Set([...this.byToken.values()].map((device) => device.id))
    for (const device of devices) gone.delete(device.id)
    this.byToken = new Map(devices.map((device) => [device.tokenHash, device]))
    this.byFilesKey = new Map(devices.map((device) => [device.filesKey, device]))
    for (const id of gone) {
      this.frames.removeDevice(id)
      this.closeReader(id)
    }
    for (const session of this.sessions) if (gone.has(session.deviceId)) session.end(1008, 'signed out')
  }

  setOrigins(origins: readonly string[]): void {
    this.origins = new Set(origins)
    for (const session of this.sessions) if (session.origin.startsWith('https:') && !this.origins.has(session.origin)) session.end(1008, 'address removed')
  }

  // Lets go of what pages left, and of pages that stopped answering.
  heartbeat(): void {
    this.frames.sweep()
    this.sweepRates(this.now())
    for (const session of this.sessions) {
      // No answer can be told from a slow line while the page is held back (carryFrames) or still
      // has something on its way; one that is really gone, TCP gives up on.
      if (session.page.isPaused || session.page.bufferedAmount > 0) session.alive = true
      if (!session.alive) session.page.terminate()
      session.alive = false
      session.page.ping()
    }
  }

  // The origin this request was made to, from its Host: this machine's names on any port (an SSH
  // tunnel may end on another), or an address the user registered. Anything else is a name some
  // site pointed at this machine. From another machine only a registered address will do: that is
  // its proxy, while this machine's names would be a page over plain http.
  private originOf(request: IncomingMessage): string | null {
    const host = request.headers.host?.toLowerCase()
    if (!host) return null
    if (this.origins.has(`https://${host}`)) return `https://${host}`
    if (!request.socket.remoteAddress?.startsWith('127.')) return null
    return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host) ? `http://${host}` : null
  }

  private deviceOf(token: string | undefined): WebGatewayDevice | null {
    // Looked up by its hash, so timing says nothing of a token.
    const device = token ? this.byToken.get(sha256(token)) : undefined
    return device && !this.expired(device) ? device : null
  }

  private expired(device: WebGatewayDevice): boolean {
    return this.now() - device.lastSeenAt >= WEB_IDLE_MS && ![...this.sessions].some((session) => session.deviceId === device.id)
  }

  // ---- HTTP

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const origin = this.originOf(request)
    if (!origin) return plain(response, 403, 'Forbidden')
    // Split by hand: a URL parser takes //host for another address, and folds dots away unseen.
    const url = request.url ?? ''
    const at = url.indexOf('?')
    const pathname = at < 0 ? url : url.slice(0, at)
    if (!pathname.startsWith('/')) return plain(response, 400, 'Bad request')
    if (pathname.startsWith('/api/')) return await this.api(request, response, origin, pathname, new URLSearchParams(at < 0 ? '' : url.slice(at + 1)))
    const head = request.method === 'HEAD'
    if (request.method !== 'GET' && !head) return plain(response, 405, 'Method not allowed', { allow: 'GET, HEAD' })
    if (pathname === '/') return await this.page(response, origin, head)
    const frame = /^\/frame\/([^/]+)(\/.*)$/.exec(pathname)
    if (frame?.[1] && frame[2]) return await this.frame(response, this.frames.open(frame[1], frame[2], origin), origin, head)
    const picture = /^\/files\/([^/]+)(\/.*)$/.exec(pathname)
    if (picture?.[1] && picture[2]) return await this.picture(response, picture[1], picture[2], head)
    if (!await this.files.serve(pathname, request.headers['accept-encoding'], head, response)) plain(response, 404, 'Not found')
  }

  private failed(response: ServerResponse, error: unknown): void {
    // Never the address: it may carry a picture path's key.
    if (!response.destroyed) console.error('[antumi-web] request failed:', error instanceof Error ? error.message : error)
    if (response.headersSent) response.destroy()
    else plain(response, 500, 'Internal error')
  }

  private async page(response: ServerResponse, origin: string, head: boolean): Promise<void> {
    // No policy can name an IPv6 address, so the page moves to the name for the same machine.
    if (origin.startsWith('http://[::1]')) return void response.writeHead(302, { ...PLAIN_HEADERS, location: `${origin.replace('[::1]', 'localhost')}/` }).end()
    const body = await this.files.page()
    response.writeHead(200, {
      ...PLAIN_HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-length': body.length, 'content-security-policy': webPagePolicy(origin)
    })
    response.end(head ? undefined : body)
  }

  private async frame(response: ServerResponse, answer: FrameAnswer | null, origin: string, head: boolean): Promise<void> {
    if (!answer) return plain(response, 404, 'Not found')
    let { type, body } = answer.kind === 'body' ? answer : { type: PREVIEW_TYPES[path.posix.extname(answer.resource).toLowerCase()], body: null }
    if (answer.kind === 'preview') {
      const read = type ? await this.readPreview(answer.deviceId, answer.reference, answer.resource).catch(() => null) : null
      body = read && type?.startsWith('text/html') ? previewHtml(read.toString('utf8')) : read
    }
    if (!type || body === null) return plain(response, 404, 'Not found')
    response.writeHead(200, {
      ...PLAIN_HEADERS, 'content-type': type, 'content-length': Buffer.byteLength(body),
      // The sandbox holds however the address is opened: without it the page would be of the
      // interface's own origin, and could read the token there.
      'content-security-policy': `sandbox allow-scripts; ${answer.policy}; frame-ancestors ${origin}`,
      // A sandboxed page has no origin, so its own module scripts and fonts are another's to it.
      'access-control-allow-origin': '*'
    })
    response.end(head ? undefined : body)
  }

  // A picture on the backend's disk, for <img>, which can send no token: the key in the path is the
  // browser's own. Pictures alone, so it reads no other file.
  private async picture(response: ServerResponse, key: string, rest: string, head: boolean): Promise<void> {
    const device = this.byFilesKey.get(key)
    const named = device && !this.expired(device) ? decodePreviewRequestPath(`http://file${rest}`, process.platform === 'win32') : null
    if (!named || !path.isAbsolute(named) || named.includes('\0')) return plain(response, 404, 'Not found')
    let file: string
    let size: number
    try {
      // The type goes by the file a link leads to, not by the link's name.
      file = await realpath(named)
      const info = await stat(file)
      if (!info.isFile()) return plain(response, 404, 'Not found')
      size = info.size
    } catch {
      return plain(response, 404, 'Not found')
    }
    const type = PREVIEW_TYPES[path.extname(file).toLowerCase()]
    if (!type?.startsWith('image/') || size > PREVIEW_MAX_BYTES) return plain(response, 404, 'Not found')
    response.writeHead(200, {
      ...PLAIN_HEADERS, 'content-type': type, 'content-length': size, 'cross-origin-resource-policy': 'same-origin',
      // An SVG opened by itself is a document, and may carry scripts.
      'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"
    })
    if (head) response.end()
    else await pipeline(createReadStream(file), response).catch(() => response.destroy())
  }

  private async api(request: IncomingMessage, response: ServerResponse, origin: string, pathname: string, query: URLSearchParams): Promise<void> {
    const { method } = request
    const from = request.headers.origin
    if (from === undefined ? method !== 'GET' : from !== origin) return plain(response, 403, 'Forbidden')
    if (pathname === '/api/sign-in' && method === 'POST') return await this.signIn(request, response)
    if (pathname === '/api/scan' && method === 'POST') return await this.openScan(request, response, origin)
    if (pathname === '/api/scan/wait' && method === 'POST') return await this.waitScan(request, response)
    const device = this.deviceOf(/^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1])
    if (!device) return plain(response, 401, 'Not signed in')
    if (pathname === '/api/session' && method === 'GET') {
      const build = await this.files.build().catch(() => null)
      if (build === null) return plain(response, 503, 'No interface files')
      return json(response, { deviceId: device.id, build, files: `/files/${device.filesKey}` } satisfies WebSession)
    }
    if (pathname === '/api/frames' && method === 'POST') return await this.addFrame(request, response, device)
    const frame = /^\/api\/frames\/([^/]+)$/.exec(pathname)?.[1]
    if (frame && method === 'DELETE') {
      this.frames.remove(device.id, frame)
      return void response.writeHead(204, PLAIN_HEADERS).end()
    }
    if (pathname === '/api/drops' && method === 'POST') return await this.drop(request, response, query.get('name') ?? '')
    plain(response, 404, 'Not found')
  }

  private signIn(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return this.runSignIn('sign-in', SIGN_IN_PER_MINUTE, request, response, WebSignInRequest, async (asked, signal) => {
      const answer = await this.options.asks.signIn(asked.code, asked.name, signal)
      if (!answer) return plain(response, 403, 'This link has expired')
      json(response, answer satisfies WebSignedIn)
    })
  }

  private openScan(request: IncomingMessage, response: ServerResponse, origin: string): Promise<void> {
    return this.runSignIn('scan', SCAN_OPEN_PER_MINUTE, request, response, WebScanOpenRequest, async (asked, signal) => {
      const opened = await this.options.asks.openScan(asked.name, origin, signal)
      if (!opened) return plain(response, 404, 'No phone to sign in with')
      json(response, opened)
    })
  }

  // Held until a phone answers, or for a while: core ends it, and an earlier one for the same page.
  private waitScan(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return this.runSignIn('scan-wait', SCAN_WAIT_PER_MINUTE, request, response, WebScanWaitRequest, async (asked, signal) => {
      json(response, { state: await this.options.asks.waitScan(asked.token, signal) } satisfies WebScanAnswer)
    })
  }

  // What someone not signed in may ask: rate-limited per source and bounded in flight across the
  // full request (body read and IPC wait), aborting the wait if the client disconnects early.
  private async runSignIn<Schema extends z.ZodType>(
    bucket: 'sign-in' | 'scan' | 'scan-wait',
    perMinute: number,
    request: IncomingMessage,
    response: ServerResponse,
    schema: Schema,
    run: (asked: z.infer<Schema>, signal: AbortSignal) => Promise<void>
  ): Promise<void> {
    if (this.rateLimit(bucket, request, response, perMinute)) return
    if (this.signingIn >= MAX_SIGN_INS) return plain(response, 503, 'Busy')
    this.signingIn++
    const controller = new AbortController()
    const onClose = () => {
      if (!response.writableEnded) controller.abort()
    }
    response.on('close', onClose)
    if (response.destroyed || response.closed) onClose()
    try {
      const body = await jsonBody(request, response, SIGN_IN_BYTES)
      if (!body) return
      const asked = schema.safeParse(body.value)
      if (!asked.success) return plain(response, 400, 'Bad request')
      if (controller.signal.aborted) return
      await run(asked.data, controller.signal)
    } catch (error) {
      if (error instanceof AskAborted) return
      if (error instanceof AskTimedOut) return plain(response, 504, 'Timed out')
      throw error
    } finally {
      response.off('close', onClose)
      this.signingIn--
    }
  }

  private rateLimit(bucket: string, request: IncomingMessage, response: ServerResponse, perMinute: number): boolean {
    const now = this.now()
    const key = `${bucket}:${clientAddress(request)}`
    const recent = (this.rateHits.get(key) ?? []).filter((at) => now - at < RATE_WINDOW_MS)
    if (recent.length >= perMinute) {
      this.rateHits.set(key, recent)
      const retryAfter = Math.max(1, Math.ceil((recent[0]! + RATE_WINDOW_MS - now) / 1_000))
      plain(response, 429, 'Too many requests', { 'retry-after': String(retryAfter) })
      return true
    }
    recent.push(now)
    this.rateHits.set(key, recent)
    if (this.rateHits.size > MAX_RATE_KEYS) {
      this.sweepRates(now)
      const oldest = this.rateHits.keys().next().value
      if (this.rateHits.size > MAX_RATE_KEYS && oldest !== undefined) this.rateHits.delete(oldest)
    }
    return false
  }

  private sweepRates(now: number): void {
    for (const [key, times] of this.rateHits) {
      const recent = times.filter((at) => now - at < RATE_WINDOW_MS)
      if (recent.length) this.rateHits.set(key, recent)
      else this.rateHits.delete(key)
    }
  }

  private async addFrame(request: IncomingMessage, response: ServerResponse, device: WebGatewayDevice): Promise<void> {
    const body = await jsonBody(request, response, FRAME_BYTES)
    if (!body) return
    const asked = WebFrameRequest.safeParse(body.value)
    if (!asked.success) return plain(response, 400, 'Bad request')
    // Signed out while its body came in.
    if (!this.byToken.has(device.tokenHash)) return plain(response, 401, 'Not signed in')
    try {
      json(response, this.frames.add(device.id, asked.data))
    } catch (error) {
      if (error instanceof FramesFull) plain(response, 413, 'Too many previews')
      else plain(response, 400, 'Bad request')
    }
  }

  private async drop(request: IncomingMessage, response: ServerResponse, name: string): Promise<void> {
    const max = this.options.maxDropBytes ?? MAX_WEB_DROP_BYTES
    if (Number(request.headers['content-length'] ?? 0) > max) return refuseBody(request, response)
    try {
      json(response, { path: await saveDrop(this.options.drops, name, request, max) } satisfies WebDrop)
    } catch (error) {
      if (error instanceof DropTooLarge) refuseBody(request, response)
      // The browser gave up on it: there is nobody to answer.
      else if (request.destroyed && !request.complete) response.destroy()
      else throw error
    }
  }

  // ---- WebSocket

  private upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    // An unhandled error on it would end the gateway.
    socket.on('error', () => socket.destroy())
    const refuse = (status: number) => {
      socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
    }
    const origin = this.originOf(request)
    if (!origin || request.headers.origin !== origin) return refuse(403)
    if ((request.url ?? '').split('?')[0] !== '/rpc') return refuse(404)
    const offered = (request.headers['sec-websocket-protocol'] ?? '').split(',').map((each) => each.trim())
    const named = (prefix: string) => offered.find((each) => each.startsWith(prefix))?.slice(prefix.length)
    const device = this.deviceOf(named(WEB_TOKEN_SUBPROTOCOL))
    if (!device) return refuse(401)
    const page = WebPageId.safeParse(named(WEB_PAGE_SUBPROTOCOL))
    if (!page.success || !offered.includes(WEB_SUBPROTOCOL)) return refuse(400)
    if (this.sessions.size >= MAX_WEB_SOCKETS) return refuse(503)
    this.sockets.handleUpgrade(request, socket, head, (accepted) => this.carry(accepted, device, page.data, origin))
  }

  // One loopback connection to core per page, declared as that browser's before anything of the
  // page's reaches it. From then on frames pass as they are, both ways.
  private carry(page: WebSocket, device: WebGatewayDevice, pageId: string, origin: string): void {
    const core = new WebSocket(this.options.coreUrl, { maxPayload: RPC_MAX_FRAME_BYTES })
    let ended = false
    const session: Session = {
      page, core, deviceId: device.id, origin, alive: true,
      // Core's last answers come before its side closes (a browser signing itself out gets its own),
      // and the page's follows.
      end: (code, reason) => {
        if (ended) return
        ended = true
        if (core.readyState === WebSocket.OPEN) {
          core.once('close', () => page.close(code, reason))
          core.close()
        } else page.close(code, reason)
        setTimeout(() => { page.terminate(); core.terminate() }, 2_000).unref()
      }
    }
    this.sessions.add(session)
    this.frames.connected(device.id, pageId)
    page.on('error', () => page.terminate())
    core.on('error', () => core.terminate())
    page.on('pong', () => { session.alive = true })
    page.on('message', () => { session.alive = true })
    page.on('close', () => {
      this.sessions.delete(session)
      this.frames.disconnected(device.id, pageId)
      const known = this.byToken.get(device.tokenHash)
      if (known) known.lastSeenAt = this.now()
      core.close()
    })
    core.on('close', () => { if (!ended) page.close(1001, 'core is gone') })
    // Nothing of the page's is read until core knows whose connection it is.
    page.pause()
    this.declare(core, device.id).then(() => {
      carryFrames(page, core)
      carryFrames(core, page)
      page.resume()
    }, () => session.end(1011, 'core refused'))
  }

  // Core may send what it tells every client before it answers; the page asked for none of it.
  private declare(core: WebSocket, deviceId: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const done = (error?: Error) => {
        clearTimeout(deadline)
        core.off('message', answer)
        if (error) reject(error)
        else resolve()
      }
      const deadline = setTimeout(() => done(new Error('core did not answer')), HELLO_TIMEOUT_MS)
      const answer = (data: { toString(): string }) => {
        const frame = RpcFrame.safeParse(parsed(data.toString()))
        if (!frame.success) return
        if ('error' in frame.data) done(new Error(frame.data.error.message))
        else if ('result' in frame.data) done()
      }
      core.on('message', answer)
      core.once('close', () => done(new Error('core is gone')))
      core.once('open', () => core.send(JSON.stringify({
        jsonrpc: '2.0', id: 0, method: 'system.hello', params: { protocolVersion: PROTOCOL_VERSION, client: { kind: 'web', deviceId } }
      })))
    })
  }

  // ---- Previews of a conversation's files, which only core may say are its own to show

  private async readPreview(deviceId: string, reference: AgentPreviewRef, resource: string): Promise<Buffer | null> {
    const reader = this.readers.get(deviceId) ?? this.openReader(deviceId)
    if (reader.idle) clearTimeout(reader.idle)
    reader.idle = null
    reader.reading++
    try {
      const file = await (await reader.rpc).call('previews.read', { ...reference, resource })
      return file ? Buffer.from(file.data, 'base64') : null
    } finally {
      if (--reader.reading === 0 && this.readers.get(deviceId) === reader) reader.idle = setTimeout(() => this.closeReader(deviceId), READER_IDLE_MS).unref()
    }
  }

  private openReader(deviceId: string): Reader {
    const reader: Reader = { rpc: connectRpc(this.options.coreUrl, { kind: 'web', deviceId }), idle: null, reading: 0 }
    this.readers.set(deviceId, reader)
    const gone = () => { if (this.readers.get(deviceId) === reader) this.closeReader(deviceId) }
    reader.rpc.then((rpc) => rpc.closed).then(gone, gone)
    return reader
  }

  private closeReader(deviceId: string): void {
    const reader = this.readers.get(deviceId)
    if (!reader) return
    this.readers.delete(deviceId)
    if (reader.idle) clearTimeout(reader.idle)
    reader.rpc.then((rpc) => rpc.close(), () => {})
  }
}

// A side that reads slowly holds the other back rather than filling the gateway's memory.
function carryFrames(from: WebSocket, to: WebSocket): void {
  from.on('message', (data, isBinary) => {
    if (to.readyState !== WebSocket.OPEN) return
    to.send(Array.isArray(data) ? Buffer.concat(data) : data, { binary: isBinary }, () => {
      if (from.isPaused && to.bufferedAmount < SEND_HIGH_WATER / 2) from.resume()
    })
    if (to.bufferedAmount > SEND_HIGH_WATER) from.pause()
  })
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// Normalized peer IP (IPv4-mapped IPv6 and zone IDs stripped). X-Forwarded-For is not trusted
// because web-gateway has no proxy allowlist and lanProxy exposes the port to the whole LAN.
function clientAddress(request: IncomingMessage): string {
  const raw = (request.socket.remoteAddress ?? '').trim().toLowerCase()
  return raw.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/, '').replace(/%.*$/, '') || 'unknown'
}

function plain(response: ServerResponse, status: number, text: string, headers: http.OutgoingHttpHeaders = {}): void {
  if (response.headersSent || response.destroyed) return
  response.writeHead(status, { ...PLAIN_HEADERS, 'content-type': 'text/plain; charset=utf-8', ...headers })
  response.end(text)
}

function json(response: ServerResponse, body: unknown): void {
  if (response.headersSent || response.destroyed) return
  response.writeHead(200, { ...PLAIN_HEADERS, 'content-type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

// The rest is read, not kept, before the answer: on a connection to be closed after it, as a proxy
// asks for, Node would cut off a sender mid-way, which then hears nothing.
function refuseBody(request: IncomingMessage, response: ServerResponse): void {
  if (request.readableEnded) return plain(response, 413, 'Too large')
  request.once('end', () => plain(response, 413, 'Too large'))
  request.once('error', () => response.destroy())
  request.resume()
}

async function readBody(request: Readable, max: number): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > max) throw new BodyTooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

// Null once it answered the request itself.
async function jsonBody(request: IncomingMessage, response: ServerResponse, max: number): Promise<{ value: unknown } | null> {
  try {
    return { value: parsed(await readBody(request, max)) }
  } catch (error) {
    if (error instanceof BodyTooLarge) refuseBody(request, response)
    else response.destroy()
    return null
  }
}
