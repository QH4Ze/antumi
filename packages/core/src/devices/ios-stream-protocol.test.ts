import { describe, expect, it } from 'vitest'
import { edgeMessage, jsonOf, keyMessages, parseConfig, scrollMessage, shownSize, touchMessage, typeMessages, uprightPoint, VideoReader } from './ios-stream-protocol'

const frame = (tag: number, ...data: number[]) => [0, 0, 0, data.length + 1, tag, ...data]
// As serve-sim 0.16 sends it, of an iPhone 17 turned to the left.
const told = (more = {}) => Buffer.concat([Buffer.from([0x82]), Buffer.from(JSON.stringify({ width: 1206, height: 2622, orientation: 'landscape_left', screenOrientation: 'landscape_left', deviceOrientation: null, inputUnavailable: false, screenId: 1, ...more }))])

describe('serve-sim\'s video', () => {
  it('comes in pieces of any size, its JPEG passed over', () => {
    const bytes = Buffer.from([...frame(4, 9, 9, 9), ...frame(1, 1, 0x64, 0, 0x33), ...frame(2, 5, 6), ...frame(3, 7)])
    const wanted = [['description', 1, 0x64, 0, 0x33], ['key', 5, 6], ['delta', 7]]
    for (const size of [1, 3, 7, bytes.length]) {
      const reader = new VideoReader()
      const read = []
      for (let at = 0; at < bytes.length; at += size) read.push(...reader.push(bytes.subarray(at, at + size)))
      expect(read.map(({ kind, data }) => [kind, ...data])).toEqual(wanted)
    }
  })

  it('is given up when it makes no sense', () => {
    expect(() => new VideoReader().push(Buffer.from([0, 0, 0, 0, 1]))).toThrow()
    expect(() => {
      const reader = new VideoReader()
      reader.push(Buffer.from([0xff, 0xff, 0xff, 0xff, 1]))
      reader.push(Buffer.alloc(8))
    }).toThrow()
  })
})

describe('the way a simulator is turned', () => {
  it('is how its screen is drawn, not how the phone is held', () => {
    expect(parseConfig(told())).toEqual({ width: 1206, height: 2622, turn: 90, held: 'landscape_left', input: true })
    expect(parseConfig(told({ screenOrientation: 'portrait' }))).toMatchObject({ turn: 0, held: 'landscape_left' })
    // An older Xcode does not say.
    expect(parseConfig(told({ screenOrientation: null }))).toMatchObject({ turn: 90 })
    expect(parseConfig(told({ width: 0 }))).toBeNull()
  })

  it('takes a point on the picture shown to the phone held upright', () => {
    expect(shownSize({ width: 1206, height: 2622, turn: 90 })).toEqual({ width: 2622, height: 1206 })
    // The top left of the picture is the bottom left of a phone lying on its left side.
    expect(uprightPoint({ x: 0, y: 0 }, 90)).toEqual({ x: 0, y: 1 })
    expect(uprightPoint({ x: 0, y: 0 }, 180)).toEqual({ x: 1, y: 1 })
    expect(uprightPoint({ x: 0, y: 0 }, 270)).toEqual({ x: 1, y: 0 })
    const message = touchMessage('down', { x: 0.25, y: 0.5 }, 90)
    expect([message[0], jsonOf(message)]).toEqual([3, { type: 'begin', x: 0.5, y: 0.75 }])
  })

  it('turns the wheel with it', () => {
    const upright = jsonOf(scrollMessage({ x: 0.5, y: 0.5 }, 0, 1, { width: 100, height: 200, turn: 0, held: 'portrait', input: true }))
    expect(upright.dx).toBe(0)
    expect(upright.dy).not.toBe(0)
    const lying = jsonOf(scrollMessage({ x: 0.5, y: 0.5 }, 0, 1, { width: 100, height: 200, turn: 90, held: 'landscape_left', input: true }))
    expect(lying.dx).toBe(Number(upright.dy) * 2)
    expect(Math.abs(Number(lying.dy))).toBe(0)
  })
})

describe('keys', () => {
  const usages = (messages: Buffer[] | null) => messages?.map((message) => [jsonOf(message).type, jsonOf(message).usage])

  it('are those of a US keyboard', () => {
    expect(usages(typeMessages('a'))).toEqual([['down', 4], ['up', 4]])
    expect(usages(typeMessages('Z'))).toEqual([['down', 0xe1], ['down', 29], ['up', 29], ['up', 0xe1]])
    for (const [character, usage] of [['1', 0x1e], ['0', 0x27], ['\n', 0x28], [' ', 0x2c], ['-', 0x2d], ['\\', 0x31], [';', 0x33], ['/', 0x38]] as const) expect(usages(typeMessages(character))?.[0]).toEqual(['down', usage])
    for (const [character, usage] of [['!', 0x1e], [')', 0x27], ['_', 0x2d], ['|', 0x31], [':', 0x33], ['?', 0x38]] as const) expect(usages(typeMessages(character))?.[1]).toEqual(['down', usage])
    expect(typeMessages('中')).toBeNull()
    expect(typeMessages('\0')).toBeNull()
    expect(usages(keyMessages('Enter'))).toEqual([['down', 0x28], ['up', 0x28]])
    expect(keyMessages('F13')).toBeNull()
  })

  it('swipes from the edge the picture\'s bottom is at', () => {
    expect(jsonOf(edgeMessage('down', 1, 0))).toEqual({ type: 'begin', x: 0.5, y: 1, edge: 3 })
    expect(jsonOf(edgeMessage('down', 1, 90))).toEqual({ type: 'begin', x: 1, y: 0.5, edge: 4 })
  })
})
