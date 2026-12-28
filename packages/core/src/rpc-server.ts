import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, WebSocket } from 'ws'
import type { ZodError } from 'zod'
import {
  agentDescriptor,
  type AgentKind,
  type Task,
  LEGACY_USAGE_WINDOW_KINDS,
  MOBILE_NOTIFICATIONS,
  RPC_ERROR,
  RPC_MAX_FRAME_BYTES,
  mobileMayCall,
  type MobileAccess,
  webMayCall,
  webMayHear,
  RpcRequest,
  isRpcMethod,
  rpcSchemas,
  type RpcMethod,
  type RpcNotificationName,
  type RpcNotificationParams,
  type RpcParsedParams,
  type RpcResult
} from '@antumi/protocol'
import { MAX_FRAME_BYTES } from '@antumi/protocol/mobile'
import { Rejection } from './rejection'

export type Connection = {
  readonly attached: Set<string>
  // Conversations whose chat items this client wants as they change.
  readonly watching: Set<string>
  // Conversations whose browser tabs this client follows, and may view and drive.
  readonly browsing: Set<string>
  // Conversations whose wire log this client follows (debug.wireEntries).
  readonly wiring: Set<string>
  watchingWechat?: boolean
  // The usage window kinds this client reads, as it last named them (usage.list).
  readonly usageKinds: Set<string>
  notify<N extends RpcNotificationName>(name: N, params: RpcNotificationParams<N>): void
  // For state that belongs to this client alone, like a sign-in waiting on its answers.
  onClose(listener: () => void): () => void
  // A paired phone's connection, declared in system.hello by the gateway: from then on core holds
  // it to MOBILE_METHODS for this access, and sends it only MOBILE_NOTIFICATIONS.
  // `revoked` is set the moment its device is removed: the gateway closes the link only once the
  // phone has its last answer, and until then core takes nothing more from it.
  mobile?: { deviceId: string; access: MobileAccess; revoked?: boolean }
  // A signed-in browser's connection, declared in system.hello by the web gateway: from then on core
  // holds it to webMayCall and webMayHear. `revoked` once it is signed out: nothing more is taken from it.
  web?: { deviceId: string; revoked?: boolean }
  // Antumi's MCP server for a locked-down conversation: it may call that conversation's tools and nothing else.
  channelTools?: { conversationId: string }
  // Ends the connection from core's side, as when its phone is revoked.
  close?(): void
  // What the client said it reads beyond the protocol version (system.hello `reads`).
  reads?: ReadonlySet<string>
}

export function readsAgent(connection: Connection, agent: AgentKind | null | undefined): boolean {
  const required = agent && agentDescriptor(agent).clientRead
  return !required || connection.reads?.has(required) === true
}

export function readsTask(connection: Connection, task: Pick<Task, 'agent' | 'plan'>): boolean {
  return readsAgent(connection, task.agent) && readsAgent(connection, task.plan?.agent)
}

// Holds a connection, for good, to the tools of one conversation opened for a chat platform's
// asker: what Antumi's MCP server for it says of itself at its first word.
export function holdToChannelTools(connection: Connection, conversationId: string): void {
  if (connection.mobile || connection.web || connection.channelTools) {
    throw new Rejection('channel-tools-only', 'this connection is already another client\'s')
  }
  connection.channelTools = { conversationId }
}

// Whether a call for a conversation's channel tools comes from the connection held to it. A
// client's own connection is not: the tools are the agent's, never a way for a client to read.
export function ownsChannelTools(connection: Connection, conversationId: string): boolean {
  return connection.channelTools?.conversationId === conversationId
}

// What a connection held to a conversation's channel tools may call, each for that conversation alone.
const CHANNEL_TOOLS_METHODS: ReadonlySet<string> = new Set(['channelTools.call', 'channelTools.list', 'conversations.ownsProcess'])

export type RpcHandlers = {
  [M in RpcMethod]: (
    params: RpcParsedParams<M>,
    connection: Connection
  ) => RpcResult<M> | Promise<RpcResult<M>>
}

export type RpcServer = {
  port: number
  connections: ReadonlySet<Connection>
  broadcast<N extends RpcNotificationName>(name: N, params: RpcNotificationParams<N>): void
  close(): Promise<void>
}

function tokenMatches(url: string | undefined, token: string): boolean {
  let given: string
  try {
    given = new URL(url ?? '/', 'ws://localhost').searchParams.get('token') ?? ''
  } catch {
    return false
  }
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

// Whether a system.hello says who is calling, which a browser's page may not: its gateway already has.
function namesClient(params: unknown): boolean {
  return typeof params === 'object' && params !== null && 'client' in params
}

// The request's own params failed their schema. A ZodError a handler throws is about data core
// holds, not what the client sent, so it is logged as an internal error rather than echoed back.
class InvalidParams {
  constructor(readonly error: ZodError) {}
}

function errorFrame(id: number | null, code: number, message: string, reason?: string, payload?: unknown): string {
  const data = reason ? { reason, ...(payload !== undefined ? { payload } : {}) } : undefined
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message, data } })
}

const DEFAULT_MAX_CONNECTIONS = 256
const DEFAULT_MAX_IN_FLIGHT = 128
const DEFAULT_SEND_HIGH_WATER = 16 * 1024 * 1024

export function startRpcServer(options: {
  port: number
  token: string
  handlers: RpcHandlers
  // Tests lower it to exercise an oversized frame; the real server keeps the protocol ceiling.
  maxPayload?: number
  maxConnections?: number
  maxInFlightPerConnection?: number
  sendHighWater?: number
}): Promise<RpcServer> {
  const { handlers, token } = options
  const maxConnections = options.maxConnections ?? DEFAULT_MAX_CONNECTIONS
  const maxInFlight = options.maxInFlightPerConnection ?? DEFAULT_MAX_IN_FLIGHT
  const sendHighWater = options.sendHighWater ?? DEFAULT_SEND_HIGH_WATER
  const connections = new Set<Connection>()

  function dispatch<M extends RpcMethod>(method: M, raw: unknown, connection: Connection) {
    const params = rpcSchemas[method].params.safeParse(raw ?? {})
    if (!params.success) throw new InvalidParams(params.error)
    return handlers[method](params.data, connection)
  }

  async function handleFrame(text: string, connection: Connection): Promise<string> {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return errorFrame(null, RPC_ERROR.parseError, 'invalid JSON')
    }
    const request = RpcRequest.safeParse(json)
    if (!request.success) {
      return errorFrame(null, RPC_ERROR.invalidRequest, 'invalid request')
    }
    const { id, method, params } = request.data
    if (!isRpcMethod(method)) {
      return errorFrame(id, RPC_ERROR.methodNotFound, `unknown method ${method}`)
    }
    if (connection.mobile?.revoked) {
      return errorFrame(id, RPC_ERROR.rejected, 'This phone is no longer paired', 'mobile-revoked')
    }
    // Before any handler: a phone's request that its device may not make never reaches one.
    if (connection.mobile && (!mobileMayCall(method, connection.mobile.access) || (method === 'system.hello' && namesClient(params)))) {
      return errorFrame(id, RPC_ERROR.rejected, `${method} is not available on this phone`, 'mobile-not-allowed')
    }
    if (connection.web?.revoked) {
      return errorFrame(id, RPC_ERROR.rejected, 'This browser is no longer signed in', 'web-revoked')
    }
    if (connection.web && (!webMayCall(method) || (method === 'system.hello' && namesClient(params)))) {
      return errorFrame(id, RPC_ERROR.rejected, `${method} is not available in a browser`, 'web-not-allowed')
    }
    if (connection.channelTools && !CHANNEL_TOOLS_METHODS.has(method)) {
      return errorFrame(id, RPC_ERROR.rejected, `${method} is not available to a channel's tools`, 'channel-tools-only')
    }
    try {
      const result = await dispatch(method, params, connection)
      const frame = JSON.stringify({ jsonrpc: '2.0', id, result })
      if (connection.mobile && Buffer.byteLength(frame) > MAX_FRAME_BYTES) {
        return errorFrame(id, RPC_ERROR.rejected, 'Response is too large to view on this phone', 'mobile-response-too-large')
      }
      return frame
    } catch (error) {
      if (error instanceof InvalidParams) {
        return errorFrame(id, RPC_ERROR.invalidParams, error.error.message, 'invalid-params')
      }
      if (error instanceof Rejection) {
        return errorFrame(id, RPC_ERROR.rejected, error.message, error.reason, error.payload)
      }
      console.error(`[antumi-core] ${method} failed`, error)
      return errorFrame(id, RPC_ERROR.internal, 'internal error')
    }
  }

  // Loopback only, and every client must present the token from core.json:
  // any web page can open ws://127.0.0.1, so the port alone is not a boundary.
  // The ceiling only bounds a runaway local client; a config transfer file
  // travels as one frame and carries the user's whole home settings.
  const wss = new WebSocketServer({
    host: '127.0.0.1',
    port: options.port,
    maxPayload: options.maxPayload ?? RPC_MAX_FRAME_BYTES,
    verifyClient: ({ req }: { req: IncomingMessage }) => connections.size < maxConnections && tokenMatches(req.url, token)
  })

  wss.on('connection', (socket) => {
    let inFlight = 0
    const send = (frame: string, dropOnBackpressure = false) => {
      if (socket.readyState !== WebSocket.OPEN) return
      if (socket.bufferedAmount > sendHighWater) {
        if (!dropOnBackpressure) socket.close(1013, 'slow consumer')
        return
      }
      socket.send(frame)
    }
    const closeListeners = new Set<() => void>()
    const connection: Connection = {
      attached: new Set(),
      watching: new Set(),
      wiring: new Set(),
      browsing: new Set(),
      usageKinds: new Set(LEGACY_USAGE_WINDOW_KINDS),
      notify: (name, params) => {
        if (connection.mobile && (connection.mobile.revoked || !MOBILE_NOTIFICATIONS.has(name))) return
        if (connection.web && (connection.web.revoked || !webMayHear(name))) return
        if (connection.channelTools) return
        const frame = JSON.stringify({ jsonrpc: '2.0', method: name, params })
        if (connection.mobile && Buffer.byteLength(frame) > MAX_FRAME_BYTES) return
        send(frame, true)
      },
      onClose: (listener) => {
        closeListeners.add(listener)
        return () => closeListeners.delete(listener)
      },
      close: () => socket.close()
    }
    connections.add(connection)
    socket.on('message', (data) => {
      const text = data.toString()
      if (inFlight >= maxInFlight) {
        let id: number | null = null
        try {
          const parsed = JSON.parse(text) as { id?: unknown }
          if (typeof parsed?.id === 'number') id = parsed.id
        } catch { /* fall through with null id */ }
        send(errorFrame(id, RPC_ERROR.rejected, 'too many concurrent requests', 'too-many-requests'))
        return
      }
      inFlight += 1
      void handleFrame(text, connection)
        .then((frame) => send(frame))
        .finally(() => { inFlight -= 1 })
    })
    // A frame over the ceiling makes ws emit here; without a listener the unhandled error
    // would take core down with it. The close that follows cleans the connection up.
    socket.on('error', (error) => {
      console.error('[antumi-core] socket error', error)
    })
    socket.on('close', () => {
      connections.delete(connection)
      // One failing listener must not crash core or skip cleanup for the rest.
      for (const listener of closeListeners) {
        try {
          listener()
        } catch (error) {
          console.error('[antumi-core] close listener failed', error)
        }
      }
      closeListeners.clear()
    })
  })

  return new Promise((resolve, reject) => {
    wss.once('error', reject)
    wss.once('listening', () => {
      const address: AddressInfo | string | null = wss.address()
      resolve({
        port: address !== null && typeof address === 'object' ? address.port : options.port,
        connections,
        broadcast: (name, params) => connections.forEach((c) => c.notify(name, params)),
        close: () =>
          new Promise((done) => {
            wss.clients.forEach((client) => client.terminate())
            wss.close(() => done())
          })
      })
    })
  })
}