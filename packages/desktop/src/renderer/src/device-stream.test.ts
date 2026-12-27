import { describe, expect, it, vi } from 'vitest'
import { DEVICE_FRAME, type DeviceInput } from '@antumi/protocol'
import { connectDeviceStream, createPointerInput, parseDeviceFrame, pointIn, screenKey, textInputs, wheelNotches, type PressedKey, type StreamSystem } from './device-stream'

type Fake = { name: string; close: () => void }

function frame(type: number, ...bytes: number[]): ArrayBuffer {
  return new Uint8Array([type, ...bytes]).buffer
}
const screen = (codec = 'avc1.42e01f') => JSON.stringify({ type: 'screen', width: 1080, height: 2400, codec, buttons: ['home'], rotates: true })

function rig() {
  const sockets: { on: { message(data: unknown): void; close(): void }; sent: string[]; closed: boolean }[] = []
  const decoders: { configs: VideoDecoderConfig[]; decoded: boolean[]; closed: boolean; output(picture: Fake): void; error(): void }[] = []
  const jpegs: ((picture: Fake) => void)[] = []
  let paints: (() => void)[] = []
  const system: StreamSystem<Fake> = {
    openSocket: (_url, on) => {
      const socket = { on, sent: [] as string[], closed: false }
      sockets.push(socket)
      return { send: (data) => socket.sent.push(data), close: () => { socket.closed = true } }
    },
    createDecoder: (on) => {
      const decoder = { configs: [] as VideoDecoderConfig[], decoded: [] as boolean[], closed: false, output: on.picture, error: () => on.error(new Error('bad frame')) }
      decoders.push(decoder)
      return { configure: (config) => decoder.configs.push(config), decode: (key) => decoder.decoded.push(key), close: () => { decoder.closed = true } }
    },
    decodeJpeg: () => new Promise((resolve) => jpegs.push(resolve)),
    schedule: (run) => {
      paints.push(run)
      return () => { paints = paints.filter((each) => each !== run) }
    }
  }
  const drawn: string[] = []
  const events: string[] = []
  const ends: (string | null)[] = []
  const stream = connectDeviceStream({ url: 'ws://127.0.0.1:1/x', system, draw: (picture) => drawn.push(picture.name), onEvent: (event) => events.push(event.type), onEnd: (message) => ends.push(message) })
  const paint = () => { const due = paints; paints = []; due.forEach((run) => run()) }
  const say = (data: unknown) => sockets.at(-1)!.on.message(data)
  return { stream, sockets, decoders, jpegs, drawn, events, ends, paint, say }
}

const picture = (name: string) => ({ name, close: vi.fn() })

describe('device stream', () => {
  it('reads what a binary frame is', () => {
    expect(parseDeviceFrame(frame(DEVICE_FRAME.key, 7, 8))).toEqual({ kind: 'key', bytes: new Uint8Array([7, 8]) })
    expect(parseDeviceFrame(frame(9, 1))).toBeNull()
    expect(parseDeviceFrame(new ArrayBuffer(0))).toBeNull()
  })

  it('configures from the description and waits for a key frame', () => {
    const { say, decoders } = rig()
    say(screen())
    say(frame(DEVICE_FRAME.delta, 1))
    expect(decoders).toHaveLength(0)
    say(frame(DEVICE_FRAME.description, 1, 2, 3))
    say(frame(DEVICE_FRAME.key, 1))
    say(frame(DEVICE_FRAME.delta, 1))
    expect(decoders[0]!.configs).toEqual([{ codec: 'avc1.42e01f', optimizeForLatency: true, description: new Uint8Array([1, 2, 3]) }])
    expect(decoders[0]!.decoded).toEqual([true, false])
  })

  it('takes Annex B where no description came', () => {
    const { say, decoders } = rig()
    say(screen())
    say(frame(DEVICE_FRAME.key, 1))
    expect(decoders[0]!.configs[0]).toEqual({ codec: 'avc1.42e01f', optimizeForLatency: true })
  })

  it('draws only the newest picture and closes every one', () => {
    const { say, decoders, drawn, paint } = rig()
    say(screen())
    say(frame(DEVICE_FRAME.key, 1))
    const first = picture('first')
    const second = picture('second')
    decoders[0]!.output(first)
    decoders[0]!.output(second)
    paint()
    expect(drawn).toEqual(['second'])
    expect(first.close).toHaveBeenCalledOnce()
    expect(second.close).toHaveBeenCalledOnce()
  })

  it('decodes one JPEG at a time, skipping those overtaken', async () => {
    const { say, jpegs, drawn, paint } = rig()
    say(frame(DEVICE_FRAME.jpeg, 1))
    say(frame(DEVICE_FRAME.jpeg, 2))
    say(frame(DEVICE_FRAME.jpeg, 3))
    expect(jpegs).toHaveLength(1)
    jpegs[0]!(picture('one'))
    await vi.waitFor(() => expect(jpegs).toHaveLength(2))
    paint()
    jpegs[1]!(picture('three'))
    await Promise.resolve()
    paint()
    expect(drawn).toEqual(['one', 'three'])
  })

  it('reconnects once when the decoder fails, then gives up', () => {
    const { say, decoders, sockets, ends } = rig()
    say(screen())
    say(frame(DEVICE_FRAME.key, 1))
    decoders[0]!.error()
    expect(sockets).toHaveLength(2)
    expect(sockets[0]!.closed).toBe(true)
    expect(decoders[0]!.closed).toBe(true)
    // The old socket closing says nothing about the new one.
    sockets[0]!.on.close()
    expect(ends).toEqual([])
    say(screen())
    say(frame(DEVICE_FRAME.key, 1))
    expect(decoders[1]!.configs).toHaveLength(1)
    decoders[1]!.error()
    expect(sockets).toHaveLength(2)
    expect(ends).toEqual(['bad frame'])
  })

  it('ends with what the device said, or with nothing when the socket just closes', () => {
    const said = rig()
    said.say(screen())
    said.say(JSON.stringify({ type: 'ended', message: 'stopped' }))
    said.sockets[0]!.on.close()
    expect(said.events).toEqual(['screen'])
    expect(said.ends).toEqual(['stopped'])

    const dropped = rig()
    dropped.say('not json')
    dropped.sockets[0]!.on.close()
    expect(dropped.ends).toEqual([null])
  })

  it('sends input until closed, and says nothing of its own closing', () => {
    const { stream, sockets, ends } = rig()
    stream.send({ type: 'rotate' })
    stream.close()
    stream.send({ type: 'rotate' })
    sockets[0]!.on.close()
    expect(sockets[0]!.sent).toEqual([JSON.stringify({ type: 'rotate' })])
    expect(ends).toEqual([])
  })
})

describe('device input', () => {
  it('places points across the picture, clamped to it', () => {
    const box = { left: 10, top: 20, width: 100, height: 200 }
    expect(pointIn(box, 60, 70)).toEqual({ x: 0.5, y: 0.25 })
    expect(pointIn(box, -5, 500)).toEqual({ x: 0, y: 1 })
  })

  it('sends a touch with one move per frame', () => {
    const sent: DeviceInput[] = []
    let due: (() => void) | null = null
    const pointer = createPointerInput((input) => sent.push(input), (run) => { due = run; return () => { due = null } })
    const run = () => { const next = due; due = null; (next as (() => void) | null)?.() }
    pointer.move({ x: 0.1, y: 0.1 })
    pointer.down({ x: 0.2, y: 0.2 })
    pointer.move({ x: 0.3, y: 0.3 })
    pointer.move({ x: 0.4, y: 0.4 })
    run()
    pointer.move({ x: 0.5, y: 0.5 })
    pointer.up({ x: 0.6, y: 0.6 })
    pointer.cancel()
    expect(sent.map((input) => input.type === 'touch' && [input.phase, input.x])).toEqual([['down', 0.2], ['move', 0.4], ['move', 0.5], ['up', 0.6]])
  })

  it('adds wheel movement up into one scroll', () => {
    const sent: DeviceInput[] = []
    let due = () => {}
    const pointer = createPointerInput((input) => sent.push(input), (run) => { due = run; return () => {} })
    pointer.scroll({ x: 0.5, y: 0.5 }, 0, wheelNotches(50, 0))
    pointer.scroll({ x: 0.5, y: 0.5 }, 0, wheelNotches(3, 1))
    pointer.scroll({ x: 0.5, y: 0.5 }, 90, 0)
    due()
    expect(sent).toEqual([{ type: 'scroll', x: 0.5, y: 0.5, dx: 20, dy: 1.5 }])
  })

  it('sends keys that write nothing, and leaves the rest to the page', () => {
    const press = (key: string, more: Partial<PressedKey> = {}) => screenKey({ key, code: key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, keyCode: 0, defaultPrevented: false, ...more })
    expect(press('Enter', { code: 'NumpadEnter' })).toEqual({ type: 'key', code: 'Enter' })
    expect(press('Escape')).toEqual({ type: 'key', code: 'Escape' })
    expect(press('Tab')).toEqual({ type: 'key', code: 'Tab' })
    expect(press('Escape', { shiftKey: true })).toBe('leave')
    expect(press('a')).toBeNull()
    expect(press('F5')).toBeNull()
    expect(press('v', { metaKey: true })).toBeNull()
    expect(press('Backspace', { ctrlKey: true })).toBeNull()
    expect(press('Enter', { isComposing: true })).toBeNull()
    expect(press('Enter', { keyCode: 229 })).toBeNull()
    expect(press('ArrowLeft', { defaultPrevented: true })).toBeNull()
  })

  it('splits long text to what one message carries', () => {
    expect(textInputs('')).toEqual([])
    expect(textInputs('中'.repeat(10_001)).map((input) => input.type === 'text' && input.text.length)).toEqual([10_000, 1])
  })
})
