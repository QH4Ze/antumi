import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InputQueue, keyCode } from './harmony-input'
import { WheelFinger } from './harmony-wheel'

describe('what is waiting to be done on a HarmonyOS emulator', () => {
  it('is done in order, a finger\'s moves and typed letters joined', async () => {
    const queue = new InputQueue()
    const done: unknown[] = []
    let go = () => {}
    const first = queue.push(() => new Promise<void>((resolve) => { go = resolve }))
    const others = [
      ...[1, 2, 3].map((x) => queue.move({ x, y: 0 }, async (at) => { done.push(at.x) })),
      queue.push(async () => { done.push('up') }),
      ...['你', '好', 'a'].map((text) => queue.text(text, async (joined) => { done.push(joined) })),
      queue.push(async () => { throw new Error('no') }),
      queue.move({ x: 9, y: 0 }, async (at) => { done.push(at.x) })
    ]
    const settled = Promise.allSettled(others)
    go()
    await first
    expect((await settled).map(({ status }) => status)).toEqual([...Array.from({ length: 7 }, () => 'fulfilled'), 'rejected', 'fulfilled'])
    expect(done).toEqual([3, 'up', '你好a', 9])
  })

  it('knows the keys of a keyboard', () => {
    expect([keyCode('Enter'), keyCode('Backspace'), keyCode('toString'), keyCode('ShiftLeft')]).toEqual([2054, 2055, null, null])
  })
})

describe('a wheel as a finger', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const screen = { width: 1000, height: 2000 }
  const setup = () => {
    const touches: string[] = []
    return { touches, wheel: new WheelFinger((finger, { x, y }) => touches.push(`${finger} ${x},${y}`)) }
  }

  it('drags the way the page goes, and rests before it lifts', () => {
    const { wheel, touches } = setup()
    wheel.scroll({ x: 0.5, y: 0.5, dx: 0, dy: 1 }, screen)
    wheel.scroll({ x: 0.5, y: 0.5, dx: 0.5, dy: 0 }, screen)
    expect([touches, wheel.active]).toEqual([['down 500,1000', 'move 500,840', 'move 420,840'], true])
    vi.advanceTimersByTime(200)
    expect([touches.slice(3), wheel.active]).toEqual([['move 420,840', 'up 420,840'], false])
  })

  it('never taps for a trackpad\'s crumbs, but saves them up', () => {
    const { wheel, touches } = setup()
    wheel.scroll({ x: 0.5, y: 0.5, dx: 0, dy: 0.1 }, screen)
    expect(touches).toEqual([])
    wheel.scroll({ x: 0.5, y: 0.5, dx: 0, dy: 0.1 }, screen)
    expect(touches).toEqual(['down 500,1000', 'move 500,968'])
    vi.advanceTimersByTime(200)
    touches.length = 0
    wheel.scroll({ x: 0.5, y: 0.5, dx: 0, dy: 0.1 }, screen)
    vi.advanceTimersByTime(200)
    expect(touches).toEqual([])
  })

  it('keeps off the system\'s edges, and starts over once there', () => {
    const { wheel, touches } = setup()
    wheel.scroll({ x: 0, y: 0.1, dx: 0, dy: 3 }, screen)
    expect(touches).toEqual(['down 60,200', 'move 60,120', 'move 60,120', 'up 60,120'])
    wheel.scroll({ x: 0, y: 1, dx: 0, dy: 1 }, screen)
    expect(touches.slice(4)).toEqual(['down 60,1880', 'move 60,1720'])
  })
})
