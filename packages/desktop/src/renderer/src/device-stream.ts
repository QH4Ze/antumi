import { DEVICE_FRAME, DeviceStreamEvent, type DeviceInput } from '@antumi/protocol'

// The screen of an emulator over the device process' socket, and what a pointer and a keyboard send
// back (docs/DEVICES.md). No React: the socket and the decoders are handed in, so tests can be.

export type FrameKind = keyof typeof DEVICE_FRAME

const FRAME_KINDS: readonly FrameKind[] = ['description', 'key', 'delta', 'jpeg']

export function parseDeviceFrame(data: ArrayBuffer): { kind: FrameKind; bytes: Uint8Array<ArrayBuffer> } | null {
  if (data.byteLength < 2) return null
  const type = new Uint8Array(data, 0, 1)[0]
  const kind = FRAME_KINDS.find((each) => DEVICE_FRAME[each] === type)
  return kind ? { kind, bytes: new Uint8Array(data, 1) } : null
}

// ---- the stream

export type Picture = { close(): void }
export type StreamSocket = { send(data: string): void; close(): void }
export type VideoDecoding = {
  configure(config: VideoDecoderConfig): void
  decode(key: boolean, data: Uint8Array<ArrayBuffer>): void
  close(): void
}
export type StreamSystem<P extends Picture> = {
  openSocket(url: string, on: { message(data: unknown): void; close(): void }): StreamSocket
  createDecoder(on: { picture(picture: P): void; error(error: Error): void }): VideoDecoding
  decodeJpeg(bytes: Uint8Array<ArrayBuffer>): Promise<P>
  // Runs once before the next paint; the answer cancels it.
  schedule(run: () => void): () => void
}

export type DeviceScreen = Extract<DeviceStreamEvent, { type: 'screen' }>

export function connectDeviceStream<P extends Picture>({ url, system, draw, onEvent, onEnd }: {
  url: string
  system: StreamSystem<P>
  // The picture is closed after it returns.
  draw(picture: P): void
  onEvent(event: Exclude<DeviceStreamEvent, { type: 'ended' }>): void
  onEnd(message: string | null): void
}): { send(input: DeviceInput): void; close(): void } {
  let socket: StreamSocket | null = null
  let decoder: VideoDecoding | null = null
  // What a socket or a decoder since replaced still says is not listened to.
  let generation = 0
  let done = false
  let retried = false
  let codec = ''
  let description: Uint8Array<ArrayBuffer> | null = null
  let configured = false
  let latest: P | null = null
  let cancelDraw: (() => void) | null = null
  let jpegBusy = false
  let jpegWaiting: Uint8Array<ArrayBuffer> | null = null

  // Only the newest picture is worth painting: a slow paint drops the ones between.
  function present(picture: P): void {
    latest?.close()
    latest = picture
    cancelDraw ??= system.schedule(() => {
      cancelDraw = null
      const next = latest
      latest = null
      if (!next) return
      try {
        draw(next)
      } finally {
        next.close()
      }
    })
  }

  function teardown(): void {
    generation += 1
    socket?.close()
    socket = null
    try { decoder?.close() } catch { /* already closed by its own error */ }
    decoder = null
    cancelDraw?.()
    cancelDraw = null
    latest?.close()
    latest = null
    configured = false
    description = null
    jpegWaiting = null
    jpegBusy = false
  }

  function finish(message: string | null): void {
    if (done) return
    done = true
    teardown()
    onEnd(message)
  }

  function fail(error: unknown): void {
    if (done) return
    if (retried) {
      finish(error instanceof Error ? error.message : String(error))
      return
    }
    retried = true
    teardown()
    connect()
  }

  function video(key: boolean, bytes: Uint8Array<ArrayBuffer>): void {
    // A delta before the first key frame has nothing to build on.
    if (!configured && !key) return
    const current = generation
    try {
      decoder ??= system.createDecoder({
        picture: (picture) => { if (current === generation) present(picture); else picture.close() },
        error: (error) => { if (current === generation) fail(error) }
      })
      if (!configured) {
        // Without a description WebCodecs takes Annex B.
        decoder.configure({ codec, optimizeForLatency: true, ...(description ? { description } : {}) })
        configured = true
      }
      decoder.decode(key, bytes)
    } catch (error) {
      fail(error)
    }
  }

  async function jpeg(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    jpegWaiting = bytes
    if (jpegBusy) return
    jpegBusy = true
    const current = generation
    // One decode at a time keeps them in order; what arrives meanwhile replaces what waits.
    while (jpegWaiting && current === generation) {
      const next: Uint8Array<ArrayBuffer> = jpegWaiting
      jpegWaiting = null
      try {
        const picture = await system.decodeJpeg(next)
        if (current === generation) present(picture)
        else picture.close()
      } catch {
        // A broken picture is skipped: the next one is whole again.
      }
    }
    if (current === generation) jpegBusy = false
  }

  function text(data: string): void {
    let parsed: ReturnType<typeof DeviceStreamEvent.safeParse>
    try {
      parsed = DeviceStreamEvent.safeParse(JSON.parse(data))
    } catch {
      return
    }
    // A newer device process may say more than is known here.
    if (!parsed.success) return
    const event = parsed.data
    if (event.type === 'ended') {
      finish(event.message)
      return
    }
    if (event.type === 'screen' && event.codec !== codec) {
      codec = event.codec
      configured = false
    }
    onEvent(event)
  }

  function binary(data: ArrayBuffer): void {
    const frame = parseDeviceFrame(data)
    if (!frame) return
    if (frame.kind === 'jpeg') void jpeg(frame.bytes)
    else if (frame.kind === 'description') {
      description = frame.bytes.slice()
      configured = false
    } else video(frame.kind === 'key', frame.bytes)
  }

  function connect(): void {
    const current = generation
    try {
      socket = system.openSocket(url, {
        message: (data) => {
          if (current !== generation) return
          if (typeof data === 'string') text(data)
          else if (data instanceof ArrayBuffer) binary(data)
        },
        close: () => { if (current === generation) finish(null) }
      })
    } catch (error) {
      finish(error instanceof Error ? error.message : String(error))
    }
  }

  connect()
  return {
    send: (input) => { if (!done) socket?.send(JSON.stringify(input)) },
    close: () => {
      if (done) return
      done = true
      teardown()
    }
  }
}

export type BrowserPicture = VideoFrame | ImageBitmap

export function browserStreamSystem(): StreamSystem<BrowserPicture> {
  return {
    openSocket: (url, on) => {
      const socket = new WebSocket(url)
      socket.binaryType = 'arraybuffer'
      socket.onmessage = (event) => on.message(event.data)
      socket.onclose = () => on.close()
      return {
        send: (data) => { if (socket.readyState === WebSocket.OPEN) socket.send(data) },
        close: () => socket.close()
      }
    },
    createDecoder: (on) => {
      const decoder = new VideoDecoder({ output: on.picture, error: on.error })
      let timestamp = 0
      return {
        configure: (config) => decoder.configure(config),
        decode: (key, data) => decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: timestamp++, data })),
        close: () => { if (decoder.state !== 'closed') decoder.close() }
      }
    },
    decodeJpeg: (bytes) => createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })),
    schedule: (run) => {
      const frame = requestAnimationFrame(run)
      return () => cancelAnimationFrame(frame)
    }
  }
}

// ---- input

export type Point = { x: number; y: number }

const unit = (value: number): number => Math.min(1, Math.max(0, value))

export function pointIn(box: { left: number; top: number; width: number; height: number }, clientX: number, clientY: number): Point {
  return { x: unit((clientX - box.left) / (box.width || 1)), y: unit((clientY - box.top) / (box.height || 1)) }
}

// A wheel's click is 100 pixels or 3 lines in Chromium.
export function wheelNotches(delta: number, mode: number): number {
  return mode === 0 ? delta / 100 : mode === 1 ? delta / 3 : delta
}

const notchRange = (value: number): number => Math.min(20, Math.max(-20, value))

// A finger and a wheel, sent at most once per painted frame.
export function createPointerInput(send: (input: DeviceInput) => void, schedule: StreamSystem<Picture>['schedule']) {
  let down = false
  let moved: Point | null = null
  let wheel: (Point & { dx: number; dy: number }) | null = null
  let cancel: (() => void) | null = null

  function flush(): void {
    cancel?.()
    cancel = null
    if (moved) send({ type: 'touch', phase: 'move', ...moved })
    if (wheel) send({ type: 'scroll', x: wheel.x, y: wheel.y, dx: notchRange(wheel.dx), dy: notchRange(wheel.dy) })
    moved = null
    wheel = null
  }
  const later = () => { cancel ??= schedule(() => { cancel = null; flush() }) }
  let last: Point = { x: 0, y: 0 }

  return {
    down(point: Point): void {
      flush()
      down = true
      last = point
      send({ type: 'touch', phase: 'down', ...point })
    },
    move(point: Point): void {
      if (!down) return
      last = point
      moved = point
      later()
    },
    up(point: Point): void {
      if (!down) return
      flush()
      down = false
      send({ type: 'touch', phase: 'up', ...point })
    },
    cancel(): void {
      if (!down) return
      moved = null
      down = false
      send({ type: 'touch', phase: 'cancel', ...last })
    },
    scroll(point: Point, dx: number, dy: number): void {
      wheel = { ...point, dx: (wheel?.dx ?? 0) + dx, dy: (wheel?.dy ?? 0) + dy }
      later()
    }
  }
}

// Keys that write nothing by themselves; what writes comes from the text field, as IME composes it.
const DEVICE_KEYS = new Set(['Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'])

export type PressedKey = {
  key: string
  code: string
  shiftKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  isComposing: boolean
  keyCode: number
  defaultPrevented: boolean
}

// What a key pressed on the screen does: goes to the device, leaves the screen, or stays with the
// page (app shortcuts, paste, the input method).
export function screenKey(event: PressedKey): DeviceInput | 'leave' | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return null
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  if (event.key === 'Escape' && event.shiftKey) return 'leave'
  if (!DEVICE_KEYS.has(event.key)) return null
  // By the key's meaning, so the numeric pad's Enter and arrows are the same ones.
  return { type: 'key', code: event.key }
}

const TEXT_MAX = 10_000

export function textInputs(text: string): DeviceInput[] {
  const inputs: DeviceInput[] = []
  for (let at = 0; at < text.length; at += TEXT_MAX) inputs.push({ type: 'text', text: text.slice(at, at + TEXT_MAX) })
  return inputs
}
