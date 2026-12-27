import { describe, expect, it } from 'vitest'
import { buttonMessage, ClipboardReader, keyMessage, pasteMessage, scrollMessage, touchMessage, typeMessage, VideoReader } from './scrcpy-protocol'

const bytes = (...parts: (number | number[])[]) => Buffer.from(parts.flat())
const h264 = [0x68, 0x32, 0x36, 0x34]
const size = [0x80, 0, 0, 0, 0, 0, 3, 0x60, 0, 0, 7, 0x80]
const packet = (data: number[]) => [0x20, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, data.length, ...data]

describe('scrcpy\'s video socket', () => {
  it('reads sizes and packets however they are cut', () => {
    const stream = bytes(h264, size, packet([1, 2, 3]), packet([4]), size)
    const expected = [{ type: 'size', width: 864, height: 1920 }, { type: 'packet', data: bytes(1, 2, 3) }, { type: 'packet', data: bytes(4) }, { type: 'size', width: 864, height: 1920 }]
    expect(new VideoReader().push(stream)).toEqual(expected)
    const reader = new VideoReader()
    expect([...stream].flatMap((byte) => reader.push(Buffer.from([byte])))).toEqual(expected)
  })

  it('refuses another codec, and a packet no picture could be', () => {
    expect(() => new VideoReader().push(bytes(0x68, 0x32, 0x36, 0x35))).toThrow('H.264')
    expect(() => new VideoReader().push(bytes(h264, [0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0, 0, 0]))).toThrow('video packet')
  })
})

describe('scrcpy\'s control socket', () => {
  const size = { width: 864, height: 1920 }

  it('reads what was copied, past acknowledgements', () => {
    const text = Buffer.from('复制')
    const stream = bytes([1, 0, 0, 0, 0, 0, 0, 0, 5], [0, 0, 0, 0, text.length], [...text])
    const reader = new ClipboardReader()
    expect([...stream].flatMap((byte) => reader.push(Buffer.from([byte])))).toEqual(['复制'])
    expect(() => reader.push(bytes(9))).toThrow('unknown')
  })

  // The layouts of the server's ControlMessageReader, at the pinned version.
  it('writes touches as the server reads them', () => {
    const down = touchMessage('down', { x: 0.5, y: 1 }, size)
    expect([...down]).toEqual([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0xb0, 0, 0, 7, 0x7f, 3, 0x60, 7, 0x80, 0xff, 0xff, 0, 0, 0, 0, 0, 0, 0, 0])
    expect([...touchMessage('up', { x: 0, y: 0 }, size)].slice(22, 24)).toEqual([0, 0])
    expect(touchMessage('cancel', { x: 0, y: 0 }, size)[1]).toBe(3)
  })

  it('turns the wheel Android\'s way, and keeps small movements', () => {
    const amounts = (dx: number, dy: number) => {
      const message = scrollMessage({ x: 0, y: 0 }, dx, dy, size)
      expect(message.length).toBe(21)
      return [message.readInt16BE(13), message.readInt16BE(15)]
    }
    expect(amounts(1, 1)).toEqual([2048, -2048])
    expect(amounts(0, 0.05)[1]).toBe(-102)
    expect(amounts(20, 20)).toEqual([0x7fff, -0x8000])
  })

  it('writes keys, buttons and text', () => {
    expect([...keyMessage('Enter') ?? []]).toEqual([0, 0, 0, 0, 0, 66, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 66, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(keyMessage('F13')).toBeNull()
    expect(keyMessage('constructor')).toBeNull()
    expect([...buttonMessage('back')]).toEqual([4, 0, 4, 1])
    expect(buttonMessage('home').length).toBe(28)
    expect([...typeMessage('a')]).toEqual([1, 0, 0, 0, 1, 97])
    expect([...pasteMessage('中')]).toEqual([9, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 3, 0xe4, 0xb8, 0xad])
  })
})
