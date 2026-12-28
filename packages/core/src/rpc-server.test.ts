import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { z } from 'zod'
import { PROTOCOL_VERSION, RPC_ERROR, RPC_MAX_FRAME_BYTES, connectRpc, coreUrl, isRpcMethod, rpcSchemas } from '@antumi/protocol'
import { MAX_FRAME_BYTES } from '@antumi/protocol/mobile'
import { until } from './fake-connection'
import { Rejection } from './rejection'
import { startRpcServer, type Connection, type RpcHandlers, type RpcServer } from './rpc-server'

function stubHandlers(implemented: Partial<RpcHandlers>): RpcHandlers {
  const missing = () => { throw new Rejection('not-in-test') }
  // Tests only: every other method refuses.
  return Object.fromEntries(
    Object.keys(rpcSchemas).filter(isRpcMethod).map((method) => [method, implemented[method] ?? missing])
  ) as RpcHandlers
}

describe('startRpcServer connections', () => {
  let server: RpcServer
  let url: string
  let onHello: ((connection: Connection) => void) | null

  beforeEach(async () => {
    onHello = null
    server = await startRpcServer({
      port: 0,
      token: 'test-token',
      handlers: stubHandlers({
        'system.hello': (_params, connection) => {
          onHello?.(connection)
          return { protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] }
        },
        'conversations.list': () => []
      })
    })
    url = coreUrl({ port: server.port, token: 'test-token' })
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await server.close()
  })

  it('disconnects a client with a long queue only once it has stopped reading', async () => {
    const client = await connectRpc(url)
    const peer = await until(() => [...server.connections][0])
    const received: string[] = []
    client.on('conversations.chatDelta', ({ append }) => received.push(append))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    // Keep the queue depth independent of the platform's TCP buffer size.
    const queued = vi.spyOn(WebSocket.prototype, 'bufferedAmount', 'get').mockReturnValue(2 * RPC_MAX_FRAME_BYTES + 1)
    const now = vi.spyOn(Date, 'now')
    try {
      const delta = { conversationId: 'c', itemId: 'i', append: 'one' }
      peer.notify('conversations.chatDelta', delta)
      await client.call('conversations.list', {})
      expect(received).toEqual(['one'])

      now.mockReturnValue(performance.timeOrigin + performance.now() + 61_000)
      queued.mockReturnValue(2 * RPC_MAX_FRAME_BYTES)
      peer.notify('conversations.chatDelta', delta)
      await client.call('conversations.list', {})
      expect(received).toEqual(['one', 'one'])

      now.mockReturnValue(performance.timeOrigin + performance.now() + 130_000)
      queued.mockReturnValue(2 * RPC_MAX_FRAME_BYTES + 1)
      peer.notify('conversations.chatDelta', delta)
      await client.closed
      expect(received).toEqual(['one', 'one'])
      expect(logged).toHaveBeenCalledOnce()
    } finally {
      now.mockRestore()
      queued.mockRestore()
      logged.mockRestore()
      client.close()
    }

    const next = await connectRpc(url)
    try {
      expect(await next.call('conversations.list', {})).toEqual([])
    } finally {
      next.close()
    }
  })

  it('delivers a burst past the queue limit to a client that is reading', async () => {
    const client = await connectRpc(url)
    const peer = await until(() => [...server.connections][0])
    let received = 0
    client.on('conversations.chatDelta', ({ append }) => { received += append.length })
    const append = 'x'.repeat(RPC_MAX_FRAME_BYTES / 2)
    try {
      for (let sent = 0; sent < 6; sent++) peer.notify('conversations.chatDelta', { conversationId: 'c', itemId: 'i', append })
      await client.call('conversations.list', {})
      expect(received).toBe(6 * append.length)
    } finally {
      client.close()
    }
  })

  it('runs remaining close listeners and stays up when one throws', async () => {
    const ran: string[] = []
    const uncaught: unknown[] = []
    const onUncaught = (error: unknown) => { uncaught.push(error) }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    process.on('uncaughtException', onUncaught)

    try {
      onHello = (connection) => {
        connection.onClose(() => { ran.push('first') })
        connection.onClose(() => { throw new Error('boom') })
        connection.onClose(() => { ran.push('third') })
      }
      const client = await connectRpc(url)
      client.close()
      await client.closed

      await until(() => (ran.includes('third') && server.connections.size === 0 ? true : undefined))
      expect(ran).toEqual(['first', 'third'])
      expect(errorSpy).toHaveBeenCalledTimes(1)
      expect(uncaught).toEqual([])

      onHello = null
      const next = await connectRpc(url)
      try {
        expect(await next.call('conversations.list', {})).toEqual([])
      } finally {
        next.close()
        await next.closed
      }
    } finally {
      process.off('uncaughtException', onUncaught)
    }
  })

  it('skips a close listener after its unsubscribe function runs', async () => {
    const ran: string[] = []
    onHello = (connection) => {
      const release = connection.onClose(() => { ran.push('removed') })
      connection.onClose(() => { ran.push('kept') })
      release()
    }
    const client = await connectRpc(url)
    client.close()
    await client.closed

    await until(() => (ran.includes('kept') && server.connections.size === 0 ? true : undefined))
    expect(ran).toEqual(['kept'])
  })
})

describe('startRpcServer oversized frames', () => {
  let server: RpcServer
  let url: string

  beforeEach(async () => {
    server = await startRpcServer({
      port: 0,
      token: 'test-token',
      maxPayload: 1024,
      handlers: stubHandlers({
        'system.hello': () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] }),
        'conversations.list': () => []
      })
    })
    url = coreUrl({ port: server.port, token: 'test-token' })
  })

  afterEach(async () => {
    await server.close()
  })

  it('keeps serving after a frame larger than the ceiling', async () => {
    const uncaught: unknown[] = []
    const onUncaught = (error: unknown) => { uncaught.push(error) }
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    process.on('uncaughtException', onUncaught)

    try {
      // A client that ignores the ceiling: ws answers the oversized frame with an error event,
      // which without a listener would take core down with the connection.
      const client = new WebSocket(url)
      await new Promise<void>((resolve, reject) => {
        client.on('open', () => resolve())
        client.on('error', reject)
      })
      client.send('x'.repeat(2048))
      await until(() => (server.connections.size === 0 ? true : undefined))
      expect(uncaught).toEqual([])
      expect(errorSpy).toHaveBeenCalled()

      const next = await connectRpc(url)
      try {
        expect(await next.call('conversations.list', {})).toEqual([])
      } finally {
        next.close()
        await next.closed
      }
    } finally {
      process.off('uncaughtException', onUncaught)
      errorSpy.mockRestore()
    }
  })
})
describe('startRpcServer refusals', () => {
  it('sends what a refusal says beyond its reason, for the client to read', async () => {
    const server = await startRpcServer({
      port: 0,
      token: 'test-token',
      handlers: stubHandlers({
        'system.hello': () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] }),
        'plugins.update': () => { throw new Rejection('plugin-access-widened', 'needs more', undefined, { version: '1.1.0' }) }
      })
    })
    const client = await connectRpc(coreUrl({ port: server.port, token: 'test-token' }))
    try {
      await expect(client.call('plugins.update', { id: 'demo.source' })).rejects.toMatchObject({ reason: 'plugin-access-widened', payload: { version: '1.1.0' } })
      await expect(client.call('plugins.list', {})).rejects.toMatchObject({ reason: 'not-in-test', payload: undefined })
    } finally {
      client.close()
      await server.close()
    }
  })
})

describe('startRpcServer schema errors', () => {
  it('reports bad params as such, and a handler\'s own schema error as internal', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const server = await startRpcServer({
      port: 0,
      token: 'test-token',
      handlers: stubHandlers({
        'system.hello': () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] }),
        'plugins.update': () => { z.object({ agent: z.enum(['claude']) }).parse({}); throw new Error('unreachable') }
      })
    })
    const client = await connectRpc(coreUrl({ port: server.port, token: 'test-token' }))
    try {
      await expect(client.call('plugins.update', { id: 'Not An Id' })).rejects.toMatchObject({ code: RPC_ERROR.invalidParams, reason: 'invalid-params' })
      // Data core holds that no longer reads (#634) is not the client's mistake: no schema dump goes back.
      await expect(client.call('plugins.update', { id: 'demo.source' })).rejects.toMatchObject({ code: RPC_ERROR.internal, message: 'internal error' })
      expect(logged).toHaveBeenCalledWith('[antumi-core] plugins.update failed', expect.anything())
    } finally {
      client.close()
      await server.close()
      logged.mockRestore()
    }
  })
})

describe('startRpcServer authentication and role boundaries', () => {
  it('rejects connections with missing, mismatched, or wrong-length tokens', async () => {
    const server = await startRpcServer({
      port: 0,
      token: 'secret-token-123',
      handlers: stubHandlers({
        'system.hello': () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] })
      })
    })
    try {
      for (const badUrl of [
        `ws://127.0.0.1:${server.port}/`,
        `ws://127.0.0.1:${server.port}/?token=`,
        `ws://127.0.0.1:${server.port}/?token=short`,
        `ws://127.0.0.1:${server.port}/?token=secret-token-999`
      ]) {
        await expect(new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(badUrl)
          ws.once('open', () => { ws.close(); resolve() })
          ws.once('error', reject)
        })).rejects.toThrow()
      }
    } finally {
      await server.close()
    }
  })

  it('enforces mobile/web revocation, web client-rebinding refusal, and mobile response size cap', async () => {
    let conn: Connection | null = null
    const server = await startRpcServer({
      port: 0,
      token: 'test-token',
      handlers: stubHandlers({
        'system.hello': (_params, connection) => {
          conn = connection
          return { protocolVersion: PROTOCOL_VERSION, serverVersion: 'test', features: [] }
        },
        'tasks.list': () => Array.from({ length: 1 }, () => ({}) as never),
        'projects.recent': () => ['x'.repeat(MAX_FRAME_BYTES + 1024)]
      })
    })
    const client = await connectRpc(coreUrl({ port: server.port, token: 'test-token' }))
    try {
      expect(conn).not.toBeNull()
      conn!.mobile = { deviceId: 'dev-1', access: 'operate' }
      await expect(client.call('projects.recent', {})).rejects.toMatchObject({ reason: 'mobile-response-too-large' })
      conn!.mobile.revoked = true
      await expect(client.call('tasks.list', {})).rejects.toMatchObject({ reason: 'mobile-revoked' })

      conn!.mobile = undefined
      conn!.web = { deviceId: 'web-1' }
      await expect(client.call('system.hello', { protocolVersion: PROTOCOL_VERSION, client: { kind: 'web', deviceId: 'web-2' } }))
        .rejects.toMatchObject({ reason: 'web-not-allowed' })
      conn!.web.revoked = true
      await expect(client.call('tasks.list', {})).rejects.toMatchObject({ reason: 'web-revoked' })
    } finally {
      client.close()
      await server.close()
    }
  })
})
