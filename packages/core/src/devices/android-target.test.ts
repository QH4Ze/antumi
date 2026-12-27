import { describe, expect, it } from 'vitest'
import type { DeviceInput } from '@antumi/protocol'
import { Adb, AdbDevice } from './android-adb'
import { AndroidTarget, parseApp, parseDisplaySize, type Connect } from './android-target'
import type { PlatformContext, StreamEvents } from './driver'
import type { ConnectionEvents } from './scrcpy-connection'

const DISPLAYS = '  Display: mDisplayId=2 (organized)\n    init=864x1920 cur=864x1920 app=864x1920\n  Display: mDisplayId=0 (organized)\n    init=1080x2400 420dpi cur=2400x1080 app=2400x1080\n'

class FakeDevice extends AdbDevice {
  readonly scripts: string[] = []
  answers: ((script: string) => string | undefined)[] = []

  constructor() {
    super(new Adb('adb', {}), 'emulator-5554')
  }

  override async run(args: readonly string[]): Promise<string> {
    const script = args.join(' ')
    this.scripts.push(script)
    for (const answer of this.answers) {
      const said = answer(script)
      if (said !== undefined) return said
    }
    return script.includes('dumpsys window') ? DISPLAYS : ''
  }
}

function setup(clipboard = true) {
  const device = new FakeDevice()
  const connections: { options: { video: boolean; clipboard: boolean }; events: ConnectionEvents; sent: Buffer[]; closed: boolean }[] = []
  const connect: Connect = async (_device, _server, options, events) => {
    const connection = { options, events, sent: [] as Buffer[], closed: false }
    connections.push(connection)
    return { send: (message) => { connection.sent.push(message) }, close: async () => { connection.closed = true } }
  }
  const context: PlatformContext = { settings: { opening: 'last', androidClipboard: clipboard, androidSdk: null, devecoStudio: null }, env: {}, dir: '/tmp', log: () => {} }
  return { device, connections, context, target: new AndroidTarget('android:a', 'a', device, '/tmp/server', context, connect) }
}

function listening() {
  const heard: unknown[] = []
  const events: StreamEvents = {
    screen: (screen) => heard.push(screen),
    frame: (kind, data) => heard.push([kind, data.length]),
    clipboard: (text) => heard.push({ clipboard: text }),
    ended: (message) => heard.push({ ended: message })
  }
  return { heard, events }
}

const start = [0, 0, 0, 1]
const parameters = [...start, 0x67, 0x42, 0xc0, 0x2a, ...start, 0x68, 0xce]
const packet = (data: number[]) => [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, data.length, ...data]
const size = (width: number, height: number) => [0x80, 0, 0, 0, 0, 0, width >> 8, width & 255, 0, 0, height >> 8, height & 255]
const copied = (text: string) => Buffer.concat([Buffer.from([0, 0, 0, 0, Buffer.byteLength(text)]), Buffer.from(text)])

describe('an Android emulator in use', () => {
  it('tells the picture before its frames, and a turn once its picture is known', async () => {
    const { target, connections } = setup()
    const { heard, events } = listening()
    const stream = await target.stream(events)
    stream.requestKeyFrame()
    expect(connections[0]?.sent).toEqual([])
    const video = (...parts: number[][]) => connections[0]?.events.video(Buffer.from(parts.flat()))
    video([0x68, 0x32, 0x36, 0x34], size(864, 1920), packet(parameters), packet([...start, 0x65, 1]), packet([...start, 0x41, 1, 2]))
    expect(heard).toEqual([{ width: 864, height: 1920, codec: 'avc1.42c02a' }, ['description', 17], ['key', 6], ['delta', 7]])
    heard.length = 0
    // Starting over says the same again, which is nothing new.
    video(size(864, 1920), packet(parameters), packet([...start, 0x65, 1]))
    expect(heard).toEqual([['key', 6]])
    heard.length = 0
    video(size(1920, 864))
    expect(heard).toEqual([])
    video(packet([...start, 0x67, 0x42, 0xc0, 0x2b, ...start, 0x68, 0xce]))
    expect(heard).toEqual([{ width: 1920, height: 864, codec: 'avc1.42c02b' }, ['description', 17]])
    stream.requestKeyFrame()
    expect(connections[0]?.sent.map((message) => [...message])).toEqual([[17]])
  })

  it('passes on what was copied there, not what it put there itself, and only when wanted', async () => {
    const { target, connections, context } = setup()
    const { heard, events } = listening()
    await target.stream(events)
    await target.text('我们的')
    connections[0]?.events.control(copied('我们的'))
    connections[0]?.events.control(copied('他们的'))
    connections[0]?.events.control(copied('他们的'))
    expect(heard).toEqual([{ clipboard: '他们的' }])
    context.settings = { ...context.settings, androidClipboard: false }
    connections[0]?.events.control(copied('不要'))
    expect(heard).toHaveLength(1)
  })

  it('sends a pressed key as a key, pastes the rest, and saves up a trackpad\'s crumbs', async () => {
    const { target, connections } = setup()
    const stream = await target.stream(listening().events)
    connections[0]?.events.video(Buffer.from([0x68, 0x32, 0x36, 0x34, ...size(864, 1920)]))
    const kinds = (input: DeviceInput) => {
      connections[0]!.sent.length = 0
      stream.input(input)
      return connections[0]!.sent.map((message) => message[0])
    }
    expect(kinds({ type: 'text', text: 'a' })).toEqual([1])
    expect(kinds({ type: 'text', text: 'hello' })).toEqual([9])
    expect(kinds({ type: 'text', text: '中' })).toEqual([9])
    expect(kinds({ type: 'key', code: 'Shift' })).toEqual([])
    const crumb: DeviceInput = { type: 'scroll', x: 0.5, y: 0.5, dx: 0, dy: 0.009 }
    expect([kinds(crumb), kinds(crumb), kinds(crumb)]).toEqual([[], [], [3]])
    expect(connections[0]!.sent[0]?.readInt16BE(15)).toBe(-55)
  })

  it('turns the phone itself while Android follows it, on to where its shape changes', async () => {
    const { target, connections, device } = setup()
    const stream = await target.stream(listening().events)
    connections[0]?.events.video(Buffer.from([0x68, 0x32, 0x36, 0x34, ...size(864, 1920)]))
    stream.input({ type: 'rotate' })
    await expect.poll(() => connections[0]?.sent.map((message) => message[0])).toEqual([11])
    device.answers = [(script) => (script.includes('accelerometer') ? '1\n' : script.includes('mCurrentRotation') ? 'mCurrentRotation=ROTATION_270\n' : undefined)]
    stream.input({ type: 'rotate' })
    await expect.poll(() => device.scripts.filter((script) => script === 'emu rotate').length, { timeout: 3_000 }).toBe(4)
    expect(connections[0]?.sent).toHaveLength(1)
  })

  it('acts without anyone watching, on the phone\'s own display, and moves over to a stream', async () => {
    const { target, connections } = setup()
    await target.tap(0.5, 0.5, false)
    expect(connections.map(({ options }) => options.video)).toEqual([false])
    const down = connections[0]?.sent[0]
    expect([down?.readInt32BE(10), down?.readInt32BE(14), down?.readUInt16BE(18), down?.readUInt16BE(20)]).toEqual([1200, 540, 2400, 1080])
    await target.stream(listening().events)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(connections[0]?.closed).toBe(true)
    await target.button('home')
    expect(connections[1]?.sent).toHaveLength(1)
    await target.close()
    expect(connections[1]?.closed).toBe(true)
    await expect(target.button('home')).rejects.toThrow()
  })

  it('quotes what an agent gives it', async () => {
    const { target, device } = setup()
    await target.act({ type: 'openUrl', url: 'https://x.y/?a=\'$(reboot)\'' })
    expect(device.scripts.at(-1)).toBe(`shell am start -W -a android.intent.action.VIEW -d 'https://x.y/?a='\\''$(reboot)'\\''' 2>&1`)
    await expect(target.act({ type: 'openUrl', url: '--user 0' })).rejects.toThrow('协议')
    for (const app of ['com.x;reboot', '-n', 'settings', 'com.x/$(id)', 'com.x y']) {
      await expect(target.act({ type: 'launch', app })).rejects.toThrow('包名')
      await expect(target.act({ type: 'terminate', app })).rejects.toThrow('包名')
      await expect(target.act({ type: 'logs', app })).rejects.toThrow('包名')
    }
    await expect(target.act({ type: 'install', path: '-r.apk' })).rejects.toThrow('绝对路径')
    await expect(target.act({ type: 'install', path: '/etc/hosts' })).rejects.toThrow('.apk')
  })

  it('starts an app at the screen its launcher icon opens, and says when it did not', async () => {
    const { target, device } = setup()
    device.answers = [(script) => (script.includes('resolve-activity') ? 'priority=0\ncom.x.app/.Main\n' : undefined)]
    await target.act({ type: 'launch', app: 'com.x.app' })
    expect(device.scripts.at(-1)).toContain('-n com.x.app/.Main')
    device.answers.push((script) => (script.includes('am start') ? 'Starting: Intent\nError type 3\nError: Activity class does not exist.\n' : undefined))
    await expect(target.act({ type: 'launch', app: 'com.x.app/.No$Such' })).rejects.toThrow('Error: Activity class does not exist.')
    expect(device.scripts.at(-1)).toContain('\'com.x.app/.No$Such\'')
  })

  it('reads the screen again when it was moving, and gives up after that', async () => {
    const { target, device } = setup()
    let tries = 0
    device.answers = [(script) => (script.includes('uiautomator') ? (++tries === 2 ? `<hierarchy rotation="1"><node class="a.TextView" text="x" bounds="[0,0][9,9]"/></hierarchy>\n${DISPLAYS}` : DISPLAYS) : undefined)]
    expect(await target.elements()).toMatchObject({ width: 2400, height: 1080, elements: [{ label: 'x' }] })
    await expect(target.elements()).rejects.toThrow('截图')
  })

  it('reads sizes and app names', () => {
    expect(parseDisplaySize(DISPLAYS)).toEqual({ width: 2400, height: 1080 })
    expect(parseDisplaySize('')).toBeNull()
    expect(parseApp('com.x.app/com.x.Main$Inner')).toEqual({ name: 'com.x.app', activity: 'com.x.Main$Inner' })
  })
})
