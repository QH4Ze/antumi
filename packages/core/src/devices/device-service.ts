import { fork } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEVICE_PLATFORMS, type DeviceAction, type DeviceActionResult, type DevicePlatform, type DeviceSettingsChange, type DevicesStatus, type DeviceStream } from '@antumi/protocol'
import { Rejection } from '../rejection'
import { DeviceHostToCore, type CoreToDeviceHost, type DeviceHostAnswer, type DeviceHostRequest, type DeviceHostState } from './device-ipc'
import { DeviceSettingsFile, type StoredDeviceSettings } from './device-settings-file'

// Phone emulators' control side (docs/DEVICES.md): the settings, which conversation uses which
// emulator, and the device process, which does the rest. It runs only while the feature is on and
// someone uses it.

const IDLE_MS = 10 * 60_000
const STOP_TIMEOUT_MS = 3_000
// Changes that come together are told together.
const TELL_MS = 100
// Asked again this soon, what was just looked up still holds.
const FRESH_MS = 2_000

export type DeviceHostLink = { send(message: CoreToDeviceHost): void; stop(): Promise<void> }
export type DeviceHostLauncher = (onMessage: (message: DeviceHostToCore) => void, onExit: () => void) => DeviceHostLink

// From source, through the workspace's tsx; packaged, the device-host.mjs bundled beside core.mjs,
// on the same binary as plain Node (as web-access-service.ts).
export const forkDeviceHost: DeviceHostLauncher = (onMessage, onExit) => {
  const fromSource = import.meta.url.endsWith('.ts')
  const script = fileURLToPath(new URL(fromSource ? './device-host-main.ts' : './device-host.mjs', import.meta.url))
  const execArgv = fromSource ? ['--import', new URL('../../node_modules/tsx/dist/loader.mjs', import.meta.url).href] : []
  const child = fork(script, [], {
    execArgv,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
  })
  child.on('message', (raw) => {
    const message = DeviceHostToCore.safeParse(raw)
    if (message.success) onMessage(message.data)
  })
  // A program that could not start at all has an error and no exit.
  const gone = new Promise<void>((resolve) => {
    child.once('exit', () => resolve())
    child.on('error', (error) => {
      console.error('[antumi-core] device process:', error.message)
      if (child.pid === undefined) resolve()
    })
  })
  void gone.then(onExit)
  return {
    send: (message) => {
      if (child.connected) child.send(message)
    },
    stop: async () => {
      child.kill('SIGTERM')
      const force = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS)
      await gone
      clearTimeout(force)
    }
  }
}

export type DeviceServiceOptions = {
  // <home>/devices.
  dir: string
  changed: (status: DevicesStatus) => void
  launch?: DeviceHostLauncher
  idleMs?: number
}

type Host = {
  link: DeviceHostLink
  waiting: Map<number, { resolve(answer: DeviceHostAnswer): void; reject(error: Error): void }>
  // Said something at all, so it can work.
  heard: boolean
}

export class DeviceService {
  private readonly file: DeviceSettingsFile
  private settings: StoredDeviceSettings
  private host: Host | null = null
  private state: DeviceHostState | null = null
  private requests = 0
  private looked = 0
  private idle: NodeJS.Timeout | null = null
  private telling: NodeJS.Timeout | null = null
  private told = ''
  private stopping: Promise<void> = Promise.resolve()
  private closed = false
  private readonly users = new Map<string, { conversationId: string; timer: NodeJS.Timeout }>()

  constructor(private readonly options: DeviceServiceOptions) {
    this.file = new DeviceSettingsFile(path.join(options.dir, 'settings.json'))
    this.settings = this.file.load()
    this.told = JSON.stringify(this.current())
  }

  // Asking is what starts the device process; what it finds follows with devices.changed.
  status(): DevicesStatus {
    if (this.settings.enabled && !this.closed) {
      this.touch()
      const running = this.host !== null
      this.ensureHost()
      if (running && Date.now() - this.looked >= FRESH_MS) void this.look().catch(() => {})
    }
    return this.current()
  }

  async setEnabled(enabled: boolean): Promise<DevicesStatus> {
    await this.save({ enabled })
    if (!enabled) await this.stopHost()
    this.tell()
    return this.status()
  }

  async setSettings(change: DeviceSettingsChange): Promise<DevicesStatus> {
    await this.save(change)
    if (this.host) await this.ask({ type: 'settings', settings: this.settings })
    this.tell()
    return this.status()
  }

  async refresh(): Promise<DevicesStatus> {
    await this.look()
    return this.current()
  }

  async download(platform: DevicePlatform): Promise<DevicesStatus> {
    await this.ask({ type: 'download', platform })
    return this.current()
  }

  async open(id: string): Promise<DeviceStream> {
    const { stream } = await this.ask({ type: 'open', id })
    if (!stream) throw new Rejection('device-failed')
    this.used(id)
    return stream
  }

  async shutdown(id: string): Promise<DevicesStatus> {
    await this.ask({ type: 'shutdown', id })
    return this.current()
  }

  async act(conversationId: string, id: string, action: DeviceAction): Promise<DeviceActionResult> {
    this.checkOn()
    const user = this.users.get(id)
    if (user && user.conversationId !== conversationId) throw new Rejection('device-in-use', '另一个对话正在用这台模拟器，等它用完，或者换一台')
    this.hold(id, conversationId)
    let done = false
    try {
      const { acted } = await this.ask({ type: 'act', id, action })
      if (!acted) throw new Rejection('device-failed')
      done = true
      if (action.type === 'close') this.letGo(id)
      // Its own time starts when it is done, however long that took.
      else if (this.users.get(id)?.conversationId === conversationId) this.hold(id, conversationId)
      if (action.type === 'open') this.used(id)
      return { ...acted, device: { ...acted.device, conversationId: this.users.get(id)?.conversationId ?? null } }
    } finally {
      // One it never got to use is not kept from others.
      if (!done && !user && this.users.get(id)?.conversationId === conversationId) this.release(id)
    }
  }

  // Deleted or archived: what its agent used is free again.
  conversationEnded(conversationId: string): void {
    for (const [id, user] of this.users) if (user.conversationId === conversationId) this.release(id)
  }

  async stop(): Promise<void> {
    this.closed = true
    await this.stopHost()
    if (this.telling) clearTimeout(this.telling)
    await this.file.settled()
  }

  private current(): DevicesStatus {
    const { enabled, lastDeviceId, ...settings } = this.settings
    return {
      enabled, settings, lastDeviceId,
      platforms: enabled ? this.state?.platforms ?? [] : [],
      devices: enabled ? (this.state?.devices ?? []).map((device) => ({ ...device, conversationId: this.users.get(device.id)?.conversationId ?? null })) : []
    }
  }

  private async save(change: Partial<StoredDeviceSettings>): Promise<void> {
    this.settings = { ...this.settings, ...change }
    await this.file.save(this.settings)
  }

  private used(id: string): void {
    if (this.settings.lastDeviceId === id) return
    void this.save({ lastDeviceId: id }).catch((error: unknown) => console.error('[antumi-core] saving the emulator last used failed:', error instanceof Error ? error.message : error))
    this.tell()
  }

  private checkOn(): void {
    if (!this.settings.enabled || this.closed) throw new Rejection('devices-off', '手机模拟器没有打开，请用户在「设置 → 手机模拟器」里打开')
  }

  private look(): Promise<unknown> {
    this.looked = Date.now()
    return this.ask({ type: 'refresh' })
  }

  // ---- who uses which emulator

  private hold(id: string, conversationId: string): void {
    const before = this.users.get(id)
    if (before) clearTimeout(before.timer)
    const timer = setTimeout(() => this.release(id), this.options.idleMs ?? IDLE_MS)
    timer.unref()
    this.users.set(id, { conversationId, timer })
    if (!before) this.tell()
  }

  private letGo(id: string): void {
    const user = this.users.get(id)
    if (!user) return
    clearTimeout(user.timer)
    this.users.delete(id)
    this.tell()
  }

  private release(id: string): void {
    this.letGo(id)
    if (this.host) void this.ask({ type: 'release', id }).catch(() => {})
  }

  // ---- the device process

  private ensureHost(): Host {
    if (this.host) return this.host
    const host: Host = { waiting: new Map(), heard: false, link: { send: () => {}, stop: async () => {} } }
    host.link = (this.options.launch ?? forkDeviceHost)(
      (message) => { if (this.host === host) this.onHost(host, message) },
      () => { if (this.host === host) this.exited(host) }
    )
    this.host = host
    this.looked = Date.now()
    const startedHere = (this.state?.devices ?? []).filter((device) => device.startedHere).map((device) => device.id)
    host.link.send({ type: 'start', dir: this.options.dir, settings: this.settings, startedHere })
    return host
  }

  private async ask(request: DeviceHostRequest): Promise<DeviceHostAnswer> {
    this.checkOn()
    await this.stopping
    this.checkOn()
    this.touch()
    const host = this.ensureHost()
    const requestId = ++this.requests
    try {
      return await new Promise<DeviceHostAnswer>((resolve, reject) => {
        host.waiting.set(requestId, { resolve, reject })
        host.link.send({ type: 'request', requestId, request })
      })
    } finally {
      host.waiting.delete(requestId)
      if (this.host === host) this.touch()
    }
  }

  private onHost(host: Host, message: DeviceHostToCore): void {
    host.heard = true
    if (message.type === 'state') {
      // The time to stop is counted from the last use.
      if (this.state?.busy && !message.state.busy) this.touch()
      this.state = message.state
      this.tell()
    } else if (message.type === 'answer') host.waiting.get(message.requestId)?.resolve(message.answer)
    else host.waiting.get(message.requestId)?.reject(new Rejection(message.reason, message.message))
  }

  // By itself. It starts again when next asked for, not before: whoever watched has seen it end.
  private exited(host: Host): void {
    this.gone(host, '模拟器的后台进程退出了，请重试')
    if (!host.heard) {
      this.state = {
        platforms: DEVICE_PLATFORMS.map((platform) => ({ platform, state: 'error', path: null, message: '模拟器的后台进程启动不了', component: { state: 'none', bytes: null, received: 0, error: null } })),
        devices: [], busy: false
      }
    }
    this.tell()
  }

  private gone(host: Host, message: string): void {
    this.host = null
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.users.forEach(({ timer }) => clearTimeout(timer))
    this.users.clear()
    if (this.state) this.state = { ...this.state, busy: false }
    host.waiting.forEach(({ reject }) => reject(new Rejection('device-failed', message)))
  }

  private stopHost(): Promise<void> {
    const { host } = this
    if (!host) return this.stopping
    this.gone(host, '手机模拟器已关闭')
    this.stopping = host.link.stop()
    return this.stopping
  }

  // Used just now; stopped once it has not been for a while.
  private touch(): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      if (!this.host) return
      if (this.state?.busy || this.host.waiting.size || this.users.size) this.touch()
      else void this.stopHost()
    }, this.options.idleMs ?? IDLE_MS)
    this.idle.unref()
  }

  // Tells the clients, once for changes that come together, and only of a change.
  private tell(): void {
    if (this.closed) return
    this.telling ??= setTimeout(() => {
      this.telling = null
      const status = this.current()
      const text = JSON.stringify(status)
      if (text === this.told) return
      this.told = text
      this.options.changed(status)
    }, TELL_MS)
  }
}
