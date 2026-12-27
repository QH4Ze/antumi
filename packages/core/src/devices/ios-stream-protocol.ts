import type { DeviceButton } from '@antumi/protocol'

// What serve-sim's sockets speak. Its video: a length, a tag, and the bytes. Its control socket: a
// tag and JSON, points being 0 to 1 across the phone held upright, however its picture is turned.

export const VIDEO = { 1: 'description', 2: 'key', 3: 'delta' } as const
export const FROM_SERVE_SIM = { config: 0x82, admitted: 0x83, settled: 0x91, pasted: 0x92 } as const
const TO_SERVE_SIM = { touch: 3, button: 4, key: 6, orientation: 7, scroll: 11, settle: 17, paste: 18 } as const

export type Point = { x: number; y: number }
// How far the picture is turned clockwise to stand upright.
export type Turn = 0 | 90 | 180 | 270
export type Held = 'portrait' | 'portrait_upside_down' | 'landscape_left' | 'landscape_right'

const MAX_FRAME_BYTES = 32 * 1024 * 1024

function frameSize(data: Buffer, at: number): number {
  const size = data.readUInt32BE(at)
  if (size < 1 || size > MAX_FRAME_BYTES) throw new Error('unreadable video')
  return size
}

export class VideoReader {
  private chunks: Uint8Array[] = []
  private length = 0

  push(chunk: Uint8Array): { kind: 'description' | 'key' | 'delta'; data: Uint8Array }[] {
    this.chunks.push(chunk)
    this.length += chunk.length
    // Joined only once a whole frame is there: a key frame comes in dozens of pieces.
    if (this.length < this.needed()) return []
    const data = Buffer.concat(this.chunks)
    const frames: ReturnType<VideoReader['push']> = []
    let at = 0
    while (data.length - at >= 4) {
      const size = frameSize(data, at)
      if (data.length - at - 4 < size) break
      const tag = data[at + 4]
      // Others, as the JPEG it starts with, are passed over.
      if (tag === 1 || tag === 2 || tag === 3) frames.push({ kind: VIDEO[tag], data: data.subarray(at + 5, at + 4 + size) })
      at += 4 + size
    }
    this.chunks = [data.subarray(at)]
    this.length = data.length - at
    return frames
  }

  private needed(): number {
    let head = this.chunks[0] ?? Buffer.alloc(0)
    if (head.length < 4 && this.length >= 4) {
      head = Buffer.concat(this.chunks)
      this.chunks = [head]
    }
    return head.length < 4 ? 4 : 4 + frameSize(Buffer.from(head.buffer, head.byteOffset, 4), 0)
  }
}

export type ScreenConfig = { width: number; height: number; turn: Turn; held: Held; input: boolean }

const isHeld = (value: unknown): value is Held => value === 'portrait' || value === 'portrait_upside_down' || value === 'landscape_left' || value === 'landscape_right'
const TURNS: Record<Held, Turn> = { portrait: 0, landscape_left: 90, portrait_upside_down: 180, landscape_right: 270 }

export function jsonOf(message: Uint8Array): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(message.subarray(1)).toString('utf8'))
    return typeof value === 'object' && value !== null ? { ...value } : {}
  } catch {
    return {}
  }
}

export function parseConfig(message: Uint8Array): ScreenConfig | null {
  const { width, height, orientation, screenOrientation, inputUnavailable } = jsonOf(message)
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0) || !(height > 0)) return null
  const held = isHeld(orientation) ? orientation : 'portrait'
  // How the screen is drawn, which an app that keeps upright does not change with the phone.
  const drawn = isHeld(screenOrientation) ? screenOrientation : held
  return { width, height, turn: TURNS[drawn], held, input: inputUnavailable !== true }
}

export function shownSize({ width, height, turn }: Pick<ScreenConfig, 'width' | 'height' | 'turn'>): { width: number; height: number } {
  return turn === 90 || turn === 270 ? { width: height, height: width } : { width, height }
}

// From the picture as it is shown to the phone held upright.
export function uprightPoint({ x, y }: Point, turn: Turn): Point {
  switch (turn) {
    case 0: return { x, y }
    case 90: return { x: y, y: 1 - x }
    case 180: return { x: 1 - x, y: 1 - y }
    case 270: return { x: 1 - y, y: x }
  }
}

function message(tag: number, value: unknown): Buffer {
  return Buffer.concat([Buffer.from([tag]), Buffer.from(JSON.stringify(value))])
}

export type TouchPhase = 'down' | 'move' | 'up' | 'cancel'
const TOUCHES = { down: 'begin', move: 'move', up: 'end', cancel: 'end' } as const

export function touchMessage(phase: TouchPhase, point: Point, turn: Turn): Buffer {
  return message(TO_SERVE_SIM.touch, { type: TOUCHES[phase], ...uprightPoint(point, turn) })
}

// A wheel's notch moves the page by this much of the phone's length.
const NOTCH = 0.12

export function scrollMessage(point: Point, dx: number, dy: number, { width, height, turn }: ScreenConfig): Buffer {
  const { x, y } = uprightPoint(point, turn)
  const [across, down] = turn === 90 ? [dy, -dx] : turn === 180 ? [-dx, -dy] : turn === 270 ? [-dy, dx] : [dx, dy]
  return message(TO_SERVE_SIM.scroll, { dx: across * NOTCH * height / width, dy: down * NOTCH, x, y })
}

// Its volume and power keys do nothing on a simulator without Apple's own window.
export const IOS_BUTTONS: readonly DeviceButton[] = ['home', 'recents']

export const homeMessage = () => message(TO_SERVE_SIM.button, { button: 'home' })

// The edge the picture's bottom is at, on the phone held upright, by serve-sim's numbers.
const BOTTOM_EDGE = { 0: 3, 90: 4, 180: 2, 270: 1 } as const

// A finger from the bottom edge, which the system takes for itself.
export function edgeMessage(phase: TouchPhase, y: number, turn: Turn): Buffer {
  return message(TO_SERVE_SIM.touch, { type: TOUCHES[phase], ...uprightPoint({ x: 0.5, y }, turn), edge: BOTTOM_EDGE[turn] })
}

// USB's numbers for keys.
const SHIFT = 0xe1
const KEYS: Record<string, number> = {
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Delete: 0x4c, Home: 0x4a, End: 0x4d, PageUp: 0x4b, PageDown: 0x4e,
  ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52
}
const PLAIN = '1234567890\n\x1b\b\t -=[]\\\0;\'`,./'
const SHIFTED = '!@#$%^&*()\0\0\0\0\0_+{}|\0:"~<>?'
const FIRST_AFTER_LETTERS = 0x1e

function press(usage: number, shift = false): Buffer[] {
  const key = (type: 'down' | 'up', which: number) => message(TO_SERVE_SIM.key, { type, usage: which })
  const pressed = [key('down', usage), key('up', usage)]
  return shift ? [key('down', SHIFT), ...pressed, key('up', SHIFT)] : pressed
}

export function keyMessages(code: string): Buffer[] | null {
  const usage = KEYS[code]
  return usage === undefined ? null : press(usage)
}

// One character as the keys of a US keyboard; null for what that keyboard lacks.
export function typeMessages(character: string): Buffer[] | null {
  if (/^[a-z]$/i.test(character)) return press(character.toLowerCase().charCodeAt(0) - 97 + 4, character !== character.toLowerCase())
  if (character.length !== 1 || character === '\0') return null
  const plain = PLAIN.indexOf(character)
  if (plain >= 0) return press(FIRST_AFTER_LETTERS + plain)
  const shifted = SHIFTED.indexOf(character)
  return shifted >= 0 ? press(FIRST_AFTER_LETTERS + shifted, true) : null
}

export const orientationMessage = (orientation: Held) => message(TO_SERVE_SIM.orientation, { orientation })
// Answered once all input before it has been given to the phone.
export const settleMessage = (requestId: number) => message(TO_SERVE_SIM.settle, { requestId })
export const pasteMessage = (requestId: number, text: string) => message(TO_SERVE_SIM.paste, { requestId, text })
