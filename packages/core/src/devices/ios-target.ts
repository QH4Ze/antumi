import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { DeviceButton, DeviceInput } from '@antumi/protocol'
import type { DeviceElements, DeviceScreenStream, DeviceTarget, StreamEvents } from './driver'
import { codecOf } from './h264'
import { screenElements } from './ios-screen-elements'
import type { Pasting } from './ios-pasting'
import type { ServeSim, Video } from './ios-serve-sim'
import { edgeMessage, homeMessage, keyMessages, orientationMessage, scrollMessage, shownSize, touchMessage, typeMessages, type Point } from './ios-stream-protocol'
import type { Simctl } from './ios-xcode'

// One running simulator: its screen, input and elements over serve-sim, the rest over simctl.

const PRESS_MS = 60
const LONG_PRESS_MS = 800
const SWIPE_MS = 300
const SWIPE_STEPS = 18
// A finger that rests before it lifts throws nothing: the screen stops where it was dragged.
const SWIPE_REST_MS = 120
const RECENTS_FROM = 0.995
// Of a screen's length, or of its shorter side when it lies.
const RECENTS_TO = { upright: 0.85, lying: 0.77 } as const
const RECENTS_REST_MS = 600
const INSTALL_TIMEOUT_MS = 180_000
// From an action to the screen it leads to, which what it is read after has slid in.
const FOLLOW_MS = 500
const OPEN_MS = 1_200
// For an app to come to the front, the first start of a large one included.
const FRONT_TIMEOUT_MS = 10_000
const ELEMENTS_TRIES = 5
const ELEMENTS_AGAIN_MS = 500
const LAUNCH_TIMEOUT_MS = 60_000
const LOGS_TIMEOUT_MS = 60_000

function bundleId(app: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/.test(app)) throw new Error(`「${app}」不是应用的 Bundle ID，应形如 com.example.app`)
  return app
}

const quoted = (text: string) => `"${text.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

export type IosTargetParts = {
  simctl: Pick<Simctl, 'run'>
  pasting: Pick<Pasting, 'into' | 'close'>
  start(): Promise<ServeSim>
  // The target is done with it; not `sound` when its last picture never came.
  done(serveSim: ServeSim, sound: boolean): Promise<void>
}

export class IosTarget implements DeviceTarget {
  private serving: Promise<ServeSim> | null = null
  private watching: { events: StreamEvents; video: Video | null } | null = null
  private pasting: Promise<void> | null = null
  private sound = true
  // Where the panel holds a finger down.
  private touching: Point | null = null
  private closed = false

  constructor(readonly id: string, readonly name: string, private readonly udid: string, private readonly parts: IosTargetParts) {}

  // Started before the screen is asked for, which waits less long than this may take.
  async ready(): Promise<void> {
    await this.serve()
  }

  async close(): Promise<void> {
    this.closed = true
    const { serving } = this
    this.watching?.video?.stop()
    this.watching = null
    this.serving = null
    await this.parts.pasting.close()
    await serving?.then((serveSim) => this.parts.done(serveSim, this.sound), () => {})
  }

  async stream(events: StreamEvents): Promise<DeviceScreenStream> {
    const serveSim = await this.serve()
    const watching: NonNullable<IosTarget['watching']> = { events, video: null }
    let codec: string | null = null
    let shown = ''
    this.sound = false
    const announce = () => {
      if (!codec) return
      const config = serveSim.config()
      const screen = { ...shownSize(config), codec, ...(config.turn ? { turn: config.turn } : {}) }
      if (JSON.stringify(screen) === shown) return
      shown = JSON.stringify(screen)
      events.screen(screen)
    }
    // Every connection starts with a key frame, so one is had by connecting again.
    const connect = () => {
      watching.video?.stop()
      watching.video = serveSim.video((kind, data) => {
        if (this.watching !== watching) return
        if (kind === 'description') {
          codec = codecOf(data)
          announce()
        }
        this.sound = true
        events.frame(kind, data)
      })
    }
    this.watching = watching
    serveSim.onConfig = announce
    connect()
    return {
      input: (input) => this.input(serveSim, input),
      requestKeyFrame: () => {
        // The first one is on its way.
        if (codec && this.watching === watching) connect()
      },
      stop: async () => {
        watching.video?.stop()
        if (this.watching !== watching) return
        this.watching = null
        if (this.touching) this.input(serveSim, { type: 'touch', phase: 'up', ...this.touching })
        serveSim.onConfig = null
      }
    }
  }

  async screenshot(): Promise<{ data: Uint8Array; mimeType: 'image/jpeg' }> {
    // It writes to a file only. A PNG of a phone's photos runs to more than an agent may be sent.
    const dir = await mkdtemp(path.join(tmpdir(), 'antumi-screenshot-'))
    try {
      const file = path.join(dir, 'screen.jpg')
      await this.parts.simctl.run(['io', this.udid, 'screenshot', '--type=jpeg', file])
      return { data: await readFile(file), mimeType: 'image/jpeg' }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  async elements(): Promise<DeviceElements> {
    const serveSim = await this.serve()
    // An app just started answers none at first.
    const read = async (tries: number): Promise<unknown> => {
      try {
        return await serveSim.elements()
      } catch (error) {
        if (tries <= 1 || this.closed) throw new Error('读不到界面元素，可以改用截图', { cause: error })
        await delay(ELEMENTS_AGAIN_MS)
        return read(tries - 1)
      }
    }
    const tree = await read(ELEMENTS_TRIES)
    // The picture is as large as the screenshot, and turned as it is once they are read.
    return screenElements(tree, shownSize(serveSim.config()))
  }

  async tap(x: number, y: number, long: boolean): Promise<void> {
    const serveSim = await this.serve()
    const { turn } = serveSim.config()
    serveSim.send([touchMessage('down', { x, y }, turn)])
    await delay(long ? LONG_PRESS_MS : PRESS_MS)
    serveSim.send([touchMessage('up', { x, y }, turn)])
    await serveSim.settle()
    await delay(FOLLOW_MS)
  }

  async swipe(from: Point, to: Point): Promise<void> {
    const serveSim = await this.serve()
    const { turn } = serveSim.config()
    serveSim.send([touchMessage('down', from, turn)])
    for (let step = 1; step <= SWIPE_STEPS; step += 1) {
      await delay(SWIPE_MS / SWIPE_STEPS)
      const part = step / SWIPE_STEPS
      serveSim.send([touchMessage('move', { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }, turn)])
    }
    await delay(SWIPE_REST_MS)
    serveSim.send([touchMessage('move', to, turn), touchMessage('up', to, turn)])
    await serveSim.settle()
    await delay(FOLLOW_MS)
  }

  async text(text: string): Promise<void> {
    // Even one letter: a keyboard set to another language would make something else of the key.
    const serveSim = await this.serve()
    await this.paste(serveSim, text)
    await serveSim.settle()
    await delay(FOLLOW_MS)
  }

  async key(code: string): Promise<void> {
    const messages = keyMessages(code)
    if (!messages) throw new Error(`没有这个键：${code}`)
    const serveSim = await this.serve()
    serveSim.send(messages)
    await serveSim.settle()
    await delay(FOLLOW_MS)
  }

  async button(button: Parameters<DeviceTarget['button']>[0]): Promise<void> {
    if (button !== 'home' && button !== 'recents') throw new Error('iOS 模拟器没有这个键')
    const serveSim = await this.serve()
    await this.press(serveSim, button)
    await serveSim.settle()
    await delay(OPEN_MS)
  }

  async act(action: Parameters<DeviceTarget['act']>[0]): Promise<string> {
    switch (action.type) {
      case 'install': return this.install(action.path)
      case 'launch':
        await this.parts.simctl.run(['launch', this.udid, bundleId(action.app)], { timeout: LAUNCH_TIMEOUT_MS })
        await this.inFront(action.app)
        await delay(OPEN_MS)
        return `已打开 ${action.app}`
      case 'terminate':
        await this.parts.simctl.run(['terminate', this.udid, bundleId(action.app)])
        return `已结束 ${action.app}`
      case 'openUrl':
        if (!/^[a-z][a-z0-9+.-]*:/i.test(action.url)) throw new Error('链接要带协议，如 https:// 或应用自己的协议')
        await this.parts.simctl.run(['openurl', this.udid, action.url], { timeout: LAUNCH_TIMEOUT_MS })
        await delay(OPEN_MS)
        return `已打开 ${action.url}`
      case 'logs': return this.logs(action.lines ?? 100, action.app)
    }
  }

  private async install(file: string): Promise<string> {
    if (!path.isAbsolute(file)) throw new Error('要给安装包的绝对路径')
    const kind = path.extname(file).toLowerCase()
    if (kind !== '.app' && kind !== '.ipa') throw new Error('只能安装为模拟器构建的 .app 或 .ipa')
    if (!await stat(file).then((info) => info.isDirectory() === (kind === '.app'), () => false)) throw new Error(`没有这个安装包：${file}`)
    await this.parts.simctl.run(['install', this.udid, file], { timeout: INSTALL_TIMEOUT_MS }).catch((error: Error) => {
      throw new Error(`安装失败：${error.message}`, { cause: error })
    })
    return `已安装 ${path.basename(file)}`
  }

  // The system writes thousands of lines a minute, so without an app only the last one is read.
  private async logs(lines: number, app?: string): Promise<string> {
    const only: string[] = []
    if (app) {
      const folder = (await this.parts.simctl.run(['get_app_container', this.udid, bundleId(app), 'app']).catch(() => '')).trim()
      if (!folder) throw new Error(`没有安装 ${app}`)
      only.push('--predicate', `processImagePath BEGINSWITH ${quoted(`${folder}/`)}`)
    }
    const output = await this.parts.simctl.run(['spawn', this.udid, 'log', 'show', '--style', 'compact', '--last', app ? '10m' : '1m', ...only], { timeout: LOGS_TIMEOUT_MS })
    // The first line names the columns.
    return output.trimEnd().split('\n').slice(1).slice(-lines).join('\n') || '（没有日志）'
  }

  private async inFront(app: string): Promise<void> {
    const serveSim = await this.serve()
    for (const start = Date.now(); Date.now() - start < FRONT_TIMEOUT_MS; await delay(200)) {
      if (await serveSim.foreground() === app) return
    }
  }

  private input(serveSim: ServeSim, input: DeviceInput): void {
    // What comes after a pasted text stays after it.
    if (this.pasting) return void this.pasting.then(() => this.input(serveSim, input))
    const { turn, held } = serveSim.config()
    switch (input.type) {
      case 'touch':
        this.touching = input.phase === 'up' || input.phase === 'cancel' ? null : { x: input.x, y: input.y }
        return serveSim.send([touchMessage(input.phase, input, turn)])
      case 'scroll': return serveSim.send([scrollMessage(input, input.dx, input.dy, serveSim.config())])
      case 'text': {
        // One key pressed in the panel is a key on the phone too, whatever its keyboard makes of it.
        const typed = [...input.text].length === 1 ? typeMessages(input.text) : null
        return typed ? serveSim.send(typed) : void this.paste(serveSim, input.text).catch(() => {})
      }
      case 'key': return serveSim.send(keyMessages(input.code) ?? [])
      case 'button': return void this.press(serveSim, input.button)
      // Phones skip upside down.
      case 'rotate': return serveSim.send([orientationMessage(held.startsWith('portrait') ? 'landscape_left' : 'portrait')])
    }
  }

  // The recent apps come by a finger that rests a little above the bottom edge; no key brings them.
  private async press(serveSim: ServeSim, button: DeviceButton): Promise<void> {
    if (button === 'home') return serveSim.send([homeMessage()])
    if (button !== 'recents') return
    const { turn } = serveSim.config()
    const to = RECENTS_TO[turn === 90 || turn === 270 ? 'lying' : 'upright']
    serveSim.send([edgeMessage('down', RECENTS_FROM, turn)])
    for (let step = 1; step <= SWIPE_STEPS; step += 1) {
      await delay(SWIPE_MS / SWIPE_STEPS)
      serveSim.send([edgeMessage('move', RECENTS_FROM + (to - RECENTS_FROM) * step / SWIPE_STEPS, turn)])
    }
    await delay(RECENTS_REST_MS)
    serveSim.send([edgeMessage('move', to, turn), edgeMessage('up', to, turn)])
  }

  private async paste(serveSim: ServeSim, text: string): Promise<void> {
    while (this.pasting) await this.pasting
    const pasted = serveSim.foreground().then((app) => this.parts.pasting.into(app, () => serveSim.paste(text)))
    const over = pasted.catch(() => {}).then(() => { this.pasting = null })
    this.pasting = over
    return pasted
  }

  private serve(): Promise<ServeSim> {
    if (this.closed) return Promise.reject(new Error('closed'))
    if (!this.serving) {
      const serving = this.parts.start().then((serveSim) => {
        serveSim.onEnd = (message) => {
          if (this.serving === serving) this.serving = null
          const { watching } = this
          this.watching = null
          watching?.events.ended(message)
        }
        return serveSim
      })
      this.serving = serving
      serving.catch(() => {
        if (this.serving === serving) this.serving = null
      })
    }
    return this.serving
  }
}
