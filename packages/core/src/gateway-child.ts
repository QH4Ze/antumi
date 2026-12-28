import type { Serializable } from 'node:child_process'

const DEFAULT_STOP_TIMEOUT_MS = 3_000

export type GatewayChildProcess = {
  readonly pid?: number | undefined
  readonly connected: boolean
  send(message: Serializable): boolean
  kill(signal?: NodeJS.Signals | number): boolean
  on(event: 'message', listener: (message: Serializable) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  once(event: 'exit', listener: () => void): unknown
}

export type ManagedGatewayChild<Out extends Serializable> = {
  send(message: Out): void
  stop(): Promise<void>
}

// A child core forked: a gateway, or the device process. One that cannot start, or a message that
// cannot reach it, is an 'error' event, which would end core if nobody listened.
export function manageGatewayChild<In, Out extends Serializable>(
  child: GatewayChildProcess,
  label: string,
  parse: (raw: unknown) => { success: true; data: In } | { success: false },
  onMessage: (message: In) => void,
  onExit: () => void,
  stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS
): ManagedGatewayChild<Out> {
  child.on('message', (raw) => {
    const parsed = parse(raw)
    if (parsed.success) onMessage(parsed.data)
  })
  // A program that could not start at all has an error and no exit.
  const gone = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.on('error', (error: Error) => {
      console.error(`[antumi-core] ${label}:`, error.message)
      if (child.pid === undefined) resolve()
    })
  })
  void gone.then(onExit)
  return {
    send: (message) => {
      if (child.connected) child.send(message)
    },
    // Its port is free once this ends.
    stop: async () => {
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), stopTimeoutMs)
      await gone
      clearTimeout(force)
    }
  }
}
