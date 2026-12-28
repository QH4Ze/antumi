import { randomInt } from 'node:crypto'
import type { WebScanRequest, WebScanState } from '@antumi/protocol'
import { Rejection } from './rejection'

// Browsers waiting for a phone to let them in (docs/WEB.md, 扫码登录). Anyone who reaches the page
// can open one, so they are few, short-lived and in memory alone.

const SCAN_MS = 3 * 60_000
// Shorter than what proxies in front of the gateway give an answer.
const WAIT_MS = 25_000
const MAX_OPEN = 16
// What gives way first when too many are open. Only a paired phone moves one to 'scanned', so
// strangers opening pages cannot end what a phone is about to answer.
const GIVES_WAY = ['refused', 'opened', 'waiting', 'scanned'] as const

type Waiting = {
  request: WebScanRequest
  tokenHash: string
  stage: typeof GIVES_WAY[number]
  wake: ((state: WebScanState) => void) | null
}

export class WebScanSignIns {
  // By the code on the page, oldest first.
  private readonly open = new Map<string, Waiting>()

  constructor(private readonly now: () => number) {}

  add(name: string, origin: string, tokenHash: string): string {
    this.dropExpired()
    if (this.open.size >= MAX_OPEN) {
      const entries = [...this.open]
      const first = GIVES_WAY.flatMap((stage) => entries.filter(([, page]) => page.stage === stage))[0]
      if (first) this.end(first[0], 'expired')
    }
    let code: string
    do code = String(randomInt(100_000_000)).padStart(8, '0')
    while (this.open.has(code))
    this.open.set(code, { request: { name, origin, expiresAt: this.now() + SCAN_MS }, tokenHash, stage: 'opened', wake: null })
    return code
  }

  look(code: string): WebScanRequest {
    const waiting = this.unanswered(code)
    waiting.stage = 'scanned'
    return waiting.request
  }

  // Taken off at once, so two phones cannot both let it in.
  allow(code: string): { name: string; tokenHash: string; signedIn(done: boolean): void } {
    const { request, tokenHash, wake } = this.unanswered(code)
    this.open.delete(code)
    return { name: request.name, tokenHash, signedIn: (done) => wake?.(done ? 'allowed' : 'expired') }
  }

  // Kept while there is room, for a page between two waits to hear of it.
  refuse(code: string): void {
    const waiting = this.unanswered(code)
    waiting.stage = 'refused'
    waiting.wake?.('refused')
  }

  // One wait per page: an earlier one is let go.
  wait(tokenHash: string): Promise<WebScanState> {
    const waiting = [...this.open.values()].find((each) => each.tokenHash === tokenHash)
    const left = waiting ? waiting.request.expiresAt - this.now() : 0
    if (!waiting || left <= 0) return Promise.resolve('expired')
    if (waiting.stage === 'refused') return Promise.resolve('refused')
    if (waiting.stage === 'opened') waiting.stage = 'waiting'
    waiting.wake?.('waiting')
    return new Promise((resolve) => {
      const wake = (state: WebScanState) => {
        clearTimeout(timer)
        if (waiting.wake === wake) waiting.wake = null
        resolve(state)
      }
      const timer = setTimeout(() => wake(left <= WAIT_MS ? 'expired' : 'waiting'), Math.min(left, WAIT_MS))
      timer.unref()
      waiting.wake = wake
    })
  }

  clear(): void {
    for (const code of [...this.open.keys()]) this.end(code, 'expired')
  }

  private end(code: string, state: WebScanState): void {
    const waiting = this.open.get(code)
    this.open.delete(code)
    waiting?.wake?.(state)
  }

  private dropExpired(): void {
    for (const [code, { request }] of this.open) if (request.expiresAt <= this.now()) this.end(code, 'expired')
  }

  private unanswered(code: string): Waiting {
    const waiting = this.open.get(code)
    if (!waiting || waiting.stage === 'refused' || waiting.request.expiresAt <= this.now()) throw new Rejection('web-scan-unknown', 'no browser is waiting with this code')
    return waiting
  }
}
