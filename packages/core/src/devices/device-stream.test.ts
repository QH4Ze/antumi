import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StreamEvents } from './driver'
import { BEHIND_BYTES, SharedStream, type Viewer } from './device-stream'

function viewer() {
  const got: string[] = []
  const fake = {
    got, closed: false, bufferedAmount: 0,
    send: (data: string | Uint8Array) => { got.push(typeof data === 'string' ? JSON.parse(data).type : `${data[0]}:${Buffer.from(data.subarray(1)).toString()}`) },
    close: () => { fake.closed = true }
  }
  return fake satisfies Viewer
}

function setup(options: { silent?: boolean } = {}) {
  const starts: StreamEvents[] = []
  const calls = { keys: 0, stops: 0, unwatched: 0, ended: [] as (string | null)[] }
  const stream = new SharedStream({
    buttons: ['home'], rotates: true,
    start: async (events) => {
      starts.push(events)
      if (!options.silent) events.screen({ width: 10, height: 20, codec: 'avc1.42c02a' })
      return { input: () => {}, requestKeyFrame: () => { calls.keys += 1 }, stop: async () => { calls.stops += 1 } }
    },
    unwatched: () => { calls.unwatched += 1 },
    ended: (message) => { calls.ended.push(message) }
  })
  const frame = (kind: 'description' | 'key' | 'delta' | 'jpeg', text: string) => starts.at(-1)!.frame(kind, Buffer.from(text))
  return { stream, starts, calls, frame }
}

describe('a screen shared by its viewers', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('gives one who joins late the screen, the description and a key frame first', async () => {
    const { stream, calls, frame } = setup()
    await stream.open()
    frame('description', 'd')
    frame('key', 'k1')
    const late = viewer()
    stream.add(late)
    expect(late.got).toEqual(['screen', '1:d'])
    expect(calls.keys).toBe(1)
    frame('delta', 'x')
    frame('key', 'k2')
    frame('delta', 'y')
    expect(late.got).toEqual(['screen', '1:d', '2:k2', '3:y'])
  })

  it('skips one that falls behind to a later key frame, and no other', async () => {
    const { stream, calls, frame } = setup()
    await stream.open()
    const [fast, slow] = [viewer(), viewer()]
    stream.add(fast)
    stream.add(slow)
    frame('key', '1')
    slow.bufferedAmount = BEHIND_BYTES + 1
    frame('delta', '2')
    slow.bufferedAmount = 0
    frame('delta', '3')
    expect(fast.got.slice(1)).toEqual(['2:1', '3:2', '3:3'])
    expect(slow.got.slice(1)).toEqual(['2:1'])
    // The screen has gone still: it is asked to start over all the same.
    const before = calls.keys
    vi.advanceTimersByTime(2_000)
    expect(calls.keys).toBeGreaterThan(before)
    frame('key', '4')
    expect(slow.got.at(-1)).toBe('2:4')
    const settled = calls.keys
    vi.advanceTimersByTime(10_000)
    expect(calls.keys).toBe(settled)
  })

  it('drops whole pictures for one behind, and brings it the last once it has room', async () => {
    const { stream, frame } = setup()
    await stream.open()
    const slow = viewer()
    stream.add(slow)
    slow.bufferedAmount = BEHIND_BYTES + 1
    frame('jpeg', '1')
    frame('jpeg', '2')
    vi.advanceTimersByTime(1_000)
    expect(slow.got).toEqual(['screen'])
    slow.bufferedAmount = 0
    vi.advanceTimersByTime(1_000)
    expect(slow.got).toEqual(['screen', '4:2'])
    const late = viewer()
    stream.add(late)
    expect(late.got).toEqual(['screen', '4:2'])
  })

  it('is let go a while after the last viewer, unless one comes back', async () => {
    const { stream, calls } = setup()
    await stream.open()
    const leave = stream.add(viewer())
    vi.advanceTimersByTime(60_000)
    leave()
    vi.advanceTimersByTime(4_000)
    const again = stream.add(viewer())
    vi.advanceTimersByTime(60_000)
    expect(calls.unwatched).toBe(0)
    again()
    vi.advanceTimersByTime(5_000)
    expect(calls.unwatched).toBe(1)
  })

  it('is let go when nobody ever comes', async () => {
    const { stream, calls } = setup()
    await stream.open()
    vi.advanceTimersByTime(30_000)
    expect(calls.unwatched).toBe(1)
  })

  it('tells of a turn, an agent and its end', async () => {
    const { stream, starts, calls } = setup()
    await stream.open()
    const watching = viewer()
    stream.add(watching)
    starts[0]!.screen({ width: 10, height: 20, codec: 'avc1.42c02a' })
    starts[0]!.screen({ width: 20, height: 10, codec: 'avc1.42c02a' })
    stream.agent({ x: 0.1, y: 0.2 })
    starts[0]!.ended('gone')
    starts[0]!.ended('gone')
    expect(watching.got).toEqual(['screen', 'screen', 'agent', 'ended'])
    expect(watching.closed).toBe(true)
    expect(calls.ended).toEqual(['gone'])
    const late = viewer()
    stream.add(late)
    expect(late.closed).toBe(true)
  })

  it('keeps its viewers through a restart, and hears nothing more of the source before', async () => {
    const { stream, starts, calls, frame } = setup()
    await stream.open()
    const watching = viewer()
    stream.add(watching)
    frame('key', '1')
    await stream.restart()
    starts[0]!.frame('key', Buffer.from('old'))
    starts[0]!.ended('old')
    frame('delta', 'x')
    frame('key', '2')
    expect(watching.got).toEqual(['screen', '2:1', '2:2'])
    expect(calls).toMatchObject({ stops: 1, ended: [] })
  })

  it('fails to open when no picture comes', async () => {
    const { stream, calls } = setup({ silent: true })
    const opening = expect(stream.open()).rejects.toThrow('画面')
    await vi.advanceTimersByTimeAsync(20_000)
    await opening
    expect(calls.stops).toBe(1)
  })
})
