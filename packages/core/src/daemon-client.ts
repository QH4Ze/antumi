import net from 'node:net'
import {
  DaemonInbound,
  createLineDecoder,
  daemonSchemas,
  readDaemonEndpointFile,
  type DaemonEvent,
  type DaemonMethod,
  type DaemonParams,
  type DaemonResult
} from '@antumi/protocol/node'
import { Rejection } from './rejection'

export type SessionHost = {
  assertConnected?(): void
  request<M extends DaemonMethod>(method: M, params: DaemonParams<M>): Promise<DaemonResult<M>>
  onEvent(listener: (event: DaemonEvent) => void): () => void
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void }

// The agent a spawn names, for the methods that start one (spawn, spawnPipe, spawnPipeClean).
function launchedAgent(params: unknown): string | null {
  if (typeof params !== 'object' || params === null || !('agent' in params) || !('command' in params)) return null
  return typeof params.agent === 'string' ? params.agent : null
}

// zod's refusal of a value outside an enum, at the agent field: what an older daemon answers.
function refusedAgent(message: string): boolean {
  return message.includes('"invalid_value"') && /"path":\s*\[\s*"agent"\s*\]/.test(message)
}

const RECONNECT_DELAY_MS = 1000

// Keeps reconnecting forever: the daemon outlives core, so core may start first.
export class DaemonClient implements SessionHost {
  private socket: net.Socket | null = null
  private activeSocket: net.Socket | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly eventListeners = new Set<(event: DaemonEvent) => void>()
  private readonly connectListeners = new Set<() => void>()
  private stopped = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private everConnected = false
  private warned = false

  constructor(private readonly socketPath: string, private readonly endpointFile?: string) {}

  start(): void {
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.activeSocket?.destroy()
    this.socket?.destroy()
  }

  onEvent(listener: (event: DaemonEvent) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  onConnect(listener: () => void): () => void {
    this.connectListeners.add(listener)
    return () => this.connectListeners.delete(listener)
  }

  async request<M extends DaemonMethod>(method: M, params: DaemonParams<M>): Promise<DaemonResult<M>> {
    try {
      return daemonSchemas[method].result.parse(await this.requestRaw(method, params))
    } catch (error) {
      // A daemon from before an agent was added refuses its kind (a closed enum there), which an
      // app updated in place keeps running until nothing runs on it. The kind only marks a session
      // for CLI upgrades to wait on, so the launch goes again unmarked rather than failing.
      const agent = launchedAgent(params)
      if (!agent || !(error instanceof Rejection) || !refusedAgent(error.message)) throw error
      const { agent: _unmarked, ...rest } = params as Record<string, unknown>
      return daemonSchemas[method].result.parse(await this.requestRaw(method, rest))
    }
  }

  assertConnected(): void {
    if (!this.socket) throw new Rejection('daemon-unavailable', 'PTY daemon is not running (pnpm dev:daemon)')
  }

  // Early daemons implemented methods before advertising them in info.features. Null fails
  // every method's object schema before its handler runs, without starting or changing anything.
  async supports(method: DaemonMethod): Promise<boolean> {
    try {
      await this.requestRaw(method, null)
      return true
    } catch (error) {
      if (!(error instanceof Rejection) || error.reason === 'daemon-unavailable') throw error
      return error.reason !== 'unknown-method'
    }
  }

  private async requestRaw(method: DaemonMethod, params: unknown): Promise<unknown> {
    const socket = this.socket
    if (!socket) {
      throw new Rejection('daemon-unavailable', 'PTY daemon is not running (pnpm dev:daemon)')
    }
    const id = this.nextId++
    return new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      socket.write(`${JSON.stringify({ id, method, params })}\n`)
    })
  }

  private scheduleReconnect(): void {
    if (!this.stopped) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null
        void this.connect()
      }, RECONNECT_DELAY_MS)
      this.reconnectTimer.unref()
    }
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    let target = this.socketPath
    let token: string | null = null
    if (this.endpointFile) {
      const endpoint = await readDaemonEndpointFile(this.endpointFile)
      if (this.stopped) return
      if (!endpoint) {
        if (!this.warned) {
          console.log(`[antumi-core] waiting for daemon endpoint at ${this.endpointFile}`)
          this.warned = true
        }
        this.scheduleReconnect()
        return
      }
      target = endpoint.socket ?? this.socketPath
      token = endpoint.token
    }

    const socket = net.connect(target)
    this.activeSocket = socket
    let ready = token === null
    let authId: number | null = null

    const markConnected = () => {
      if (this.stopped) {
        socket.destroy()
        return
      }
      this.socket = socket
      this.warned = false
      console.log(`[antumi-core] ${this.everConnected ? 're' : ''}connected to daemon`)
      this.everConnected = true
      this.connectListeners.forEach((listener) => listener())
    }

    socket.on('connect', () => {
      // Stopped while this was still connecting, when stop() had no socket to close.
      if (this.stopped) {
        socket.destroy()
        return
      }
      if (token !== null) {
        authId = this.nextId++
        socket.write(`${JSON.stringify({ id: authId, method: 'auth', params: { token } })}\n`)
      } else {
        markConnected()
      }
    })
    socket.on('data', createLineDecoder((line) => {
      if (!ready && authId !== null) {
        let parsed
        try {
          parsed = DaemonInbound.safeParse(JSON.parse(line))
        } catch {
          socket.destroy()
          return
        }
        if (!parsed.success || 'event' in parsed.data || parsed.data.id !== authId || 'error' in parsed.data) {
          socket.destroy()
          return
        }
        ready = true
        markConnected()
        return
      }
      this.receive(line)
    }))
    socket.on('error', () => {
      if (!this.warned) {
        console.log(`[antumi-core] waiting for daemon at ${target}`)
        this.warned = true
      }
    })
    socket.on('close', () => {
      if (this.activeSocket === socket) this.activeSocket = null
      if (this.socket === socket) {
        this.socket = null
      }
      this.pending.forEach((p) => p.reject(new Rejection('daemon-unavailable', 'daemon disconnected')))
      this.pending.clear()
      this.scheduleReconnect()
    })
  }

  private receive(line: string): void {
    let parsed
    try {
      parsed = DaemonInbound.safeParse(JSON.parse(line))
    } catch {
      return
    }
    if (!parsed.success) {
      return
    }
    const message = parsed.data
    if ('event' in message) {
      this.eventListeners.forEach((listener) => listener(message))
      return
    }
    const pending = this.pending.get(message.id)
    this.pending.delete(message.id)
    if ('error' in message) {
      pending?.reject(new Rejection(message.error))
    } else {
      pending?.resolve(message.result)
    }
  }
}
