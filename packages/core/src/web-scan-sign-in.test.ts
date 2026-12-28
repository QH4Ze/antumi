import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebScanSignIns } from './web-scan-sign-in'

describe('WebScanSignIns', () => {
  let scans: WebScanSignIns
  beforeEach(() => {
    vi.useFakeTimers()
    scans = new WebScanSignIns(Date.now)
  })
  afterEach(() => { vi.useRealTimers() })
  const open = (token: string) => scans.add('Chrome', 'http://localhost:7840', token)
  const add = (token = 't1') => {
    const code = open(token)
    if (!code) throw new Error('expected a scan code')
    return code
  }

  it('is answered once', async () => {
    const code = add()
    expect(code).toMatch(/^\d{8}$/)
    const waiting = scans.wait('t1')
    const allowed = scans.allow(code)
    expect(allowed).toMatchObject({ name: 'Chrome', tokenHash: 't1' })
    expect(() => scans.allow(code)).toThrow('no browser is waiting')
    expect(() => scans.look(code)).toThrow('no browser is waiting')
    allowed.signedIn(true)
    expect(await waiting).toBe('allowed')
  })

  it('tells the page of a sign-in that could not be saved', async () => {
    const code = add()
    const waiting = scans.wait('t1')
    scans.allow(code).signedIn(false)
    expect(await waiting).toBe('expired')
  })

  it('tells a refusal to a page between two waits', async () => {
    const code = add()
    scans.refuse(code)
    expect(await scans.wait('t1')).toBe('refused')
    expect(() => scans.allow(code)).toThrow('no browser is waiting')
  })

  it('has the page ask again before a proxy gives up, until the code expires', async () => {
    const code = add()
    for (let round = 0; round < 7; round++) {
      const waiting = scans.wait('t1')
      await vi.advanceTimersByTimeAsync(25_000)
      expect(await waiting).toBe('waiting')
    }
    const last = scans.wait('t1')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await last).toBe('expired')
    expect(() => scans.look(code)).toThrow('no browser is waiting')
  })

  it('holds one wait per page', async () => {
    const code = add()
    const first = scans.wait('t1')
    const second = scans.wait('t1')
    expect(await first).toBe('waiting')
    scans.refuse(code)
    expect(await second).toBe('refused')
  })

  it('keeps a page between waits through a sequence of opens', async () => {
    const first = add()
    const waiting = scans.wait('t1')
    await vi.advanceTimersByTimeAsync(25_000)
    expect(await waiting).toBe('waiting')
    for (let i = 0; i < 16; i++) {
      add('other-' + i)
      await vi.advanceTimersByTimeAsync(8_000)
    }
    expect(scans.allow(first).tokenHash).toBe('t1')
  })

  it('keeps a scanned code even when every other page waits', async () => {
    const first = add('first')
    scans.look(first)
    const waiting = scans.wait('first')
    const others = []
    for (let i = 0; i < 16; i++) {
      const token = 'other-' + i
      add(token)
      others.push(scans.wait(token))
    }
    expect(await others[0]).toBe('expired')
    scans.allow(first).signedIn(true)
    expect(await waiting).toBe('allowed')
    scans.clear()
    await Promise.all(others)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('reuses a refusal first and stops issuing codes when all are on phones', () => {
    const codes = Array.from({ length: 15 }, (_, i) => add(String(i)))
    scans.refuse(add('refused'))
    codes.push(add('replacement'))
    for (const code of codes) scans.look(code)
    expect(open('extra')).toBeNull()
    vi.advanceTimersByTime(180_000)
    expect(open('fresh')).not.toBeNull()
  })

  it('lets the oldest idle page go when too many are open', async () => {
    const first = add('t0')
    for (let index = 1; index <= 16; index++) add(`t${index}`)
    expect(await scans.wait('t0')).toBe('expired')
    expect(() => scans.look(first)).toThrow('no browser is waiting')
    expect(vi.getTimerCount()).toBe(0)
  })
})
