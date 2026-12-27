import type { DeviceAction, DeviceButton, DeviceInput } from '@antumi/protocol'
import { inspectImage } from '../image-file'
import { Rejection } from '../rejection'
import { describeScreen, middleOf, within, type SnapshotRefs } from './device-snapshot'
import type { DeviceDoor } from './device-socket'
import { SharedStream, type SharedStreamOptions } from './device-stream'
import type { DeviceElements, DeviceTarget } from './driver'

// One running emulator in use: its screen for those who watch, and what an agent does with it.

const USER_DRIVING_MS = 3_000
// Between tapping a field and typing into it, for the keyboard to come up.
const FOCUS_MS = 400

export type Acted = { text: string; image?: { data: string; mimeType: string } }
export type SessionAction = Exclude<DeviceAction, { type: 'open' | 'close' }>

export type SessionOptions = {
  target: DeviceTarget
  buttons: readonly DeviceButton[]
  rotates: boolean
  // The address panels connect to.
  address(door: DeviceDoor): Promise<{ url: string; withdraw(): void }>
  // Viewers came or went.
  changed(): void
  // Nobody uses it any more, or its screen ended; the session has closed.
  over(): void
  now?: () => number
  focusMs?: number
  stream?: Pick<SharedStreamOptions, 'arriveMs' | 'lingerMs' | 'startMs'>
}

const BUTTON_NAMES: Record<DeviceButton, string> = { home: '主屏幕', back: '返回', recents: '最近任务', power: '电源', 'volume-up': '音量加', 'volume-down': '音量减' }
const DIRECTIONS = { up: '上', down: '下', left: '左', right: '右' } as const

export class DeviceSession {
  private stream: { shared: SharedStream; opened: Promise<string>; withdraw(): void } | null = null
  private agent = false
  private closing: Promise<void> | null = null
  private lastInput = -Infinity
  private refs: SnapshotRefs = new Map()
  private nextRef = 1
  // Of the last screenshot or snapshot: what an agent's x and y are measured on.
  private seen: { width: number; height: number } | null = null
  private acting: Promise<unknown> = Promise.resolve()
  private readonly now: () => number

  constructor(private readonly options: SessionOptions) {
    this.now = options.now ?? Date.now
  }

  get watched(): boolean {
    return this.stream !== null
  }

  // The address its screen is at; the same for everyone while it lasts.
  open(): Promise<string> {
    if (this.closing) return Promise.reject(new Error('closed'))
    if (this.stream) return this.stream.opened
    const { target, buttons, rotates } = this.options
    const shared = new SharedStream({
      buttons, rotates, ...this.options.stream,
      start: (events) => target.stream(events),
      unwatched: () => this.unwatched(),
      ended: () => void this.close()
    })
    const stream = { shared, opened: this.opening(shared), withdraw: () => {} }
    this.stream = stream
    this.options.changed()
    return stream.opened
  }

  private async opening(shared: SharedStream): Promise<string> {
    try {
      await shared.open()
      const { url, withdraw } = await this.options.address({
        enter: (viewer) => (this.stream?.shared === shared ? shared.add(viewer) : null),
        input: (input) => this.input(input)
      })
      if (this.stream?.shared !== shared) {
        withdraw()
        throw new Error('closed')
      }
      this.stream.withdraw = withdraw
      return url
    } catch (error) {
      if (this.stream?.shared === shared) this.unwatched()
      throw error
    }
  }

  async restartStream(): Promise<void> {
    if (!this.stream) return
    await this.stream.shared.restart().catch(() => this.close())
  }

  act(action: SessionAction): Promise<Acted> {
    this.agent = true
    // One at a time, in the order asked.
    const acted = this.acting.then(() => this.perform(action))
    this.acting = acted.catch(() => {})
    return acted
  }

  // The agent is done with it. It goes unless someone watches.
  async release(): Promise<void> {
    this.agent = false
    this.refs = new Map()
    this.seen = null
    if (!this.stream) await this.close()
  }

  // The emulator keeps running.
  close(message: string | null = null): Promise<void> {
    this.closing ??= (async () => {
      const { stream } = this
      this.stream = null
      stream?.withdraw()
      this.options.over()
      await stream?.shared.stop(message)
      await this.options.target.close()
    })()
    return this.closing
  }

  private unwatched(): void {
    const { stream } = this
    this.stream = null
    stream?.withdraw()
    if (!this.agent) {
      void this.close().catch(() => {})
      void stream?.shared.stop().catch(() => {})
      return
    }
    void stream?.shared.stop().catch(() => {})
    this.options.changed()
  }

  private input(input: DeviceInput): void {
    this.lastInput = this.now()
    this.stream?.shared.input(input)
  }

  private async perform(action: SessionAction): Promise<Acted> {
    const { target } = this.options
    if (this.closing) throw new Rejection('device-failed', '模拟器已经断开，重新打开后再试')
    if (action.type === 'snapshot') return { text: await this.snapshot() }
    if (action.type === 'screenshot') return this.screenshot()
    if (action.type === 'logs') return { text: await target.act(action) }
    // What changes the screen waits for the user's hands to be off it.
    if (this.now() - this.lastInput < USER_DRIVING_MS) throw new Rejection('device-user-driving', '用户正在操作这台模拟器，等一会儿再试，或者问用户是否可以继续')
    switch (action.type) {
      case 'tap': {
        const place = await this.placeOf(action)
        if (!place) throw new Rejection('device-failed', '要给 ref，或者截图里的 x 和 y')
        this.mark(place)
        await target.tap(place.x, place.y, action.long ?? false)
        return this.after(`已${action.long ? '长按' : '点击'}${place.what}`)
      }
      case 'type': {
        const place = await this.placeOf(action)
        this.mark(place)
        if (place) {
          await target.tap(place.x, place.y, false)
          await new Promise((resolve) => setTimeout(resolve, this.options.focusMs ?? FOCUS_MS))
        }
        await target.text(action.text)
        if (action.submit) await target.key('Enter')
        return this.after(`已输入文字${action.submit ? '并按了回车' : ''}`)
      }
      case 'swipe': {
        const { from, to } = this.path(action)
        this.mark(from)
        await target.swipe(from, to)
        return this.after(`已向${DIRECTIONS[action.direction]}滑动`)
      }
      case 'press':
        this.mark(null)
        await target.button(action.button)
        return this.after(`已按「${BUTTON_NAMES[action.button]}」`)
      case 'launch':
      case 'openUrl':
        this.mark(null)
        return this.after(await target.act(action))
      case 'install':
      case 'terminate':
        this.mark(null)
        return { text: await target.act(action) }
    }
  }

  private mark(place: { x: number; y: number } | null): void {
    this.stream?.shared.agent(place)
  }

  private async read(): Promise<DeviceElements> {
    const screen = await this.options.target.elements()
    this.seen = { width: screen.width, height: screen.height }
    return screen
  }

  private async snapshot(): Promise<string> {
    // Whatever comes of it, the refs before are of an earlier screen.
    this.refs = new Map()
    const { text, refs, next } = describeScreen(await this.read(), this.nextRef)
    this.refs = refs
    this.nextRef = next
    return text
  }

  // Done, and what the screen shows now, which the agent would ask for next.
  private async after(done: string): Promise<Acted> {
    try {
      return { text: `${done}。\n${await this.snapshot()}` }
    } catch (error) {
      return { text: `${done}。操作已生效，但${error instanceof Error ? error.message : String(error)}` }
    }
  }

  private async screenshot(): Promise<Acted> {
    const { data, mimeType } = await this.options.target.screenshot()
    const { width, height } = inspectImage(data)
    this.seen = { width, height }
    return { text: `截图 ${width}×${height}，x、y 按这个像素给`, image: { data: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'), mimeType } }
  }

  private element(ref: string) {
    const element = this.refs.get(ref)
    if (!element) throw new Rejection('device-ref-not-found', `找不到 ${ref}：ref 只在最近一次快照里有效，先重新读取快照`)
    return element
  }

  private async placeOf({ ref, x, y }: { ref?: string; x?: number; y?: number }): Promise<{ x: number; y: number; what: string } | null> {
    if (ref !== undefined) {
      const element = this.element(ref)
      return { ...middleOf(element, this.seen ?? { width: 1, height: 1 }), what: element.label ? `「${element.label}」` : ` ${ref}` }
    }
    if (x === undefined || y === undefined) return null
    if (!this.seen) await this.screenshot()
    const { width, height } = this.seen ?? { width: 1, height: 1 }
    if (x > width || y > height) throw new Rejection('device-failed', `(${x}, ${y}) 在屏幕外，屏幕是 ${width}×${height}`)
    return { x: within(x / width), y: within(y / height), what: ` (${x}, ${y})` }
  }

  // Up moves what is below into view, as a finger does. Clear of the edges, whose swipes are the
  // system's own.
  private path({ direction, ref }: { direction: keyof typeof DIRECTIONS; ref?: string }) {
    let area = { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }
    if (ref !== undefined) {
      const { bounds } = this.element(ref)
      const { width, height } = this.seen ?? { width: 1, height: 1 }
      area = { x: bounds.x / width, y: bounds.y / height, width: bounds.width / width, height: bounds.height / height }
    }
    const along = (start: number, size: number, part: number) => Math.min(0.95, Math.max(0.05, start + size * part))
    const at = (h: number, v: number) => ({ x: along(area.x, area.width, h), y: along(area.y, area.height, v) })
    const near = 0.15
    const far = 0.85
    switch (direction) {
      case 'up': return { from: at(0.5, far), to: at(0.5, near) }
      case 'down': return { from: at(0.5, near), to: at(0.5, far) }
      case 'left': return { from: at(far, 0.5), to: at(near, 0.5) }
      case 'right': return { from: at(near, 0.5), to: at(far, 0.5) }
    }
  }
}
