import type { Device, DeviceComponent, DevicePlatform, DevicePlatformStatus, DeviceSettings, DeviceState } from '@antumi/protocol'
import { Rejection } from '../rejection'
import { DeviceSession, type SessionOptions } from './device-session'
import type { DeviceHostAnswer, DeviceHostRequest, DeviceHostState } from './device-ipc'
import type { DeviceDoor } from './device-socket'
import type { DevicePlatformDriver, FoundDevice, PlatformContext } from './driver'

// The device process' work (docs/DEVICES.md): what this computer has for each platform, its
// emulators, and the sessions of those in use. Nothing is polled: it looks when asked, and again
// once something it did or lost may have changed an emulator.

export type DeviceHostOptions = {
  drivers: readonly DevicePlatformDriver[]
  context: PlatformContext
  startedHere: readonly string[]
  address(door: DeviceDoor): Promise<{ url: string; withdraw(): void }>
  changed(state: DeviceHostState): void
  session?: Pick<SessionOptions, 'now' | 'focusMs' | 'stream'>
}

type Platform = {
  driver: DevicePlatformDriver
  status: Omit<DevicePlatformStatus, 'platform' | 'component'>
  component: DeviceComponent
  found: FoundDevice[]
  looking: Promise<void> | null
  // Asked for while it was looking, which may have missed what changed since.
  again: Promise<void> | null
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1_000)

export class DeviceHost {
  private readonly platforms: Platform[]
  private readonly startedHere: Set<string>
  private readonly starting = new Map<string, { done: Promise<void>; abort: AbortController }>()
  private readonly sessions = new Map<string, Promise<DeviceSession>>()
  private readonly downloads = new Map<DevicePlatform, AbortController>()
  private stopped = false

  constructor(private readonly options: DeviceHostOptions) {
    this.startedHere = new Set(options.startedHere)
    this.platforms = options.drivers.map((driver) => ({
      driver,
      status: { state: 'checking', path: null, message: null },
      component: { state: 'none', bytes: driver.component?.bytes ?? null, received: 0, error: null },
      found: [], looking: null, again: null
    }))
  }

  state(): DeviceHostState {
    return {
      platforms: this.platforms.map(({ driver, status, component }) => ({ platform: driver.platform, ...status, component })),
      devices: this.platforms.flatMap(({ found }) => found.map((device) => this.shown(device))),
      busy: this.sessions.size > 0 || this.starting.size > 0 || this.downloads.size > 0
    }
  }

  async refresh(): Promise<void> {
    await Promise.all(this.platforms.map((platform) => this.look(platform)))
  }

  async request(request: DeviceHostRequest): Promise<DeviceHostAnswer> {
    switch (request.type) {
      case 'refresh': await this.refresh(); return {}
      case 'settings': await this.setSettings(request.settings); return {}
      case 'download': this.download(request.platform); return {}
      case 'open': return { stream: { url: await this.open(request.id) } }
      case 'shutdown': await this.shutdown(request.id); return {}
      case 'release': await (await this.sessions.get(request.id)?.catch(() => null))?.release(); return {}
      case 'act': return { acted: await this.act(request.id, request.action) }
    }
  }

  // Ends its own part of everything; the emulators keep running.
  async stop(): Promise<void> {
    this.stopped = true
    this.downloads.forEach((abort) => abort.abort())
    await Promise.all([...this.sessions.values()].map((opening) => opening.then((session) => session.close()).catch(() => {})))
  }

  private changed(): void {
    if (!this.stopped) this.options.changed(this.state())
  }

  private shown(device: FoundDevice): Device {
    const state: DeviceState = this.starting.has(device.id) ? 'booting' : device.state
    return { ...device, state, startedHere: this.startedHere.has(device.id), conversationId: null }
  }

  private look(platform: Platform): Promise<void> {
    if (platform.looking) {
      platform.again ??= platform.looking.then(() => {
        platform.again = null
        return this.look(platform)
      })
      return platform.again
    }
    platform.looking = this.check(platform).finally(() => { platform.looking = null })
    return platform.looking
  }

  private async check(platform: Platform): Promise<void> {
    const { driver } = platform
    const { context } = this.options
    try {
      platform.status = await driver.check(context)
      if (!this.downloads.has(driver.platform)) {
        const ready = await driver.component?.ready(context)
        if (ready !== undefined && !this.downloads.has(driver.platform)) {
          // A download that failed says so until the next try.
          if (ready || platform.component.state !== 'failed') platform.component = { ...platform.component, state: ready ? 'ready' : 'needed', received: 0, error: null }
        }
      }
      platform.found = platform.status.state === 'ready' ? await driver.list(context) : []
      for (const { id, state } of platform.found) if (state === 'shutdown' && !this.starting.has(id)) this.startedHere.delete(id)
    } catch (error) {
      platform.status = { ...platform.status, state: 'error', message: said(error) }
    }
    this.changed()
  }

  private async setSettings(settings: DeviceSettings): Promise<void> {
    const before = this.options.context.settings
    this.options.context.settings = settings
    if (before.androidClipboard !== settings.androidClipboard) {
      // What is copied is only listened for from a stream's start.
      await Promise.all([...this.sessions].filter(([id]) => id.startsWith('android:')).map(async ([, session]) => (await session.catch(() => null))?.restartStream()))
    }
    if (before.androidSdk !== settings.androidSdk || before.devecoStudio !== settings.devecoStudio) await this.refresh()
  }

  private download(of: DevicePlatform): void {
    const platform = this.platforms.find(({ driver }) => driver.platform === of)
    const component = platform?.driver.component
    if (!platform || !component || platform.component.state === 'ready' || this.downloads.has(of)) return
    const abort = new AbortController()
    this.downloads.set(of, abort)
    platform.component = { state: 'downloading', bytes: component.bytes, received: 0, error: null }
    this.changed()
    component.download(this.options.context, (received) => {
      platform.component = { ...platform.component, received }
      this.changed()
    }, abort.signal).then(() => {
      platform.component = { state: 'ready', bytes: component.bytes, received: component.bytes, error: null }
    }, (error: unknown) => {
      platform.component = { state: 'failed', bytes: component.bytes, received: 0, error: said(error) }
    }).finally(() => {
      this.downloads.delete(of)
      this.changed()
    })
  }

  // The platform and emulator an id names, looked for again before saying there is none.
  private async find(id: string): Promise<{ platform: Platform; device: FoundDevice }> {
    const platform = this.platforms.find(({ driver }) => id.startsWith(`${driver.platform}:`))
    const known = () => platform?.found.find((device) => device.id === id)
    if (platform && (platform.looking || !known())) await this.look(platform)
    const device = known()
    if (!platform || !device) throw new Rejection('device-not-found', '没有这台模拟器，它可能已经被删除')
    if (platform.driver.component && platform.component.state !== 'ready') throw new Rejection('device-component-needed', '还没有下载显示画面需要的组件，请用户在「设置 → 手机模拟器」里下载')
    return { platform, device }
  }

  private async start(platform: Platform, id: string): Promise<void> {
    const already = this.starting.get(id)
    if (already) return already.done
    // Looked at again: it may have been started or closed elsewhere since.
    await this.look(platform)
    const racing = this.starting.get(id)
    if (racing) return racing.done
    const state = platform.found.find((device) => device.id === id)?.state
    if (state === 'booted') return
    const abort = new AbortController()
    const done = platform.driver.boot(this.options.context, id, abort.signal).then(() => {
      if (state === 'shutdown') this.startedHere.add(id)
      for (const device of platform.found) if (device.id === id) device.state = 'booted'
    }).finally(() => {
      this.starting.delete(id)
      this.changed()
      void this.look(platform)
    })
    this.starting.set(id, { done, abort })
    this.changed()
    return done
  }

  private async session(id: string): Promise<DeviceSession> {
    const open = this.sessions.get(id)
    if (open) return open
    const { platform } = await this.find(id)
    await this.start(platform, id)
    const other = this.sessions.get(id)
    if (other) return other
    const { driver } = platform
    const making = driver.target(this.options.context, id).then((target) => new DeviceSession({
      ...this.options.session, target, buttons: driver.buttons, rotates: driver.rotates,
      address: (door) => this.options.address(door),
      changed: () => this.changed(),
      over: () => {
        if (this.sessions.get(id) === making) this.sessions.delete(id)
        this.changed()
        // It may be the emulator that went.
        if (!this.stopped) void this.look(platform)
      }
    }))
    this.sessions.set(id, making)
    making.catch(() => {
      if (this.sessions.get(id) === making) this.sessions.delete(id)
      void this.look(platform)
    })
    this.changed()
    return making
  }

  private async open(id: string): Promise<string> {
    return (await this.session(id)).open()
  }

  private async act(id: string, action: Extract<DeviceHostRequest, { type: 'act' }>['action']): Promise<NonNullable<DeviceHostAnswer['acted']>> {
    if (action.type === 'close') {
      await (await this.sessions.get(id)?.catch(() => null))?.release()
      return { device: this.device(id), text: '已不再使用这台模拟器，它还开着。' }
    }
    if (action.type !== 'open' && !this.sessions.has(id)) {
      const { platform } = await this.find(id)
      await this.look(platform)
      if (this.device(id).state !== 'booted') throw new Rejection('device-failed', '这台模拟器没有开着，先打开它')
    }
    const session = await this.session(id)
    const { text, image } = action.type === 'open' ? await this.first(session) : await session.act(action)
    return { device: this.device(id), text, ...(image ? { image } : {}) }
  }

  // Opening is done even when the screen cannot be read yet, as just after a start.
  private first(session: DeviceSession): Promise<{ text: string; image?: { data: string; mimeType: string } }> {
    return session.act({ type: 'snapshot' }).then(({ text }) => ({ text: `已打开。\n${text}` }), (error: unknown) => ({ text: `已打开，但${said(error)}` }))
  }

  private device(id: string): Device {
    const device = this.platforms.flatMap(({ found }) => found).find((candidate) => candidate.id === id)
    if (!device) throw new Rejection('device-not-found', '没有这台模拟器，它可能已经被删除')
    return this.shown(device)
  }

  private async shutdown(id: string): Promise<void> {
    const platform = this.platforms.find(({ driver }) => id.startsWith(`${driver.platform}:`))
    if (!platform) throw new Rejection('device-not-found', '没有这台模拟器，它可能已经被删除')
    const starting = this.starting.get(id)
    starting?.abort.abort(new Error('已取消启动'))
    await starting?.done.catch(() => {})
    await (await this.sessions.get(id)?.catch(() => null))?.close()
    try {
      await platform.driver.shutdown(this.options.context, id)
      this.startedHere.delete(id)
    } finally {
      await this.look(platform)
    }
  }
}
