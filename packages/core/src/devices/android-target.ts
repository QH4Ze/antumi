import { randomBytes } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { DeviceInput } from '@antumi/protocol'
import { commandFailure, deviceCommand, type AdbDevice } from './android-adb'
import { screenElements } from './android-screen-elements'
import type { DeviceElements, DeviceScreenStream, DeviceTarget, PlatformContext, StreamEvents } from './driver'
import { AvcConverter } from './h264'
import { connectScrcpy, type ConnectionEvents, type ScrcpyConnection } from './scrcpy-connection'
import {
  buttonMessage, ClipboardReader, isTypable, keyMessage, pasteMessage, resetVideoMessage, rotateMessage, scrollMessage, touchMessage, typeMessage, VideoReader,
  type Point, type Size, type TouchPhase
} from './scrcpy-protocol'

// One running Android emulator: its screen and input over scrcpy's server, the rest over adb.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
// Text put on the device comes back as if it had been copied there, within moments, and what is
// copied there may be told twice.
const ECHO_MS = 2_000
const PRESS_MS = 60
const LONG_PRESS_MS = 800
const SWIPE_MS = 300
const SWIPE_STEPS = 18
// A finger that rests before it lifts throws nothing: the screen stops where it was dragged.
const SWIPE_REST_MS = 120
// How long Android takes to follow the phone being turned.
const TURN_MS = 900
// Apps count whole pixels, so a trackpad's crumbs, in notches, are saved up to a few of those.
const SCROLL_CRUMB = 0.02
const INSTALL_TIMEOUT_MS = 180_000

export type Connect = (device: AdbDevice, server: string, options: { video: boolean; clipboard: boolean }, events: ConnectionEvents) => Promise<ScrcpyConnection>

type Controls = { connection: ScrcpyConnection; size: () => Size | null }

// The phone's own display as it is turned now (`cur=`). A mirrored one, as a stream makes, is listed
// beside it with a size of its own.
const DISPLAY_SIZE = 'dumpsys window displays | grep -E "mDisplayId=|cur="'

export function parseDisplaySize(text: string): Size | null {
  const own = text.split(/(?=mDisplayId=\d)/).find((part) => /^mDisplayId=0\b/.test(part) && /\bcur=/.test(part))
  const match = /\bcur=(\d+)x(\d+)/.exec(own ?? '')
  return match ? { width: Number(match[1]), height: Number(match[2]) } : null
}

// A package, or a package and one of its activities.
export function parseApp(app: string): { name: string; activity: string | null } {
  const match = /^([A-Za-z]\w*(?:\.\w+)+)(?:\/(\.?[A-Za-z][\w.$]*))?$/.exec(app)
  if (!match?.[1]) throw new Error(`「${app}」不是应用包名，应形如 com.example.app`)
  return { name: match[1], activity: match[2] ?? null }
}

const failed = (output: string) => /^(?:Error:|Exception|Failure).*$/im.exec(output)?.[0] ?? null

export class AndroidTarget implements DeviceTarget {
  private streaming: Controls | null = null
  // For acting while nobody watches: opened by the first action, gone once a stream takes over.
  private idle: Promise<Controls> | null = null
  private echoes: { text: string; until: number }[] = []
  private closed = false
  private turning: Promise<void> | null = null
  private crumbs = { dx: 0, dy: 0 }

  constructor(readonly id: string, readonly name: string, private readonly device: AdbDevice, private readonly server: string, private readonly context: PlatformContext, private readonly connect: Connect = connectScrcpy) {}

  async close(): Promise<void> {
    this.closed = true
    const { streaming } = this
    this.streaming = null
    await streaming?.connection.close()
    await this.closeIdle()
  }

  async stream(events: StreamEvents): Promise<DeviceScreenStream> {
    const video = new VideoReader()
    const converter = new AvcConverter()
    const clipboard = new ClipboardReader()
    let size: Size | null = null
    let codec: string | null = null
    let shown = ''
    const announce = () => {
      if (!size || !codec) return
      const screen = { ...size, codec }
      if (JSON.stringify(screen) === shown) return
      shown = JSON.stringify(screen)
      events.screen(screen)
    }
    const connection = await this.connect(this.device, this.server, { video: true, clipboard: this.context.settings.androidClipboard }, {
      video: (chunk) => {
        for (const event of video.push(chunk)) {
          if (event.type === 'size') {
            size = { width: event.width, height: event.height }
            continue
          }
          const unit = converter.push(event.data)
          if (unit.description) codec = unit.description.codec
          // A turned picture's size comes before its configuration, and is told together with it.
          announce()
          if (unit.description) events.frame('description', unit.description.data)
          if (unit.data) events.frame(unit.key ? 'key' : 'delta', unit.data)
        }
      },
      control: (chunk) => {
        for (const text of clipboard.push(chunk)) {
          if (!this.context.settings.androidClipboard || this.isEcho(text)) continue
          this.expectEcho(text)
          events.clipboard(text)
        }
      },
      ended: (message) => {
        if (this.streaming === controls) this.streaming = null
        events.ended(message)
      }
    })
    const controls: Controls = { connection, size: () => size }
    if (this.closed) {
      await connection.close()
      throw new Error('closed')
    }
    this.streaming = controls
    void this.closeIdle()
    return {
      input: (input) => {
        if (size) this.send(connection, input, size)
      },
      // Before the first picture the server has nothing to start over, and would end instead.
      requestKeyFrame: () => {
        if (codec) connection.send(resetVideoMessage())
      },
      stop: async () => {
        if (this.streaming === controls) this.streaming = null
        await connection.close()
      }
    }
  }

  async screenshot(): Promise<{ data: Uint8Array; mimeType: 'image/png' }> {
    const output = await this.device.binary('screencap -p')
    // A device with several displays says so before the picture.
    const start = output.indexOf(PNG)
    if (start < 0) throw new Error(output.toString('utf8').trim().slice(0, 300) || '截图失败')
    return { data: output.subarray(start), mimeType: 'image/png' }
  }

  async elements(): Promise<DeviceElements> {
    // A file of its own each time: a dump that failed would otherwise leave the last one to be read.
    const file = `/data/local/tmp/antumi-screen-${randomBytes(4).toString('hex')}.xml`
    const script = `uiautomator dump ${file} >&2; cat ${file} 2>/dev/null; rm -f ${file}; echo; ${DISPLAY_SIZE}`
    for (let attempt = 0; ; attempt += 1) {
      const output = await this.device.shell(script, { timeout: 30_000 })
      const size = parseDisplaySize(output)
      if (output.includes('<hierarchy') && size) return { ...size, elements: screenElements(output, size) }
      // It waits for a still screen, and gives up on one that keeps moving.
      if (attempt === 1) throw new Error('读不到界面元素（画面可能一直在动），可以改用截图')
    }
  }

  async tap(x: number, y: number, long: boolean): Promise<void> {
    const touch = await this.finger()
    touch('down', { x, y })
    await delay(long ? LONG_PRESS_MS : PRESS_MS)
    touch('up', { x, y })
  }

  async swipe(from: Point, to: Point): Promise<void> {
    const touch = await this.finger()
    touch('down', from)
    for (let step = 1; step <= SWIPE_STEPS; step += 1) {
      await delay(SWIPE_MS / SWIPE_STEPS)
      const part = step / SWIPE_STEPS
      touch('move', { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part })
    }
    await delay(SWIPE_REST_MS)
    touch('move', to)
    touch('up', to)
  }

  async text(text: string): Promise<void> {
    this.write((await this.controls()).connection, text)
  }

  async key(code: string): Promise<void> {
    const message = keyMessage(code)
    if (!message) throw new Error(`没有这个键：${code}`)
    ;(await this.controls()).connection.send(message)
  }

  async button(button: Parameters<DeviceTarget['button']>[0]): Promise<void> {
    (await this.controls()).connection.send(buttonMessage(button))
  }

  async act(action: Parameters<DeviceTarget['act']>[0]): Promise<string> {
    switch (action.type) {
      case 'install': return this.install(action.path)
      case 'launch': return this.launch(action.app)
      case 'terminate': {
        const { name } = parseApp(action.app)
        await this.device.shell(deviceCommand('am', 'force-stop', name))
        return `已结束 ${name}`
      }
      case 'openUrl': {
        if (!/^[a-z][a-z0-9+.-]*:/i.test(action.url)) throw new Error('链接要带协议，如 https:// 或应用自己的协议')
        const output = await this.device.shell(`${deviceCommand('am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', action.url)} 2>&1`)
        const problem = failed(output)
        if (problem) throw new Error(problem)
        return `已打开 ${action.url}`
      }
      case 'logs': return this.logs(action.lines ?? 100, action.app)
    }
  }

  private async install(file: string): Promise<string> {
    if (!path.isAbsolute(file)) throw new Error('要给安装包的绝对路径')
    if (path.extname(file).toLowerCase() !== '.apk') throw new Error('只能安装 .apk 文件')
    if (!await stat(file).then((info) => info.isFile(), () => false)) throw new Error(`没有这个文件：${file}`)
    try {
      // -t takes the builds Android Studio makes for testing.
      const output = await this.device.run(['install', '-r', '-t', file], { timeout: INSTALL_TIMEOUT_MS })
      if (/Failure/.test(output)) throw new Error(output.trim().slice(0, 500))
    } catch (error) {
      throw new Error(`安装失败：${commandFailure(error)}`, { cause: error })
    }
    return `已安装 ${path.basename(file)}`
  }

  private async launch(app: string): Promise<string> {
    const { name, activity } = parseApp(app)
    let component = activity ? `${name}/${activity}` : null
    if (!component) {
      const answer = await this.device.shell(deviceCommand('cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', name))
      component = answer.split(/\r?\n/).map((line) => line.trim()).find((line) => line.startsWith(`${name}/`)) ?? null
      if (!component) throw new Error(`没有安装 ${name}，或者它没有可以打开的界面`)
    }
    const output = await this.device.shell(`${deviceCommand('am', 'start', '-W', '-n', component)} 2>&1`, { timeout: 30_000 })
    const problem = failed(output)
    if (problem) throw new Error(problem)
    return `已打开 ${name}`
  }

  private async logs(lines: number, app?: string): Promise<string> {
    const only: string[] = []
    if (app) {
      const { name } = parseApp(app)
      const pid = (await this.device.shell(`${deviceCommand('pidof', '-s', name)} || true`)).trim()
      if (!/^\d+$/.test(pid)) throw new Error(`${name} 没有在运行`)
      only.push(`--pid=${pid}`)
    }
    return (await this.device.shell(deviceCommand('logcat', '-d', '-v', 'time', '-t', String(lines), ...only))).trim() || '（没有日志）'
  }

  private send(connection: ScrcpyConnection, input: DeviceInput, size: Size): void {
    switch (input.type) {
      case 'touch': return connection.send(touchMessage(input.phase, input, size))
      case 'scroll': {
        const dx = this.crumbs.dx + input.dx
        const dy = this.crumbs.dy + input.dy
        const enough = Math.abs(dx) >= SCROLL_CRUMB || Math.abs(dy) >= SCROLL_CRUMB
        this.crumbs = enough ? { dx: 0, dy: 0 } : { dx, dy }
        if (enough) connection.send(scrollMessage(input, dx, dy, size))
        return
      }
      case 'text': return this.write(connection, input.text)
      case 'key': {
        const message = keyMessage(input.code)
        if (message) connection.send(message)
        return
      }
      case 'button': return connection.send(buttonMessage(input.button))
      case 'rotate':
        this.turning ??= this.rotate(connection).catch(() => {}).finally(() => { this.turning = null })
        return
    }
  }

  // One key pressed in the panel is a key on the device too. Longer text is pasted: a keyboard
  // there set to another language would make something else of the keys.
  private write(connection: ScrcpyConnection, text: string): void {
    if (text.length === 1 && isTypable(text)) return connection.send(typeMessage(text))
    this.expectEcho(text)
    connection.send(pasteMessage(text))
  }

  private expectEcho(text: string): void {
    const now = Date.now()
    this.echoes = [...this.echoes.filter((echo) => echo.until > now), { text, until: now + ECHO_MS }]
  }

  // With auto-rotate on Android follows how the phone is held, and would turn straight back from
  // anything else: the emulator itself is turned, a quarter at a time, to where the picture's shape
  // changes. Phones skip upside down.
  private async rotate(connection: ScrcpyConnection): Promise<void> {
    const look = 'dumpsys window displays | grep -m 1 -o "mCurrentRotation=[A-Z_0-9]*"'
    const held = async () => Number(/ROTATION_(\d+)/.exec(await this.device.shell(look))?.[1] ?? 0)
    if ((await this.device.shell('settings get system accelerometer_rotation')).trim() !== '1') return connection.send(rotateMessage())
    const turn = () => this.device.run(['emu', 'rotate'])
    const before = await held()
    // 0, 270, 180, 90 and round again.
    for (let turns = before === 270 ? 3 : before === 180 ? 2 : 1; turns > 0; turns -= 1) await turn()
    await delay(TURN_MS)
    // It was held otherwise than it showed, as with an app that keeps upright.
    if (await held() === before) await turn()
  }

  private isEcho(text: string): boolean {
    return this.echoes.some((echo) => echo.text === text && echo.until > Date.now())
  }

  private async finger(): Promise<(phase: TouchPhase, point: Point) => void> {
    const { connection, size } = await this.controls()
    // Without a picture the server takes the display's own pixels.
    const screen = size() ?? parseDisplaySize(await this.device.shell(DISPLAY_SIZE))
    if (!screen) throw new Error('读不到屏幕尺寸')
    return (phase, point) => connection.send(touchMessage(phase, point, screen))
  }

  private controls(): Promise<Controls> {
    if (this.closed) return Promise.reject(new Error('closed'))
    if (this.streaming) return Promise.resolve(this.streaming)
    if (!this.idle) {
      const opening: Promise<Controls> = this.connect(this.device, this.server, { video: false, clipboard: false }, {
        video: () => {},
        control: () => {},
        ended: () => {
          if (this.idle === opening) this.idle = null
        }
      }).then((connection) => ({ connection, size: () => null }))
      this.idle = opening
      opening.catch(() => {
        if (this.idle === opening) this.idle = null
      })
    }
    return this.idle
  }

  private async closeIdle(): Promise<void> {
    const { idle } = this
    this.idle = null
    await idle?.then(({ connection }) => connection.close(), () => {})
  }
}
