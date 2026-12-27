import { randomBytes } from 'node:crypto'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { DeviceInput } from '@antumi/protocol'
import { commandFailure, deviceCommand } from './android-adb'
import type { DeviceElements, DeviceScreenStream, DeviceTarget, PlatformContext, StreamEvents } from './driver'
import { startAgent } from './harmony-agent'
import type { EmulatorTool } from './harmony-deveco'
import { toolProblem, type HdcDevice } from './harmony-hdc'
import { BUTTON_KEYS, RECENTS, commandHands, InputQueue, keyCode, serviceHands, writeText, type Finger, type Hands, type Pixel } from './harmony-input'
import { layoutTree, screenElements } from './harmony-screen-elements'
import { forwardToService, jpegSize, type UitestConnection } from './harmony-uitest'
import { WheelFinger } from './harmony-wheel'

// One running HarmonyOS emulator: its screen and touches through its test service (uitest), the
// rest over hdc. Where that service cannot be had, screenshots and commands stand in, slowly.

type Size = { width: number; height: number }
type Point = { x: number; y: number }

// The picture's longer side at most. The service takes a scale below 1 only.
const LONGER_SIDE = 1_920
const WHOLE = 0.99999
const PRESS_MS = 60
const LONG_PRESS_MS = 800
const SWIPE_MS = 300
const SWIPE_STEPS = 18
// A finger that rests before it lifts throws nothing: the screen stops where it was dragged.
const SWIPE_REST_MS = 120
// How long the system takes to follow the phone being turned.
const TURN_MS = 900
// Layouts are read in no time, before the screen has answered what was just done to it.
const SETTLE = { firstMs: 350, againMs: 200, mostMs: 2_500 }
// What was opened may take seconds to come to the front; until then the last screen stands still.
const ARRIVE_MS = 5_000
const NOTICE = { id: 'AppSelectorExtensionAbility', comesMs: 1_000, goesMs: 2_500 }
const LOCKING_MS = 1_000
// Home, the lock screen and the system's own dialogs.
const SYSTEM_BUNDLE = 'com.ohos.sceneboard'
const REVIVALS = 3
const REVIVE_MS = 1_000
const SNAPSHOT_MS = 200
const INSTALL_TIMEOUT_MS = 180_000

export type Service = { control: UitestConnection; connect(): Promise<UitestConnection>; close(): Promise<void> }
export type OpenService = (device: HdcDevice, jar: string, dir: string) => Promise<Service>

export const openService: OpenService = async (device, jar, dir) => {
  const forward = await forwardToService(device, await startAgent(device, jar, dir))
  try {
    const control = await forward.connect()
    return {
      control, connect: () => forward.connect(),
      close: async () => {
        control.close()
        await forward.remove()
      }
    }
  } catch (error) {
    await forward.remove()
    throw error
  }
}

// A bundle, or a bundle and one of its abilities.
export function parseBundle(app: string): { bundle: string; ability: string | null } {
  const match = /^([A-Za-z]\w*(?:\.\w+)+)(?:\/([A-Za-z_][\w.]*))?$/.exec(app)
  if (!match?.[1]) throw new Error(`「${app}」不是应用包名，应形如 com.example.app`)
  return { bundle: match[1], ability: match[2] ?? null }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

// What `bm dump -n` says an app opens with: its entry module's main ability.
export function mainAbility(dump: string): string | null {
  const start = dump.indexOf('{')
  if (start < 0) return null
  const about: unknown = JSON.parse(dump.slice(start))
  if (!isRecord(about) || !Array.isArray(about.hapModuleInfos)) return null
  const modules = about.hapModuleInfos.filter(isRecord)
  const entry = modules.find(({ name }) => name === about.entryModuleName)
  for (const module of entry ? [entry, ...modules] : modules) {
    const name = module.mainAbility || module.mainElementName
    if (typeof name === 'string' && name) return name
  }
  return null
}

type Front = { text: string; apps: string[] }

const frontOf = (layout: unknown): Front => {
  const text = JSON.stringify(layout)
  const apps = [...text.matchAll(/"bundleName":"([^"]+)"/g)].flatMap(([, name]) => (name && name !== SYSTEM_BUNDLE ? [name] : []))
  return { text, apps }
}

const sizeIn = (output: string): Size | null => {
  const match = /width:?\s*(\d+)\D+height:?\s*(\d+)/.exec(output)
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

// The screen a picture shows: the one measured, either way up, or since folded or unfolded another,
// as near as the picture's own rounding tells.
function screenOf(picture: Size, scale: number, measured: Size): Size {
  const across = { width: measured.height, height: measured.width }
  const near = [measured, across].find((size) => Math.abs(size.width * scale - picture.width) < 2 && Math.abs(size.height * scale - picture.height) < 2)
  return near ?? { width: Math.round(picture.width / scale), height: Math.round(picture.height / scale) }
}

const pixel = (point: Point, { width, height }: Size): Pixel => ({
  x: Math.min(width - 1, Math.round(point.x * width)), y: Math.min(height - 1, Math.round(point.y * height))
})

export type HarmonyTargetOptions = {
  id: string
  // The instance's, which is what its emulator is told apart by.
  name: string
  device: HdcDevice
  emulator: EmulatorTool
  // DevEco Studio's screen mirroring, which has what the test service needs; null without it.
  mirroring: string | null
  context: PlatformContext
  open?: OpenService
  reviveMs?: number
}

export class HarmonyTarget implements DeviceTarget {
  readonly id: string
  readonly name: string
  private readonly device: HdcDevice
  private opened: Promise<Service | null> | null = null
  private current: Service | null = null
  private worked = false
  private closed = false
  private readonly queue = new InputQueue()
  private readonly wheel: WheelFinger
  private finger: Pixel | null = null
  private turned: boolean | null = null
  private turning = false
  private lastAct = -Infinity
  // Whether what was opened last is what the screen shows.
  private arrived: ((front: Front) => boolean) | null = null
  // Of the stream, for what the panel sends: in the screen's own pixels.
  private screen: Size | null = null
  private stopStream: (() => Promise<void>) | null = null

  constructor(private readonly options: HarmonyTargetOptions) {
    this.id = options.id
    this.name = options.name
    this.device = options.device
    this.wheel = new WheelFinger((finger, at) => void this.touch(finger, at).catch(() => {}))
  }

  async close(): Promise<void> {
    this.closed = true
    await this.stopStream?.()
    const { opened } = this
    this.opened = null
    await (await opened)?.close()
  }

  async stream(events: StreamEvents): Promise<DeviceScreenStream> {
    let stopped = false
    let shown = ''
    const show = (jpeg: Uint8Array, scale: number, measured: Size | null) => {
      const size = jpegSize(jpeg)
      if (stopped || !size) return
      this.screen = measured ? screenOf(size, scale, measured) : size
      const text = `${size.width}x${size.height}`
      if (text !== shown) events.screen({ ...size, codec: 'jpeg' })
      shown = text
      events.frame('jpeg', jpeg)
    }
    const end = async (message: string | null) => {
      if (stopped) return
      await stop()
      events.ended(message)
    }
    let halt = () => {}
    const stop = async () => {
      if (stopped) return
      stopped = true
      this.wheel.lift()
      if (this.finger) void this.touch('up', this.finger).catch(() => {})
      if (this.stopStream === stop) this.stopStream = null
      halt()
    }
    const start = async (): Promise<boolean> => {
      const service = await this.service()
      if (!service || stopped) return false
      const measured = await this.displaySize()
      const scale = Math.min(WHOLE, LONGER_SIDE / Math.max(measured.width, measured.height))
      const connection = await service.connect()
      halt = () => connection.close()
      try {
        if (stopped) throw new Error('stopped')
        await connection.capture(scale, (jpeg) => show(jpeg, scale, measured))
      } catch (error) {
        halt()
        throw error
      }
      // A computer under load may drop hdc's connection, which comes back by itself.
      connection.ended = () => {
        if (!stopped) void revive()
      }
      return connection.open
    }
    const revive = async () => {
      for (let attempt = 0; attempt < REVIVALS && !stopped; attempt += 1) {
        await delay(this.options.reviveMs ?? REVIVE_MS)
        if (await start().catch(() => false)) return
      }
      await end('模拟器的画面中断了')
    }

    // One that has gone dark by itself has nothing to show.
    await this.device.shell('power-shell wakeup').catch(() => {})
    this.stopStream = stop
    const mirrored = await start().catch((error: unknown) => {
      this.options.context.log(`HarmonyOS screen of ${this.name}: ${commandFailure(error)}`)
      return false
    })
    if (this.closed) throw new Error('closed')
    if (!mirrored) void this.watchSnapshots(() => stopped, (jpeg) => show(jpeg, 1, null), end)
    return {
      input: (input) => {
        if (this.screen) this.input(input, this.screen)
      },
      requestKeyFrame: () => {},
      stop
    }
  }

  async screenshot(): Promise<{ data: Uint8Array; mimeType: 'image/jpeg' }> {
    const name = `antumi-${randomBytes(4).toString('hex')}.jpeg`
    const remote = `/data/local/tmp/${name}`
    const dir = path.join(this.options.context.dir, 'harmony')
    const local = path.join(dir, name)
    await mkdir(dir, { recursive: true })
    try {
      const said = await this.device.shell(`snapshot_display -f ${remote}`)
      if (!/success/i.test(said)) throw new Error(said.trim().slice(0, 300) || '截图失败')
      await this.device.run(['file', 'recv', remote, local])
      return { data: await readFile(local), mimeType: 'image/jpeg' }
    } finally {
      void this.device.shell(`rm -f ${remote}`).catch(() => {})
      await rm(local, { force: true })
    }
  }

  async elements(): Promise<DeviceElements> {
    const since = () => Date.now() - this.lastAct
    if (since() < SETTLE.firstMs) await delay(SETTLE.firstMs - since())
    let layout = await this.layout()
    let front = frontOf(layout)
    const { arrived } = this
    // Until it stops changing.
    while (since() < (arrived ? ARRIVE_MS : SETTLE.mostMs)) {
      await delay(SETTLE.againMs)
      layout = await this.layout()
      const again = frontOf(layout)
      const still = again.text === front.text
      front = again
      if (still && (!arrived || arrived(front))) break
    }
    this.arrived = null
    const root = layoutTree(layout)
    if (!root) throw new Error('读不到界面元素，可以改用截图')
    const size = await this.displaySize()
    return { ...size, elements: screenElements(root, size) }
  }

  async tap(x: number, y: number, long: boolean): Promise<void> {
    const at = pixel({ x, y }, await this.displaySize())
    await this.acting(async (touch) => {
      await touch('down', at)
      await delay(long ? LONG_PRESS_MS : PRESS_MS)
      await touch('up', at)
    })
  }

  async swipe(from: Point, to: Point): Promise<void> {
    const size = await this.displaySize()
    await this.acting(async (touch) => {
      await touch('down', pixel(from, size))
      for (let step = 1; step <= SWIPE_STEPS; step += 1) {
        const part = step / SWIPE_STEPS
        await Promise.all([delay(SWIPE_MS / SWIPE_STEPS), touch('move', pixel({ x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }, size))])
      }
      await delay(SWIPE_REST_MS)
      await touch('move', pixel(to, size))
      await touch('up', pixel(to, size))
    })
  }

  async text(text: string): Promise<void> {
    await this.queue.text(text, (joined) => writeText(this.device, joined))
    this.lastAct = Date.now()
  }

  async key(code: string): Promise<void> {
    const key = keyCode(code)
    if (key === null) throw new Error(`没有这个键：${code}`)
    await this.press(key)
  }

  async button(button: Parameters<DeviceTarget['button']>[0]): Promise<void> {
    if (button !== 'recents') return this.press(BUTTON_KEYS[button])
    await this.queue.push(async () => void await this.device.shell(RECENTS))
    this.lastAct = Date.now()
  }

  async act(action: Parameters<DeviceTarget['act']>[0]): Promise<string> {
    switch (action.type) {
      case 'install': return this.install(action.path)
      case 'launch': return this.launch(action.app)
      case 'terminate': {
        const { bundle } = parseBundle(action.app)
        this.check(await this.device.shell(deviceCommand('aa', 'force-stop', bundle)))
        return `已结束 ${bundle}`
      }
      case 'openUrl': {
        if (!/^[a-z][a-z0-9+.-]*:/i.test(action.url)) throw new Error('链接要带协议，如 https:// 或应用自己的协议')
        const before = frontOf(await this.layout().catch(() => null)).text
        const viewed = toolProblem(await this.start(['-A', 'ohos.want.action.viewData', '-U', action.url]))
        if (viewed) {
          await this.closeNotice(viewed)
          // An app's own scheme may be declared without that action.
          const plain = toolProblem(await this.start(['-U', action.url]))
          if (plain) {
            await this.closeNotice(plain)
            throw new Error(`没有应用能打开这个链接：${viewed}`)
          }
        }
        this.lastAct = Date.now()
        this.arrived = ({ text, apps }) => apps.length > 0 && text !== before
        return `已打开 ${action.url}`
      }
      case 'logs': return this.logs(action.lines ?? 100, action.app)
    }
  }

  private check(output: string): void {
    const problem = toolProblem(output)
    if (problem) throw new Error(problem)
  }

  // A screen that has gone dark is woken; one just then locking itself refuses for a moment.
  private async start(args: string[]): Promise<string> {
    await this.device.shell('power-shell wakeup').catch(() => {})
    const start = () => this.device.shell(deviceCommand('aa', 'start', ...args), { timeout: 30_000 })
    const said = await start()
    if (!/screen is locked/i.test(said)) return said
    await delay(LOCKING_MS)
    return start()
  }

  // Where no app takes a link the system says so in a dialog, which would cover what comes next.
  private async closeNotice(problem: string): Promise<void> {
    if (!/implicit launch/i.test(problem)) return
    const from = Date.now()
    for (let seen = false; Date.now() - from < (seen ? NOTICE.goesMs : NOTICE.comesMs); await delay(SETTLE.againMs)) {
      // Going back while it is still coming up does nothing.
      if (frontOf(await this.layout().catch(() => null)).text.includes(NOTICE.id)) {
        seen = true
        await this.press(BUTTON_KEYS.back)
      } else if (seen) return
    }
  }

  private async install(file: string): Promise<string> {
    if (!path.isAbsolute(file)) throw new Error('要给安装包的绝对路径')
    if (!/\.(?:hap|app)$/i.test(file)) throw new Error('只能安装 .hap 或 .app 文件')
    if (!await stat(file).then((info) => info.isFile(), () => false)) throw new Error(`没有这个文件：${file}`)
    const output = await this.device.run(['install', '-r', file], { timeout: INSTALL_TIMEOUT_MS }).catch((error: unknown) => { throw new Error(`安装失败：${commandFailure(error)}`, { cause: error }) })
    // It names the file, then what came of it.
    if (!/msg:\s*install bundle successfully/i.test(output)) throw new Error(`安装失败：${(/msg:\s*([\s\S]*?)\s*(?:AppMod finish|$)/.exec(output)?.[1] || output).trim().slice(0, 500)}`)
    return `已安装 ${path.basename(file)}`
  }

  private async launch(app: string): Promise<string> {
    const { bundle, ability } = parseBundle(app)
    const main = ability ?? mainAbility(await this.device.shell(deviceCommand('bm', 'dump', '-n', bundle)))
    if (!main) throw new Error(`没有安装 ${bundle}，或者它没有可以打开的界面`)
    this.check(await this.start(['-a', main, '-b', bundle]))
    this.lastAct = Date.now()
    this.arrived = ({ apps }) => apps.includes(bundle)
    return `已打开 ${bundle}`
  }

  private async logs(lines: number, app?: string): Promise<string> {
    const only: string[] = []
    if (app) {
      const { bundle } = parseBundle(app)
      const pids = (await this.device.shell(deviceCommand('pidof', bundle))).match(/\d+/g)
      if (!pids) throw new Error(`${bundle} 没有在运行`)
      only.push('-P', pids.slice(0, 5).join(','))
    }
    return (await this.device.shell(deviceCommand('hilog', '-z', String(lines), ...only))).trim() || '（没有日志）'
  }

  private input(input: DeviceInput, screen: Size): void {
    const ignore = () => {}
    switch (input.type) {
      case 'touch': {
        const at = pixel(input, screen)
        if (input.phase === 'down') {
          this.wheel.lift()
          void this.touch('down', at).catch(ignore)
        } else if (!this.finger) return
        else if (input.phase === 'cancel') {
          // There is no taking a touch back; one that has moved is no tap.
          const aside = { x: at.x, y: at.y > screen.height / 2 ? at.y - Math.round(screen.height * 0.05) : at.y + Math.round(screen.height * 0.05) }
          void this.touch('move', aside).catch(ignore)
          void this.touch('up', aside).catch(ignore)
        } else void this.touch(input.phase, at).catch(ignore)
        return
      }
      case 'scroll': {
        if (!this.finger || this.wheel.active) this.wheel.scroll(input, screen)
        return
      }
      case 'text': return void this.text(input.text).catch(ignore)
      case 'key': return void this.key(input.code).catch(ignore)
      case 'button': return void this.button(input.button).catch(ignore)
      case 'rotate': return void this.rotate().catch(ignore)
    }
  }

  // The phone itself is turned, and the system follows as far as the app in front lets it. With
  // its rotation locked the screen is told to turn.
  private async rotate(): Promise<void> {
    if (this.turning) return
    this.turning = true
    try {
      const held = async () => Number(await (await this.service())?.control.driver('getDisplayRotation', []) ?? 0)
      const before = await held()
      const turned = !(this.turned ?? before !== 0)
      this.turned = turned
      await this.options.emulator.run(['-instance', this.name, '-rotation', turned ? 'left' : 'right'])
      await delay(TURN_MS)
      if (await held() === before) await (await this.service())?.control.driver('setDisplayRotation', [turned ? 1 : 0])
    } finally {
      this.turning = false
    }
  }

  private async press(code: number): Promise<void> {
    await this.queue.push(async () => (await this.hands()).key(code))
    this.lastAct = Date.now()
  }

  private touch(finger: Finger, at: Pixel): Promise<void> {
    const from = this.finger ?? at
    this.finger = finger === 'up' ? null : at
    if (finger === 'move') return this.queue.move(at, async (last) => (await this.hands()).touch('move', last, from))
    return this.queue.push(async () => (await this.hands()).touch(finger, at, from))
  }

  // A whole gesture, with nothing else in between.
  private async acting(gesture: (touch: (finger: Finger, at: Pixel) => Promise<void>) => Promise<void>): Promise<void> {
    await this.queue.push(async () => {
      const hands = await this.hands()
      let last: Pixel | null = null
      await gesture(async (finger, at) => {
        const from = last ?? at
        last = at
        await hands.touch(finger, at, from)
      })
    })
    this.lastAct = Date.now()
  }

  private async hands(): Promise<Hands> {
    const service = await this.service()
    return service ? serviceHands(service.control) : commandHands(this.device)
  }

  private async displaySize(): Promise<Size> {
    const service = await this.service()
    if (service) {
      const size = await service.control.driver('getDisplaySize', [])
      if (isRecord(size) && typeof size.x === 'number' && typeof size.y === 'number') return { width: size.x, height: size.y }
    }
    const size = sizeIn(await this.device.shell('snapshot_display -f /data/local/tmp/antumi-size.jpeg; rm -f /data/local/tmp/antumi-size.jpeg'))
    if (!size) throw new Error('读不到屏幕尺寸')
    return size
  }

  private async layout(): Promise<unknown> {
    const service = await this.service()
    if (service) return service.control.layout()
    const file = `/data/local/tmp/antumi-layout-${randomBytes(4).toString('hex')}.json`
    const output = await this.device.shell(`uitest dumpLayout -p ${file} >/dev/null; cat ${file}; rm -f ${file}`)
    return JSON.parse(output.slice(output.indexOf('{')))
  }

  // Null where it cannot be had. One that has worked and was lost is opened again.
  private service(): Promise<Service | null> {
    const { mirroring, open = openService, context } = this.options
    if (this.closed) return Promise.reject(new Error('closed'))
    if (!mirroring) return Promise.resolve(null)
    if (this.opened && this.current?.control.open !== false) return this.opened
    const before = this.current
    this.current = null
    this.opened = (async () => {
      await before?.close()
      try {
        this.current = await open(this.device, mirroring, context.dir)
        this.worked = true
        return this.current
      } catch (error) {
        context.log(`HarmonyOS test service of ${this.name}: ${commandFailure(error)}`)
        if (this.worked) this.opened = null
        return null
      }
    })()
    return this.opened
  }

  private async watchSnapshots(over: () => boolean, show: (jpeg: Uint8Array) => void, end: (message: string) => Promise<void>): Promise<void> {
    let last = Buffer.alloc(0)
    for (let failures = 0; !over();) {
      const next = delay(SNAPSHOT_MS)
      try {
        const data = Buffer.from((await this.screenshot()).data)
        if (!last.equals(data)) show(data)
        last = data
        failures = 0
      } catch {
        if (++failures === 3) return end('模拟器的画面中断了')
      }
      await next
    }
  }
}
