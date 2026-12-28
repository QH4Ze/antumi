import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASK_TIMEOUT_MS, AskAborted, AskTimedOut, createCoreAsks, WAIT_ASK_TIMEOUT_MS } from './web-gateway-asks'
import type { WebGatewayToCore } from './web-gateway-ipc'

describe('createCoreAsks', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('clears pending state and timers when answered', async () => {
    const sent: WebGatewayToCore[] = []
    const asks = createCoreAsks((message) => sent.push(message))
    const promise = asks.signIn('code', 'Chrome')
    expect(asks.pending()).toBe(1)
    expect(sent).toHaveLength(1)
    const first = sent[0]!
    if (first.type !== 'signIn') throw new Error('unexpected message')
    asks.answered({ type: 'signedIn', requestId: first.requestId, answer: { token: 't', deviceId: 'd' } })
    expect(await promise).toEqual({ token: 't', deviceId: 'd' })
    expect(asks.pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('times out unanswered asks using separate limits for regular asks and scan waits', async () => {
    const sent: WebGatewayToCore[] = []
    const asks = createCoreAsks((message) => sent.push(message))
    const signIn = asks.signIn('code', 'Chrome')
    const openScan = asks.openScan('Chrome', 'http://localhost:7840')
    const waitScan = asks.waitScan('token')
    expect(asks.pending()).toBe(3)

    const signInError = signIn.catch((error: unknown) => error)
    const openError = openScan.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(ASK_TIMEOUT_MS)
    expect(await signInError).toBeInstanceOf(AskTimedOut)
    expect(await openError).toBeInstanceOf(AskTimedOut)
    expect(asks.pending()).toBe(1)

    const waitError = waitScan.catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(WAIT_ASK_TIMEOUT_MS - ASK_TIMEOUT_MS)
    expect(await waitError).toBeInstanceOf(AskTimedOut)
    expect(asks.pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    // Late answers after timeout are ignored.
    for (const message of sent) {
      if (message.type === 'signIn') asks.answered({ type: 'signedIn', requestId: message.requestId, answer: null })
      else if (message.type === 'scanOpen') asks.answered({ type: 'scanOpened', requestId: message.requestId, answer: null })
      else if (message.type === 'scanWait') asks.answered({ type: 'scanState', requestId: message.requestId, state: 'expired' })
    }
    expect(asks.pending()).toBe(0)
  })

  it('cleans up on abort before or during an ask, and when send throws', async () => {
    const sent: WebGatewayToCore[] = []
    const asks = createCoreAsks((message) => sent.push(message))

    const already = new AbortController()
    already.abort()
    await expect(asks.waitScan('t0', already.signal)).rejects.toBeInstanceOf(AskAborted)
    expect(sent).toHaveLength(0)
    expect(asks.pending()).toBe(0)

    const controller = new AbortController()
    const waiting = asks.waitScan('t1', controller.signal)
    expect(asks.pending()).toBe(1)
    controller.abort()
    await expect(waiting).rejects.toBeInstanceOf(AskAborted)
    expect(asks.pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    const broken = createCoreAsks(() => { throw new Error('ipc closed') })
    await expect(broken.openScan('Chrome', 'http://localhost:7840')).rejects.toThrow('ipc closed')
    expect(broken.pending()).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
