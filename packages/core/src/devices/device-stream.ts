import { DEVICE_FRAME, type DeviceButton, type DeviceInput, type DeviceStreamEvent } from '@antumi/protocol'
import type { DeviceScreenStream, StreamEvents } from './driver'

// One emulator's screen, shared by everyone who watches it (the wire is in protocol's device.ts).
// A viewer that falls behind is not queued for: it misses pictures until the next key frame, and a
// key frame is asked for once it has room again.

export type Viewer = {
  send(data: string | Uint8Array): void
  // Bytes given to it that it has not taken yet.
  readonly bufferedAmount: number
  close(): void
}

export type SharedStreamOptions = {
  buttons: readonly DeviceButton[]
  rotates: boolean
  start(events: StreamEvents): Promise<DeviceScreenStream>
  // Nobody has watched for a while: whoever holds this stops it.
  unwatched(): void
  // The screen ended by itself; the viewers have been told.
  ended(message: string | null): void
  // The first watcher has this long to come, and after the last one left it lasts this long.
  arriveMs?: number
  lingerMs?: number
  startMs?: number
}

// About a second of picture. A viewer on this computer has next to nothing waiting.
export const BEHIND_BYTES = 1024 * 1024
const CATCH_UP_MS = 200
// A key frame asked for and not come by now is asked for again, each time later: asking starts the
// encoder over, which on a busy computer may take longer than this.
const KEY_FRAME_MS = 2_000

type Watching = { viewer: Viewer; waiting: boolean }

const wire = (event: DeviceStreamEvent) => JSON.stringify(event)

function framed(kind: keyof typeof DEVICE_FRAME, data: Uint8Array): Uint8Array {
  const frame = Buffer.allocUnsafe(1 + data.length)
  frame[0] = DEVICE_FRAME[kind]
  frame.set(data, 1)
  return frame
}

export class SharedStream {
  private readonly watching = new Set<Watching>()
  private source: DeviceScreenStream | null = null
  private screen: string | null = null
  private description: Uint8Array | null = null
  // The last whole picture, where every frame is one.
  private picture: Uint8Array | null = null
  private askedForKey: { at: number; times: number } | null = null
  private catchUp: NodeJS.Timeout | null = null
  private empty: NodeJS.Timeout | null = null
  // Each start of the source; what an earlier one still says is not heard.
  private run = 0
  private shown: (() => void) | null = null
  private failed: ((error: Error) => void) | null = null
  private stopped = false

  constructor(private readonly options: SharedStreamOptions) {}

  get viewers(): number {
    return this.watching.size
  }

  // Ends once there is a picture to watch.
  async open(): Promise<void> {
    await this.start()
    this.waitForViewers(this.options.arriveMs ?? 30_000)
  }

  // As when a setting the source starts with has changed: its viewers stay.
  async restart(): Promise<void> {
    const before = this.source
    this.source = null
    this.run += 1
    this.description = null
    this.picture = null
    this.watching.forEach((watcher) => { watcher.waiting = true })
    await before?.stop()
    if (!this.stopped) await this.start()
  }

  add(viewer: Viewer): () => void {
    if (this.stopped) {
      viewer.close()
      return () => {}
    }
    if (this.empty) clearTimeout(this.empty)
    this.empty = null
    const watcher: Watching = { viewer, waiting: true }
    this.watching.add(watcher)
    if (this.screen) viewer.send(this.screen)
    if (this.description) viewer.send(this.description)
    if (this.picture) {
      viewer.send(this.picture)
      watcher.waiting = false
    } else this.wantKeyFrame()
    return () => {
      if (!this.watching.delete(watcher) || this.stopped) return
      if (!this.watching.size) this.waitForViewers(this.options.lingerMs ?? 5_000)
    }
  }

  input(input: DeviceInput): void {
    this.source?.input(input)
  }

  // An agent acted here, for the viewers to mark.
  agent(point: { x: number; y: number } | null): void {
    this.tell({ type: 'agent', x: point?.x ?? null, y: point?.y ?? null })
  }

  async stop(message: string | null = null): Promise<void> {
    if (this.stopped) return
    const { source } = this
    this.finish(message)
    await source?.stop()
  }

  private async start(): Promise<void> {
    const run = ++this.run
    const mine = <Args extends unknown[]>(hear: (...args: Args) => void) => (...args: Args) => {
      if (this.run === run && !this.stopped) hear(...args)
    }
    let timer: NodeJS.Timeout | undefined
    const shown = new Promise<void>((resolve, reject) => {
      this.shown = resolve
      this.failed = reject
      timer = setTimeout(() => reject(new Error('等不到模拟器的画面')), this.options.startMs ?? 20_000)
    })
    // Awaited below, unless starting itself fails.
    shown.catch(() => {})
    try {
      const source = await this.options.start({
        screen: mine((screen) => this.onScreen(screen)),
        frame: mine((kind, data) => this.onFrame(kind, data)),
        clipboard: mine((text) => this.tell({ type: 'clipboard', text: text.slice(0, 200_000) })),
        ended: mine((message) => this.onEnded(message))
      })
      if (this.run !== run) {
        await source.stop()
        throw new Error('started again')
      }
      if (this.stopped) {
        await source.stop()
        // Says why.
        await shown
      }
      this.source = source
      if (this.watching.size) this.wantKeyFrame()
      await shown
    } catch (error) {
      if (this.run === run) await this.stop(error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private onScreen(screen: Parameters<StreamEvents['screen']>[0]): void {
    const { buttons, rotates } = this.options
    const text = wire({ type: 'screen', ...screen, buttons: [...buttons], rotates })
    if (text !== this.screen) {
      this.screen = text
      // It belonged to the picture before.
      this.description = null
      this.picture = null
      this.watching.forEach(({ viewer }) => viewer.send(text))
    }
    this.shown?.()
  }

  private onFrame(kind: keyof typeof DEVICE_FRAME, data: Uint8Array): void {
    const frame = framed(kind, data)
    if (kind === 'description') {
      this.description = frame
      this.watching.forEach(({ viewer }) => viewer.send(frame))
      return
    }
    if (kind === 'jpeg') this.picture = frame
    if (kind === 'key') this.askedForKey = null
    for (const watcher of this.watching) {
      if (watcher.viewer.bufferedAmount > BEHIND_BYTES) watcher.waiting = true
      else if (kind !== 'delta') watcher.waiting = false
      if (!watcher.waiting) watcher.viewer.send(frame)
    }
    this.watchBehind()
  }

  // A still screen sends nothing by itself, so whoever missed its last picture is seen to here.
  private watchBehind(): void {
    if (this.catchUp || ![...this.watching].some(({ waiting }) => waiting)) return
    this.catchUp = setTimeout(() => {
      this.catchUp = null
      if (this.stopped) return
      for (const watcher of this.watching) {
        if (!watcher.waiting || watcher.viewer.bufferedAmount > BEHIND_BYTES / 4) continue
        if (this.picture) {
          watcher.viewer.send(this.picture)
          watcher.waiting = false
        } else this.wantKeyFrame()
      }
      this.watchBehind()
    }, CATCH_UP_MS)
  }

  private wantKeyFrame(): void {
    this.watchBehind()
    const { at, times } = this.askedForKey ?? { at: 0, times: 0 }
    if (!this.source || Date.now() - at < KEY_FRAME_MS * 2 ** (times - 1)) return
    this.askedForKey = { at: Date.now(), times: Math.min(times + 1, 5) }
    this.source.requestKeyFrame()
  }

  private onEnded(message: string | null): void {
    this.failed?.(new Error(message ?? '模拟器的画面中断了'))
    this.finish(message)
    this.options.ended(message)
  }

  private finish(message: string | null): void {
    this.tell({ type: 'ended', message: message?.slice(0, 1_000) ?? null })
    this.stopped = true
    this.failed?.(new Error(message ?? 'stopped'))
    this.source = null
    for (const timer of [this.catchUp, this.empty]) if (timer) clearTimeout(timer)
    this.watching.forEach(({ viewer }) => viewer.close())
    this.watching.clear()
  }

  private tell(event: DeviceStreamEvent): void {
    const text = wire(event)
    this.watching.forEach(({ viewer }) => viewer.send(text))
  }

  private waitForViewers(ms: number): void {
    if (this.empty) clearTimeout(this.empty)
    this.empty = this.watching.size || this.stopped ? null : setTimeout(() => this.options.unwatched(), ms)
  }
}
