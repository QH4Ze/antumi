import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { Socket } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PlatformContext, StreamEvents } from './driver'
import { EmulatorTool } from './harmony-deveco'
import { Hdc, HdcDevice } from './harmony-hdc'
import { HarmonyTarget, mainAbility, parseBundle, type OpenService } from './harmony-target'
import { UitestConnection, type Pictures } from './harmony-uitest'

const JPEG = (width: number, height: number, mark = 0) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, mark])

class FakeConnection extends UitestConnection {
  readonly asked: string[] = []
  show: Pictures | null = null
  scale = 0
  up = true
  constructor(private readonly said: Record<string, unknown> = {}) { super(new Socket()) }
  override get open() { return this.up }
  override async request(_method: string, params: Record<string, unknown>): Promise<unknown> {
    const { api, args } = params
    this.asked.push(`${api} ${JSON.stringify(args)}`)
    return typeof api === 'string' && Object.hasOwn(this.said, api) ? this.said[api] : null
  }
  override async capture(scale: number, pictures: Pictures) { this.scale = scale; this.show = pictures }
  override close() { this.up = false }
  drop() { this.up = false; this.ended?.() }
}

class FakeDevice extends HdcDevice {
  readonly scripts: string[] = []
  answers: ((script: string) => string | undefined)[] = []
  constructor() { super(new Hdc('hdc', {}), '127.0.0.1:5555') }
  override async run(args: readonly string[]): Promise<string> {
    const script = args.join(' ')
    this.scripts.push(script)
    for (const answer of this.answers) {
      const said = answer(script)
      if (said !== undefined) return said
    }
    return script.includes('snapshot_display') ? 'success: snapshot display 0 , width: 1320, height: 2232' : script.includes('uiInput text') ? 'No Error\n' : ''
  }
}

class FakeEmulator extends EmulatorTool {
  readonly ran: string[] = []
  constructor() { super('Emulator', {}) }
  override async run(args: readonly string[]) { this.ran.push(args.join(' ')); return '' }
}

const layout = (text: string) => ({ attributes: { bounds: '[0,0][1320,2232]' }, children: [{ attributes: { type: 'Text', text, bounds: '[0,200][100,300]' }, children: [] }] })

function setup(options: { mirroring?: string | null; said?: Record<string, unknown>; failing?: boolean } = {}) {
  const device = new FakeDevice()
  const emulator = new FakeEmulator()
  const said: Record<string, unknown> = { 'Driver.getDisplaySize': { displayId: 0, x: 1320, y: 2232 }, ...options.said }
  const controls: FakeConnection[] = []
  const videos: FakeConnection[] = []
  const logged: string[] = []
  const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-harmony-'))
  const context: PlatformContext = { settings: { opening: 'last', androidClipboard: false, androidSdk: null, devecoStudio: null }, env: {}, dir, log: (line) => { logged.push(line) } }
  const open: OpenService = async () => {
    if (options.failing) throw new Error('no agent')
    const control = new FakeConnection(said)
    controls.push(control)
    return { control, connect: async () => { const video = new FakeConnection(); videos.push(video); return video }, close: async () => control.close() }
  }
  const target = new HarmonyTarget({ id: 'harmony:P', name: 'P', device, emulator, mirroring: options.mirroring === undefined ? '/jar' : options.mirroring, context, open, reviveMs: 5 })
  return { device, emulator, said, controls, videos, logged, dir, target }
}

function listening() {
  const heard: unknown[] = []
  const events: StreamEvents = {
    screen: (screen) => heard.push(screen), frame: (kind, data) => heard.push([kind, data.length]),
    clipboard: () => {}, ended: (message) => heard.push({ ended: message })
  }
  return { heard, events }
}

describe('a HarmonyOS emulator in use', () => {
  const dirs: string[] = []
  const make = (options?: Parameters<typeof setup>[0]) => { const made = setup(options); dirs.push(made.dir); return made }
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

  it('tells the picture\'s size when it changes, and touches the screen\'s own pixels', async () => {
    const { target, videos, controls } = make()
    const { heard, events } = listening()
    const stream = await target.stream(events)
    expect(videos[0]?.scale).toBeCloseTo(1920 / 2232)
    const show = (width: number, height: number) => videos[0]?.show?.(JPEG(width, height))
    show(1135, 1920)
    show(1135, 1920)
    show(1920, 1135)
    expect(heard).toEqual([{ width: 1135, height: 1920, codec: 'jpeg' }, ['jpeg', 22], ['jpeg', 22], { width: 1920, height: 1135, codec: 'jpeg' }, ['jpeg', 22]])
    controls[0]!.asked.length = 0
    stream.input({ type: 'touch', phase: 'move', x: 0.1, y: 0.1 })
    stream.input({ type: 'touch', phase: 'down', x: 0, y: 1 })
    stream.input({ type: 'touch', phase: 'up', x: 1, y: 0 })
    await expect.poll(() => controls[0]?.asked).toEqual(['touchDown {"x":0,"y":1319}', 'touchUp {"x":2231,"y":0}'])
    await stream.stop()
    expect(videos[0]?.open).toBe(false)
    show(1, 1)
    expect(heard).toHaveLength(5)
  })

  it('takes a lost connection up again, and ends when there is none to be had', async () => {
    const { target, videos, controls } = make()
    const { heard, events } = listening()
    await target.stream(events)
    controls[0]!.up = false
    videos[0]?.drop()
    await expect.poll(() => videos[1]?.show).toBeTruthy()
    expect(controls).toHaveLength(2)
    videos[1]?.show?.(JPEG(10, 20))
    expect(heard).toEqual([{ width: 10, height: 20, codec: 'jpeg' }, ['jpeg', 22]])
    const broken = make()
    const second = listening()
    await broken.target.stream(second.events)
    broken.said['Driver.getDisplaySize'] = null
    broken.device.answers = [() => { throw new Error('Device not found or connected') }]
    broken.videos[0]?.drop()
    await expect.poll(() => second.heard).toEqual([{ ended: '模拟器的画面中断了' }])
  })

  it('makes do with screenshots and commands without DevEco Studio\'s agent', async () => {
    for (const options of [{ mirroring: null }, { failing: true }]) {
      const { target, device } = make(options)
      let mark = 0
      device.answers = [(script) => {
        if (!script.startsWith('file recv')) return undefined
        writeFileSync(script.split(' ').at(-1) ?? '', JPEG(1320, 2232, mark++ < 2 ? 0 : 1))
        return ''
      }]
      const { heard, events } = listening()
      const stream = await target.stream(events)
      await expect.poll(() => heard.length, { timeout: 3_000 }).toBe(3)
      expect(heard[0]).toEqual({ width: 1320, height: 2232, codec: 'jpeg' })
      stream.input({ type: 'touch', phase: 'down', x: 0, y: 0 })
      stream.input({ type: 'touch', phase: 'move', x: 0.5, y: 0.5 })
      stream.input({ type: 'button', button: 'home' })
      stream.input({ type: 'button', button: 'recents' })
      await expect.poll(() => device.scripts.filter((script) => /uinput|uiInput/.test(script))).toEqual(['shell uinput -T -d 0 0', 'shell uinput -T -m 0 0 660 1116 0', 'shell uitest uiInput keyEvent 1', 'shell uinput -K -d 2076 -d 2049 -u 2049 -u 2076'])
      await target.close()
    }
  })

  it('reads the screen once it has stopped changing after an action', async () => {
    const { target, said } = make({ said: { captureLayout: layout('前') } })
    expect((await target.elements()).elements).toMatchObject([{ label: '前' }])
    await target.key('Enter')
    setTimeout(() => { said.captureLayout = layout('中') }, 300)
    setTimeout(() => { said.captureLayout = layout('后') }, 500)
    expect(await target.elements()).toMatchObject({ width: 1320, height: 2232, elements: [{ label: '后' }] })
  })

  it('waits for the app it opened, not for the screen it left', async () => {
    const app = (bundleName: string, text: string) => ({ attributes: { bounds: '[0,0][1320,2232]' }, children: [{ attributes: { type: 'Text', text, bundleName, bounds: '[0,200][100,300]' }, children: [] }] })
    const { target, device, said } = make({ said: { captureLayout: app('com.ohos.sceneboard', '桌面') } })
    let locking = true
    device.answers = [(script) => {
      if (!script.includes('aa start') || !locking) return undefined
      locking = false
      return 'error: x\nError Code:10106102  Error Message:The device screen is locked during the application launch, unlock screen failed.\n'
    }]
    await target.act({ type: 'launch', app: 'com.x.app/Main' })
    setTimeout(() => { said.captureLayout = app('com.x.app', '应用') }, 1_000)
    expect((await target.elements()).elements).toMatchObject([{ label: '应用' }])
  })

  it('closes the dialog of a link no app takes, and presses back for nothing else', async () => {
    const { target, device, said, controls } = make({ said: { captureLayout: layout('设置') } })
    const backs = () => controls[0]?.asked.filter((asked) => asked === 'Driver.triggerKey [2]').length
    let shows = true
    device.answers = [(script) => {
      if (!script.includes('aa start')) return undefined
      if (shows) said.captureLayout = { attributes: {}, children: [{ attributes: { id: '731-1-AppSelectorExtensionAbility-2' }, children: [] }] }
      setTimeout(() => { said.captureLayout = layout('设置') }, 300)
      return 'error: x\nError Code:10103101  Error Message:Failed to find a matching application for implicit launch.\n'
    }]
    await expect(target.act({ type: 'openUrl', url: 'nosuch://x' })).rejects.toThrow('没有应用能打开')
    const pressed = backs()
    expect(pressed).toBeGreaterThanOrEqual(2)
    shows = false
    await expect(target.act({ type: 'openUrl', url: 'nosuch://x' })).rejects.toThrow('没有应用能打开')
    expect(backs()).toBe(pressed)
  })

  it('turns the phone, and tells the screen to where it does not follow', async () => {
    const { target, emulator, said, controls, videos } = make({ said: { 'Driver.getDisplayRotation': 0 } })
    const stream = await target.stream(listening().events)
    videos[0]?.show?.(JPEG(10, 20))
    stream.input({ type: 'rotate' })
    stream.input({ type: 'rotate' })
    await expect.poll(() => controls[0]?.asked, { timeout: 3_000 }).toContain('Driver.setDisplayRotation [1]')
    said['Driver.getDisplayRotation'] = 3
    stream.input({ type: 'rotate' })
    await expect.poll(() => emulator.ran).toEqual(['-instance P -rotation left', '-instance P -rotation right'])
  })

  it('quotes what an agent gives it', async () => {
    const { target, device } = make()
    await target.text('中文 $(reboot) \'x\'')
    expect(device.scripts.at(-1)).toBe('shell uitest uiInput text \'中文 $(reboot) \'\\\'\'x\'\\\'\'\'')
    await target.act({ type: 'openUrl', url: 'https://x.y/?a=\'`id`;reboot' })
    expect(device.scripts.at(-1)).toBe('shell aa start -A ohos.want.action.viewData -U \'https://x.y/?a=\'\\\'\'`id`;reboot\'')
    await expect(target.act({ type: 'openUrl', url: '-b com.x' })).rejects.toThrow('协议')
    for (const app of ['com.x;reboot', '-n', 'settings', 'com.x/$(id)', 'com.x y']) {
      for (const type of ['launch', 'terminate', 'logs'] as const) await expect(target.act({ type, app })).rejects.toThrow('包名')
    }
    await expect(target.act({ type: 'install', path: '-r.hap' })).rejects.toThrow('绝对路径')
    await expect(target.act({ type: 'install', path: '/etc/hosts' })).rejects.toThrow('.hap')
  })

  it('opens an app at its main ability, and says what did not work', async () => {
    const { target, device, dir } = make()
    const dump = `com.x.app:\n${JSON.stringify({ entryModuleName: 'entry', hapModuleInfos: [{ name: 'feature', mainAbility: 'Other' }, { name: 'entry', mainAbility: 'EntryAbility' }] })}\n`
    device.answers = [(script) => (script.includes('bm dump') ? dump : undefined)]
    await target.act({ type: 'launch', app: 'com.x.app' })
    expect(device.scripts.at(-1)).toBe('shell aa start -a EntryAbility -b com.x.app')
    device.answers = [(script) => script.includes('bm dump') ? 'error: failed to get information and the parameters may be wrong.\n' : script.includes('aa ') ? 'error: x\nError Code:1  Error Message:The specified ability does not exist\n' : script.startsWith('install') ? '[Info]App install path:/a.hap msg:error: failed to install bundle. code:9568320 error: no signature file. \nAppMod finish\n' : undefined]
    await expect(target.act({ type: 'launch', app: 'com.nope.app' })).rejects.toThrow('没有安装')
    await expect(target.act({ type: 'launch', app: 'com.x.app/Nope' })).rejects.toThrow('does not exist')
    await expect(target.act({ type: 'terminate', app: 'com.x.app' })).rejects.toThrow('does not exist')
    const file = path.join(dir, 'a b.hap')
    writeFileSync(file, '')
    await expect(target.act({ type: 'install', path: file })).rejects.toThrow('no signature file')
    await expect(target.act({ type: 'logs', app: 'com.x.app' })).rejects.toThrow('没有在运行')
    expect(mainAbility('{"hapModuleInfos":[{"name":"a","mainElementName":"A"}]}')).toBe('A')
    expect(parseBundle('com.x.app/EntryAbility')).toEqual({ bundle: 'com.x.app', ability: 'EntryAbility' })
  })
})
