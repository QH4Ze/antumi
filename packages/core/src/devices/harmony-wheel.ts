import type { Finger, Pixel } from './harmony-input'

// The panel's wheel as a finger that drags: a mouse wheel of the emulator's own moves by fixed,
// slow steps, up and down only.

// Of the longer side, per notch.
const NOTCH = 0.08
// Less than this is saved up. A finger put down for it would tap instead.
const START = 0.012
// The edges are the system's: back, home, the notifications.
const MARGIN = 0.06
// Resting before it lifts, the finger throws nothing.
const IDLE_MS = 120

const within = (value: number, size: number) => Math.round(Math.min(size * (1 - MARGIN), Math.max(size * MARGIN, value)))

export class WheelFinger {
  private at: Pixel | null = null
  private saved: Pixel = { x: 0, y: 0 }
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly touch: (finger: Finger, at: Pixel) => void, private readonly idleMs = IDLE_MS) {}

  get active(): boolean {
    return this.at !== null
  }

  // The point is 0 to 1, the notches as a page counts them: down and right positive.
  scroll(wheel: { x: number; y: number; dx: number; dy: number }, screen: { width: number; height: number }): void {
    const longer = Math.max(screen.width, screen.height)
    const by = { x: this.saved.x - wheel.dx * NOTCH * longer, y: this.saved.y - wheel.dy * NOTCH * longer }
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.lift(), this.idleMs)
    if (!this.at && Math.hypot(by.x, by.y) < START * longer) {
      this.saved = by
      return
    }
    this.saved = { x: 0, y: 0 }
    const from = this.at ?? this.put({ x: within(wheel.x * screen.width, screen.width), y: within(wheel.y * screen.height, screen.height) })
    const to = { x: within(from.x + by.x, screen.width), y: within(from.y + by.y, screen.height) }
    this.at = to
    this.touch('move', to)
    // At the end of the screen it starts over from under the pointer.
    if (to.x !== Math.round(from.x + by.x) || to.y !== Math.round(from.y + by.y)) this.lift()
  }

  lift(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.saved = { x: 0, y: 0 }
    const { at } = this
    this.at = null
    if (!at) return
    this.touch('move', at)
    this.touch('up', at)
  }

  private put(at: Pixel): Pixel {
    this.touch('down', at)
    return at
  }
}
