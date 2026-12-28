import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { manageGatewayChild } from './gateway-child'

class FakeChild extends EventEmitter {
  pid: number | undefined = 1234
  connected = true
  sent: unknown[] = []
  signals: Array<string | number | undefined> = []
  send(message: unknown): boolean {
    this.sent.push(message)
    return true
  }
  kill(signal?: NodeJS.Signals | number): boolean {
    this.signals.push(signal)
    return true
  }
}

describe('manageGatewayChild', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('catches spawn errors without throwing and invokes onExit once when pid is absent', async () => {
    const child = new FakeChild()
    child.pid = undefined
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const onExit = vi.fn()
    manageGatewayChild(child, 'mobile gateway', () => ({ success: false }), () => {}, onExit)
    child.emit('error', new Error('ENOENT'))
    await Promise.resolve()
    expect(errorSpy).toHaveBeenCalledWith('[antumi-core] mobile gateway:', 'ENOENT')
    expect(onExit).toHaveBeenCalledTimes(1)
  })

  it('sends SIGTERM, escalates to SIGKILL after timeout, and resolves once exited', async () => {
    const child = new FakeChild()
    const onExit = vi.fn()
    const link = manageGatewayChild(child, 'channel gateway', () => ({ success: false }), () => {}, onExit, 100)
    const stopping = link.stop()
    expect(child.signals).toEqual(['SIGTERM'])
    await vi.advanceTimersByTimeAsync(100)
    expect(child.signals).toEqual(['SIGTERM', 'SIGKILL'])
    child.emit('exit', 0, 'SIGKILL')
    await stopping
    expect(onExit).toHaveBeenCalledTimes(1)
  })
})
