import { randomUUID } from 'node:crypto'
import type { WebScanOpened, WebScanState } from '@antumi/protocol'
import type { CoreToWebGateway, WebGatewayToCore, WebSignInAnswer } from './web-gateway-ipc'

// What the web gateway asks core and waits for, over the IPC channel (web-gateway-ipc.ts).

export const ASK_TIMEOUT_MS = 10_000
// Core holds a scan wait for up to 25 s (web-scan-sign-in.ts); allow headroom before giving up.
export const WAIT_ASK_TIMEOUT_MS = 35_000

export class AskTimedOut extends Error {
  constructor() {
    super('core did not answer in time')
  }
}

export class AskAborted extends Error {
  constructor() {
    super('request aborted')
  }
}

export type CoreAsks = {
  // The new sign-in for a one-time code, or null.
  signIn(code: string, name: string, signal?: AbortSignal): Promise<WebSignInAnswer>
  // A code for a phone to let this browser in by, or null where no phone could.
  openScan(name: string, origin: string, signal?: AbortSignal): Promise<WebScanOpened | null>
  // Answered once a phone has, or after a while with 'waiting'.
  waitScan(token: string, signal?: AbortSignal): Promise<WebScanState>
}

export type CoreAsksOptions = {
  timeoutMs?: number
  waitTimeoutMs?: number
}

export type CoreAsksHandle = CoreAsks & {
  answered(message: CoreToWebGateway): void
  pending(): number
}

export function createCoreAsks(send: (message: WebGatewayToCore) => void, options: CoreAsksOptions = {}): CoreAsksHandle {
  const timeoutMs = options.timeoutMs ?? ASK_TIMEOUT_MS
  const waitTimeoutMs = options.waitTimeoutMs ?? WAIT_ASK_TIMEOUT_MS
  const signIns = new Map<string, (answer: WebSignInAnswer) => void>()
  const opens = new Map<string, (answer: WebScanOpened | null) => void>()
  const waits = new Map<string, (state: WebScanState) => void>()
  const ask = <Answer>(
    waiting: Map<string, (answer: Answer) => void>,
    message: (requestId: string) => WebGatewayToCore,
    limitMs: number,
    signal?: AbortSignal
  ) => new Promise<Answer>((resolve, reject) => {
    if (signal?.aborted) return reject(new AskAborted())
    const requestId = randomUUID()
    const cleanup = () => {
      waiting.delete(requestId)
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const onAbort = () => {
      cleanup()
      reject(new AskAborted())
    }
    const timer = setTimeout(() => {
      cleanup()
      reject(new AskTimedOut())
    }, limitMs)
    timer.unref()
    signal?.addEventListener('abort', onAbort, { once: true })
    waiting.set(requestId, (answer) => {
      cleanup()
      resolve(answer)
    })
    try {
      send(message(requestId))
    } catch (error) {
      cleanup()
      reject(error)
    }
  })
  return {
    signIn: (code, name, signal) => ask(signIns, (requestId) => ({ type: 'signIn', requestId, code, name }), timeoutMs, signal),
    openScan: (name, origin, signal) => ask(opens, (requestId) => ({ type: 'scanOpen', requestId, name, origin }), timeoutMs, signal),
    waitScan: (token, signal) => ask(waits, (requestId) => ({ type: 'scanWait', requestId, token }), waitTimeoutMs, signal),
    answered: (message) => {
      if (message.type === 'signedIn') signIns.get(message.requestId)?.(message.answer)
      else if (message.type === 'scanOpened') opens.get(message.requestId)?.(message.answer)
      else if (message.type === 'scanState') waits.get(message.requestId)?.(message.state)
    },
    pending: () => signIns.size + opens.size + waits.size
  }
}
