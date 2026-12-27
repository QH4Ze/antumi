import { afterEach, describe, expect, it } from 'vitest'
import type { DeviceAction } from '@antumi/protocol'
import type { Rejection } from '../rejection'
import { DeviceHost } from './device-host'
import type { DeviceDoor } from './device-socket'
import type { DeviceElement, DevicePlatformDriver, DeviceTarget, FoundDevice, PlatformContext, StreamEvents } from './driver'

const element = (label: string, x: number, more: Partial<DeviceElement> = {}): DeviceElement => ({ role: 'button', label, bounds: { x, y: 100, width: 100, height: 100 }, interactive: true, depth: 0, ...more })

// A PNG as far as its size is read.
function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', Buffer.alloc(1)), chunk('IEND', Buffer.alloc(0))])
}

function setup() {
  const did: string[] = []
  const found: FoundDevice[] = [
    { id: 'android:a', platform: 'android', name: 'A', osVersion: '16', state: 'shutdown' },
    { id: 'android:b', platform: 'android', name: 'B', osVersion: null, state: 'booted' }
  ]
  const fake = {
    ready: true, boot: null as null | ((signal: AbortSignal) => Promise<void>), streams: [] as StreamEvents[], unreadable: false,
    elements: [element('设置', 0), element('文字', 200, { role: 'text', interactive: false })],
    download: async (_progress: (received: number) => void) => {}
  }
  const target = (id: string): DeviceTarget => ({
    id, name: id,
    close: async () => { did.push(`close ${id}`) },
    stream: async (events) => {
      fake.streams.push(events)
      events.screen({ width: 500, height: 1000, codec: 'jpeg' })
      return { input: (input) => { did.push(`input ${input.type}`) }, requestKeyFrame: () => {}, stop: async () => { did.push('stop stream') } }
    },
    screenshot: async () => ({ data: png(1000, 2000), mimeType: 'image/png' }),
    elements: async () => {
      if (fake.unreadable) throw new Error('读不到')
      return { width: 1000, height: 2000, elements: fake.elements }
    },
    act: async (action) => `did ${action.type}`,
    tap: async (x, y, long) => { did.push(`${long ? 'long ' : ''}tap ${x} ${y}`) },
    swipe: async (from, to) => { did.push(`swipe ${from.y.toFixed(2)} ${to.y.toFixed(2)}`) },
    text: async (text) => { did.push(`text ${text}`) },
    key: async (code) => { did.push(`key ${code}`) },
    button: async (button) => { did.push(`button ${button}`) }
  })
  const state = (id: string, next: FoundDevice['state']) => { for (const device of found) if (device.id === id) device.state = next }
  const driver: DevicePlatformDriver = {
    platform: 'android', buttons: ['home'], rotates: true,
    check: async () => ({ state: 'ready', path: '/sdk', message: null }),
    component: { bytes: 10, ready: async () => fake.ready, download: (_context, progress) => fake.download(progress) },
    list: async () => found.map((device) => ({ ...device })),
    boot: async (_context, id, signal) => {
      did.push(`boot ${id}`)
      await fake.boot?.(signal)
      state(id, 'booted')
    },
    shutdown: async (_context, id) => {
      did.push(`shutdown ${id}`)
      state(id, 'shutdown')
    },
    target: async (_context, id) => target(id)
  }
  const context: PlatformContext = { settings: { opening: 'last', androidClipboard: false, androidSdk: null, devecoStudio: null }, env: {}, dir: '/tmp', log: () => {} }
  const doors = new Map<string, DeviceDoor>()
  const clock = { now: 100_000 }
  const host = new DeviceHost({
    drivers: [driver], context, startedHere: [], changed: () => {},
    address: async (door) => {
      const url = `ws://${doors.size}`
      doors.set(url, door)
      return { url, withdraw: () => void doors.delete(url) }
    },
    session: { now: () => clock.now, focusMs: 0, stream: { arriveMs: 60, lingerMs: 20 } }
  })
  const act = async (id: string, action: DeviceAction) => (await host.request({ type: 'act', id, action })).acted!
  const shown = (id: string) => host.state().devices.find((device) => device.id === id)
  return { host, did, fake, found, doors, clock, act, shown, state }
}

const reason = (error: unknown) => (error as Rejection).reason
const watcher = () => {
  const got: string[] = []
  return { got, send: (data: string | Uint8Array) => { if (typeof data === 'string') got.push(data) }, bufferedAmount: 0, close: () => {} }
}

describe('the device process', () => {
  const hosts: DeviceHost[] = []
  const make = () => {
    const made = setup()
    hosts.push(made.host)
    return made
  }
  afterEach(async () => { await Promise.all(hosts.splice(0).map((host) => host.stop())) })

  it('is still looking until it has looked', async () => {
    const { host } = make()
    expect(host.state()).toMatchObject({ platforms: [{ platform: 'android', state: 'checking' }], devices: [], busy: false })
    await host.refresh()
    expect(host.state()).toMatchObject({ platforms: [{ state: 'ready', path: '/sdk', component: { state: 'ready', bytes: 10 } }], devices: [{ id: 'android:a', startedHere: false }, { id: 'android:b' }] })
  })

  it('starts one emulator once for all who open it, and remembers it did', async () => {
    const { host, fake, did, shown } = make()
    let up = () => {}
    fake.boot = () => new Promise((resolve) => { up = resolve })
    const opening = [host.request({ type: 'open', id: 'android:a' }), host.request({ type: 'open', id: 'android:a' })]
    await expect.poll(() => shown('android:a')?.state).toBe('booting')
    expect(host.state().busy).toBe(true)
    up()
    const [one, two] = await Promise.all(opening)
    expect(one?.stream?.url).toBe(two?.stream?.url)
    expect(did.filter((line) => line.startsWith('boot'))).toEqual(['boot android:a'])
    expect(fake.streams).toHaveLength(1)
    expect(shown('android:a')).toMatchObject({ state: 'booted', startedHere: true })
    await host.request({ type: 'open', id: 'android:b' })
    expect(shown('android:b')?.startedHere).toBe(false)
  })

  it('refuses what is not there, and what cannot be shown yet', async () => {
    const { host, fake } = make()
    fake.ready = false
    expect(await host.request({ type: 'open', id: 'android:x' }).catch(reason)).toBe('device-not-found')
    expect(await host.request({ type: 'open', id: 'ios:x' }).catch(reason)).toBe('device-not-found')
    expect(await host.request({ type: 'open', id: 'android:a' }).catch(reason)).toBe('device-component-needed')
  })

  it('fetches a component once, and says how far it is and why it failed', async () => {
    const { host, fake } = make()
    fake.ready = false
    await host.refresh()
    let fail = (_error: Error) => {}
    fake.download = (progress) => new Promise((_resolve, reject) => {
      progress(4)
      fail = reject
    })
    await host.request({ type: 'download', platform: 'android' })
    await host.request({ type: 'download', platform: 'android' })
    await host.refresh()
    expect(host.state()).toMatchObject({ busy: true, platforms: [{ component: { state: 'downloading', received: 4 } }] })
    fail(new Error('offline'))
    await expect.poll(() => host.state()).toMatchObject({ busy: false, platforms: [{ component: { state: 'failed', error: 'offline' } }] })
    fake.download = async () => { fake.ready = true }
    await host.request({ type: 'download', platform: 'android' })
    await expect.poll(() => host.state().platforms[0]?.component.state).toBe('ready')
  })

  it('stops the screen some time after the last viewer, and the emulator stays', async () => {
    const { host, did, doors, shown } = make()
    const { stream } = await host.request({ type: 'open', id: 'android:b' })
    const leave = doors.get(stream!.url)!.enter(watcher())
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(did).toEqual([])
    leave?.()
    // Back in time, at the same address.
    const again = doors.get(stream!.url)!.enter(watcher())
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(doors.size).toBe(1)
    again?.()
    await expect.poll(() => did).toEqual(expect.arrayContaining(['stop stream', 'close android:b']))
    expect(doors.size).toBe(0)
    expect(shown('android:b')?.state).toBe('booted')
    expect(host.state().busy).toBe(false)
  })

  it('looks again when the screen ends by itself', async () => {
    const { host, fake, doors, shown, state } = make()
    const { stream } = await host.request({ type: 'open', id: 'android:b' })
    const watching = watcher()
    doors.get(stream!.url)!.enter(watching)
    state('android:b', 'shutdown')
    fake.streams[0]!.ended('adb: device offline')
    await expect.poll(() => shown('android:b')?.state).toBe('shutdown')
    expect(JSON.parse(watching.got.at(-1)!)).toEqual({ type: 'ended', message: 'adb: device offline' })
    expect(host.state().busy).toBe(false)
  })

  it('shuts down one that is still starting', async () => {
    const { host, fake, did, shown } = make()
    fake.boot = (signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    const opening = host.request({ type: 'open', id: 'android:a' }).catch((error: Error) => error.message)
    await expect.poll(() => shown('android:a')?.state).toBe('booting')
    await host.request({ type: 'shutdown', id: 'android:a' })
    expect(await opening).toBe('已取消启动')
    expect(did).toContain('shutdown android:a')
    expect(shown('android:a')).toMatchObject({ state: 'shutdown', startedHere: false })
  })

  it('gives an agent the screen as text, and acts by its refs', async () => {
    const { act, did, fake, host, doors } = make()
    const { stream } = await host.request({ type: 'open', id: 'android:b' })
    const watching = watcher()
    doors.get(stream!.url)!.enter(watching)
    const opened = await act('android:b', { type: 'open' })
    expect(opened.text).toBe('已打开。\n屏幕 1000×2000\n- button "设置" [ref=e1]\n- text "文字"')
    fake.elements = [element('返回', 400)]
    const tapped = await act('android:b', { type: 'tap', ref: 'e1' })
    expect(did.at(-1)).toBe('tap 0.05 0.075')
    expect(tapped.text).toBe('已点击「设置」。\n屏幕 1000×2000\n- button "返回" [ref=e2]')
    expect(JSON.parse(watching.got.at(-1)!)).toEqual({ type: 'agent', x: 0.05, y: 0.075 })
    // e1 was the screen before's.
    expect(await act('android:b', { type: 'tap', ref: 'e1' }).catch(reason)).toBe('device-ref-not-found')
    await act('android:b', { type: 'type', ref: 'e2', text: '你好', submit: true })
    expect(did.slice(-3)).toEqual(['tap 0.45 0.075', 'text 你好', 'key Enter'])
    await act('android:b', { type: 'swipe', direction: 'up' })
    expect(did.at(-1)).toBe('swipe 0.71 0.29')
    fake.unreadable = true
    expect((await act('android:b', { type: 'press', button: 'home' })).text).toContain('操作已生效')
  })

  it('takes points in the screenshot\'s pixels, measuring first when it must', async () => {
    const { act, did } = make()
    await act('android:b', { type: 'tap', x: 500, y: 500, long: true })
    expect(did.at(-1)).toBe('long tap 0.5 0.25')
    expect(await act('android:b', { type: 'tap', x: 5000, y: 0 }).catch(reason)).toBe('device-failed')
    expect(await act('android:b', { type: 'tap' }).catch(reason)).toBe('device-failed')
    const shot = await act('android:b', { type: 'screenshot' })
    expect(shot.text).toContain('1000×2000')
    expect(shot.image?.mimeType).toBe('image/png')
  })

  it('keeps an agent\'s hands off while the user\'s are on it', async () => {
    const { host, act, doors, clock, did } = make()
    const { stream } = await host.request({ type: 'open', id: 'android:b' })
    const door = doors.get(stream!.url)!
    door.enter(watcher())
    door.input({ type: 'touch', phase: 'down', x: 0, y: 0 })
    clock.now += 2_999
    expect(await act('android:b', { type: 'press', button: 'home' }).catch(reason)).toBe('device-user-driving')
    expect((await act('android:b', { type: 'snapshot' })).text).toContain('设置')
    clock.now += 1
    await act('android:b', { type: 'press', button: 'home' })
    expect(did.at(-1)).toBe('button home')
  })

  it('starts an emulator for an agent only when it opens one', async () => {
    const { act, did, host } = make()
    expect(await act('android:a', { type: 'snapshot' }).catch(reason)).toBe('device-failed')
    expect(did).toEqual([])
    await act('android:a', { type: 'open' })
    expect(did).toEqual(['boot android:a'])
    await act('android:a', { type: 'close' })
    await expect.poll(() => did).toEqual(['boot android:a', 'close android:a'])
    expect(host.state().busy).toBe(false)
  })
})
