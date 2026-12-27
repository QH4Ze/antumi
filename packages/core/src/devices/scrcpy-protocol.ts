import type { DeviceButton } from '@antumi/protocol'

// What scrcpy's server (github.com/Genymobile/scrcpy, Apache-2.0) says on its video and control
// sockets, and what it is told. It holds for this one version: the protocol is its authors' own and
// changes between releases.

export const SCRCPY_VERSION = '5.1'

const H264 = 0x68323634
const PACKET_HEADER = 12
const MAX_PACKET = 32 * 1024 * 1024

export type VideoEvent =
  // The picture's size, first and after every turn.
  | { type: 'size'; width: number; height: number }
  | { type: 'packet'; data: Uint8Array }

// Takes a socket's bytes as they come and gives the whole pieces `cut` finds at their start.
class Pieces {
  private chunks: Buffer[] = []
  private length = 0

  add(chunk: Buffer): void {
    this.chunks.push(chunk)
    this.length += chunk.length
  }

  peek(size: number): Buffer | null {
    if (this.length < size) return null
    if ((this.chunks[0]?.length ?? 0) < size) this.chunks = [Buffer.concat(this.chunks)]
    return this.chunks[0]?.subarray(0, size) ?? null
  }

  take(size: number): Buffer | null {
    const piece = this.peek(size)
    const first = this.chunks[0]
    if (!piece || !first) return null
    if (first.length === size) this.chunks.shift()
    else this.chunks[0] = first.subarray(size)
    this.length -= size
    return piece
  }
}

// The video socket, after its first byte (scrcpy-connection.ts): the codec, then packets.
export class VideoReader {
  private readonly pieces = new Pieces()
  private codec: number | null = null

  push(chunk: Buffer): VideoEvent[] {
    this.pieces.add(chunk)
    const events: VideoEvent[] = []
    if (this.codec === null) {
      const codec = this.pieces.take(4)
      if (!codec) return events
      this.codec = codec.readUInt32BE()
      if (this.codec !== H264) throw new Error('这个模拟器编码不了 H.264 画面')
    }
    for (;;) {
      const header = this.pieces.peek(PACKET_HEADER)
      if (!header) return events
      if ((header[0] ?? 0) & 0x80) {
        events.push({ type: 'size', width: header.readUInt32BE(4), height: header.readUInt32BE(8) })
        this.pieces.take(PACKET_HEADER)
        continue
      }
      const size = header.readUInt32BE(8)
      if (size > MAX_PACKET) throw new Error(`a video packet of ${size} bytes`)
      const packet = this.pieces.take(PACKET_HEADER + size)
      if (!packet) return events
      events.push({ type: 'packet', data: packet.subarray(PACKET_HEADER) })
    }
  }
}

// What comes back on the control socket; of it only what was copied on the device matters.
export class ClipboardReader {
  private readonly pieces = new Pieces()

  push(chunk: Buffer): string[] {
    this.pieces.add(chunk)
    const copied: string[] = []
    for (;;) {
      const type = this.pieces.peek(1)?.[0]
      if (type === undefined) return copied
      if (type === 1) {
        // Our own clipboard text, acknowledged.
        if (!this.pieces.take(9)) return copied
        continue
      }
      if (type !== 0 && type !== 2) throw new Error(`unknown message ${type} from the device`)
      const header = this.pieces.peek(5)
      if (!header) return copied
      const size = type === 0 ? header.readUInt32BE(1) : header.readUInt16BE(3)
      if (size > MAX_PACKET) throw new Error(`a message of ${size} bytes from the device`)
      const message = this.pieces.take(5 + size)
      if (!message) return copied
      if (type === 0) copied.push(message.toString('utf8', 5))
    }
  }
}

// ---- control messages

export type Size = { width: number; height: number }
export type Point = { x: number; y: number }

const TOUCH = { down: 0, up: 1, move: 2, cancel: 3 } as const
export type TouchPhase = keyof typeof TOUCH

// Android's own key codes.
const KEYS: Record<string, number> = {
  Enter: 66, NumpadEnter: 66, Backspace: 67, Delete: 112, Tab: 61, Escape: 111, Space: 62,
  ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Home: 122, End: 123, PageUp: 92, PageDown: 93
}
const BUTTONS: Record<Exclude<DeviceButton, 'back'>, number> = { home: 3, recents: 187, power: 26, 'volume-up': 24, 'volume-down': 25 }

// Points are 0 to 1; the server maps them from a picture of `size` to its display, and drops one
// from a picture it no longer shows.
function position(point: Point, { width, height }: Size): Buffer {
  const place = Buffer.alloc(12)
  place.writeInt32BE(Math.min(width - 1, Math.round(point.x * width)), 0)
  place.writeInt32BE(Math.min(height - 1, Math.round(point.y * height)), 4)
  place.writeUInt16BE(width, 8)
  place.writeUInt16BE(height, 10)
  return place
}

export function touchMessage(phase: TouchPhase, point: Point, size: Size): Buffer {
  const pressure = Buffer.alloc(10)
  if (phase === 'down' || phase === 'move') pressure.writeUInt16BE(0xffff)
  return Buffer.concat([Buffer.from([2, TOUCH[phase]]), Buffer.alloc(8), position(point, size), pressure])
}

// Notches as a page's wheel counts them, down and right positive; Android counts up.
export function scrollMessage(point: Point, dx: number, dy: number, size: Size): Buffer {
  const amounts = Buffer.alloc(8)
  const fixed = (notches: number) => Math.max(-0x8000, Math.min(0x7fff, Math.round((notches / 16) * 0x8000)))
  amounts.writeInt16BE(fixed(dx), 0)
  amounts.writeInt16BE(fixed(-dy), 2)
  return Buffer.concat([Buffer.from([3]), position(point, size), amounts])
}

function keycodeMessages(keycode: number): Buffer {
  return Buffer.concat([0, 1].map((action) => {
    const message = Buffer.alloc(14)
    message[1] = action
    message.writeUInt32BE(keycode, 2)
    return message
  }))
}

// Null for a key Android has no use for.
export function keyMessage(code: string): Buffer | null {
  const keycode = Object.hasOwn(KEYS, code) ? KEYS[code] : undefined
  return keycode === undefined ? null : keycodeMessages(keycode)
}

// Back also turns a dark screen on.
export function buttonMessage(button: DeviceButton): Buffer {
  return button === 'back' ? Buffer.from([4, 0, 4, 1]) : keycodeMessages(BUTTONS[button])
}

export const rotateMessage = () => Buffer.from([11])
// The picture starts over, with a key frame.
export const resetVideoMessage = () => Buffer.from([17])

function withText(head: Buffer, text: string): Buffer {
  const bytes = Buffer.from(text)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(bytes.length)
  return Buffer.concat([head, length, bytes])
}

export function pasteMessage(text: string): Buffer {
  // The sequence stays 0: no acknowledgement asked.
  return withText(Buffer.from([9, 0, 0, 0, 0, 0, 0, 0, 0, 1]), text)
}

// Pressed as keys, which a device's keyboard has for ASCII only. A server takes 300 bytes at a time.
export const isTypable = (text: string) => /^[\x20-\x7e\n]*$/.test(text)

export const typeMessage = (text: string) => withText(Buffer.from([1]), text)
