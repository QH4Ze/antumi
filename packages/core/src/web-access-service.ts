import { fork, type ChildProcess } from 'node:child_process'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { readdir, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeWebScanLink, type WebAccessState, type WebAccessStatus, type WebScanOpened, type WebScanRequest, type WebScanState, type WebSignIn } from '@antumi/protocol'
import { manageGatewayChild } from './gateway-child'
import { Rejection } from './rejection'
import type { Connection } from './rpc-server'
import { WebAccessStore, type StoredWebDevice, type WebAccessSettings } from './web-access-store'
import { WEB_IDLE_MS, WebGatewayToCore, type CoreToWebGateway, type WebSignInAnswer } from './web-gateway-ipc'
import { readWebBuild } from './web-interface-files'
import { WebScanSignIns } from './web-scan-sign-in'

// Web access' control side (docs/WEB.md): settings, one-time sign-in codes, signed-in browsers, and
// the gateway child that serves them. Core decides who may come in; the gateway only checks it.

const SIGN_IN_MS = 5 * 60_000
const RESTART_DELAYS_MS = [1_000, 5_000, 30_000, 60_000]
// A gateway up this long was no failed start, so the next restart waits the least again.
const STEADY_MS = 60_000
// Being seen again so soon is not worth a write.
const SEEN_WRITE_MS = 5 * 60_000
// While it runs: a browser that stays connected for weeks counts as used.
const SEEN_CHECK_MS = 6 * 60 * 60_000

export type WebGatewayLink = { send(message: CoreToWebGateway): void; stop(): Promise<void> }
export type WebGatewayLauncher = (onMessage: (message: WebGatewayToCore) => void, onExit: () => void) => WebGatewayLink

// From source, through the workspace's tsx; packaged, the web-gateway.mjs bundled beside core.mjs,
// on the same binary as plain Node (as mobile-service.ts).
export const forkWebGateway: WebGatewayLauncher = (onMessage, onExit) => {
  const fromSource = import.meta.url.endsWith('.ts')
  const script = fileURLToPath(new URL(fromSource ? './web-gateway-main.ts' : './web-gateway.mjs', import.meta.url))
  const execArgv = fromSource ? ['--import', new URL('../node_modules/tsx/dist/loader.mjs', import.meta.url).href] : []
  const child: ChildProcess = fork(script, [], {
    execArgv,
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) }
  })
  return manageGatewayChild(child, 'web gateway', (raw) => WebGatewayToCore.safeParse(raw), onMessage, onExit)
}

// Where the interface files are without being given: the packaged app's, beside its backend, or the
// workspace's own build.
function ownFiles(): string {
  return fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../../desktop/out/renderer' : '../renderer', import.meta.url))
}

export type WebAccessServiceOptions = {
  home: string
  // Core's own; the interface files must be of the same.
  version: string
  connections: () => Iterable<Connection>
  changed: (status: WebAccessStatus) => void
  // This computer's id among a phone's paired ones, while some phone could let a browser in.
  phones?: () => string | null
  launch?: WebGatewayLauncher
  ownFiles?: string
  now?: () => number
}

const sha256 = (text: string) => createHash('sha256').update(text).digest()
const newToken = () => randomBytes(32).toString('base64url')
// What a browser calls itself is shown to the user.
const shownName = (name: string) => name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'Browser'

export class WebAccessService {
  private readonly store: WebAccessStore
  private settings: WebAccessSettings
  private state: WebAccessState = 'off'
  private error: string | null = null
  private coreUrl: string | null = null
  private stopped = false
  private link: { gateway: WebGatewayLink; port: number; lanProxy: boolean; files: string } | null = null
  private settling: Promise<void> = Promise.resolve()
  private attempts = 0
  private listeningSince: number | null = null
  private restartTimer: NodeJS.Timeout | null = null
  private seenTimer: NodeJS.Timeout | null = null
  private code: { hash: Buffer; expiresAt: number } | null = null
  private readonly scans: WebScanSignIns
  // When each device's lastSeenAt was last written.
  private readonly written = new Map<string, number>()
  private readonly now: () => number

  constructor(private readonly options: WebAccessServiceOptions) {
    this.now = options.now ?? Date.now
    this.scans = new WebScanSignIns(this.now)
    this.store = new WebAccessStore(path.join(options.home, 'web-access.json'))
    this.settings = this.store.load()
    for (const device of this.settings.devices) this.written.set(device.id, device.lastSeenAt)
  }

  // Once core's own server is up: the gateway connects to it for each page.
  async start(coreUrl: string): Promise<void> {
    this.coreUrl = coreUrl
    if (this.settings.enabled) await this.settle()
  }

  async stop(): Promise<void> {
    this.stopped = true
    await this.settle()
    await this.store.settled()
  }

  status(): WebAccessStatus {
    const online = this.online()
    return {
      enabled: this.settings.enabled,
      port: this.settings.port,
      state: this.state,
      error: this.error,
      origins: this.settings.origins,
      lanProxy: this.settings.lanProxy,
      devices: this.settings.devices.filter((device) => !this.expired(device, online))
        .map(({ id, name, signedInAt, lastSeenAt, approvedBy }) => ({ id, name, signedInAt, lastSeenAt, online: online.has(id), ...(approvedBy ? { approvedBy } : {}) }))
    }
  }

  async setEnabled(enabled: boolean): Promise<WebAccessStatus> {
    await this.save({ enabled })
    this.attempts = 0
    await this.settle()
    return this.status()
  }

  async setPort(port: number): Promise<WebAccessStatus> {
    await this.save({ port })
    this.attempts = 0
    await this.settle()
    return this.status()
  }

  async setOrigins(origins: readonly string[]): Promise<WebAccessStatus> {
    await this.save({ origins: [...new Set(origins)] })
    this.link?.gateway.send({ type: 'origins', origins: this.settings.origins })
    return this.notify()
  }

  async setLanProxy(lanProxy: boolean): Promise<WebAccessStatus> {
    await this.save({ lanProxy })
    this.attempts = 0
    await this.settle()
    return this.status()
  }

  beginSignIn(): WebSignIn {
    if (this.state !== 'running') throw new Rejection('web-not-running', 'turn on web access first')
    const code = randomBytes(32).toString('base64url')
    const expiresAt = this.now() + SIGN_IN_MS
    this.code = { hash: sha256(code), expiresAt }
    return { code, expiresAt }
  }

  scanRequest(code: string): WebScanRequest {
    return this.scans.look(code)
  }

  // `by` is the phone's name, kept with the sign-in it let in.
  async answerScan(code: string, allow: boolean, by?: string): Promise<void> {
    if (!allow) return this.scans.refuse(code)
    const { name, tokenHash, signedIn } = this.scans.allow(code)
    let done = false
    try {
      await this.addDevice(name, tokenHash, by)
      done = true
    } finally {
      signedIn(done)
    }
  }

  // `by` is the connection asking; a browser may sign out only itself.
  async revoke(deviceId: string, by?: Connection): Promise<WebAccessStatus> {
    if (by?.web && by.web.deviceId !== deviceId) throw new Rejection('web-self-only', 'A browser can only sign itself out')
    if (!this.device(deviceId)) throw new Rejection('web-device-unknown', `no device ${deviceId}`)
    for (const connection of this.options.connections()) {
      if (connection.web?.deviceId !== deviceId) continue
      // Core takes nothing more from it from here on.
      connection.web.revoked = true
      if (connection !== by) connection.close?.()
    }
    try {
      await this.save({ devices: this.settings.devices.filter((device) => device.id !== deviceId) })
    } finally {
      this.written.delete(deviceId)
      // The answer to this call goes first, for a browser that signed itself out.
      setImmediate(() => {
        this.sendDevices()
        if (by?.web) by.close?.()
      })
    }
    return this.notify()
  }

  // The app has put the interface's files at `folder`, or that is where it keeps its own.
  async provideFiles(folder: string): Promise<WebAccessStatus> {
    if (!path.isAbsolute(folder) || !await this.usable(folder)) {
      throw new Rejection('web-files-invalid', `no interface files of version ${this.options.version} there`)
    }
    await this.save({ files: folder })
    await this.dropOtherFiles(folder).catch((error: unknown) => {
      console.error('[antumi-core] removing earlier web interface files failed:', error instanceof Error ? error.message : error)
    })
    this.attempts = 0
    await this.settle()
    return this.status()
  }

  // system.hello from the gateway, for one signed-in browser: from here on core holds the
  // connection to what a browser may do. One signed out meanwhile is refused.
  authorize(connection: Connection, deviceId: string): void {
    // What a connection is never changes, and one already held to less gets no other word for it.
    if (connection.web || connection.mobile || connection.channelTools) throw new Rejection('web-not-allowed', 'this connection is already another client\'s')
    const device = this.device(deviceId)
    if (!device || this.expired(device, this.online())) throw new Rejection('web-device-unknown', `no device ${deviceId}`)
    connection.web = { deviceId }
    this.seen(deviceId)
    connection.onClose(() => {
      this.seen(deviceId)
      this.notify()
    })
    this.notify()
  }

  private device(id: string): StoredWebDevice | undefined {
    return this.settings.devices.find((device) => device.id === id)
  }

  private online(): Set<string> {
    return new Set([...this.options.connections()].flatMap((connection) => connection.web && !connection.web.revoked ? [connection.web.deviceId] : []))
  }

  private expired(device: StoredWebDevice, online: ReadonlySet<string>): boolean {
    return !online.has(device.id) && this.now() - device.lastSeenAt >= WEB_IDLE_MS
  }

  private seen(...ids: string[]): void {
    const now = this.now()
    const due = ids.filter((id) => now - (this.written.get(id) ?? 0) >= SEEN_WRITE_MS)
    this.settings = { ...this.settings, devices: this.settings.devices.map((device) => ids.includes(device.id) ? { ...device, lastSeenAt: now } : device) }
    this.sendDevices()
    if (due.length) this.saveQuietly({})
  }

  // Drops what expired, and counts those still connected as seen.
  private checkSeen(): void {
    const online = this.online()
    const devices = this.settings.devices.filter((device) => !this.expired(device, online))
    if (devices.length !== this.settings.devices.length) {
      this.saveQuietly({ devices })
      this.sendDevices()
      this.notify()
    }
    if (online.size) this.seen(...online)
  }

  private async save(change: Partial<WebAccessSettings>): Promise<void> {
    this.settings = { ...this.settings, ...change }
    for (const device of this.settings.devices) this.written.set(device.id, device.lastSeenAt)
    await this.store.save(this.settings)
  }

  private saveQuietly(change: Partial<WebAccessSettings>): void {
    void this.save(change).catch((error: unknown) => console.error('[antumi-core] saving web access failed:', error instanceof Error ? error.message : error))
  }

  private notify(): WebAccessStatus {
    const status = this.status()
    this.options.changed(status)
    return status
  }

  private sendDevices(): void {
    this.link?.gateway.send({ type: 'devices', devices: this.gatewayDevices() })
  }

  // The key of a device's picture addresses comes from its id and a secret of this home's: the same
  // after a restart, so pictures on an open page keep loading, and gone with the device.
  private gatewayDevices() {
    return this.settings.devices.map(({ id, tokenHash, lastSeenAt }) => ({
      id, tokenHash, lastSeenAt, filesKey: createHmac('sha256', this.settings.secret).update(`files:${id}`).digest('base64url')
    }))
  }

  private async usable(folder: string): Promise<boolean> {
    return (await readWebBuild(folder))?.version === this.options.version
  }

  private async findFiles(): Promise<string | null> {
    for (const folder of [this.options.ownFiles ?? ownFiles(), this.settings.files]) {
      if (folder && await this.usable(folder)) return folder
    }
    return null
  }

  // Each version's files come in a folder of their own under <home>/web-files; only the last is kept.
  private async dropOtherFiles(folder: string): Promise<void> {
    const root = await realpath(path.join(this.options.home, 'web-files')).catch(() => null)
    if (!root) return
    const relative = path.relative(root, await realpath(folder))
    if (relative === '') return
    const kept = relative.split(path.sep)[0]
    for (const name of await readdir(root)) {
      if (name !== kept) await rm(path.join(root, name), { recursive: true, force: true })
    }
  }

  // Brings the gateway in line with the settings, one change after another: the only place that
  // starts or stops it.
  private settle(): Promise<void> {
    this.settling = this.settling.then(() => this.bringInLine()).catch((error: unknown) => {
      this.state = 'failed'
      this.error = error instanceof Error ? error.message : String(error)
      this.notify()
    })
    return this.settling
  }

  private async bringInLine(): Promise<void> {
    if (this.restartTimer) clearTimeout(this.restartTimer)
    this.restartTimer = null
    const wanted = this.settings.enabled && !this.stopped && this.coreUrl !== null
    const files = wanted ? await this.findFiles() : null
    if (files && this.link?.files === files && this.link.port === this.settings.port && this.link.lanProxy === this.settings.lanProxy) return
    await this.closeLink()
    if (files && this.coreUrl) this.open(files, this.coreUrl)
    else {
      this.state = wanted ? 'missing-files' : 'off'
      this.error = null
    }
    if (!this.stopped) this.notify()
  }

  private open(files: string, coreUrl: string): void {
    this.checkSeen()
    const { port, origins, lanProxy } = this.settings
    this.state = 'starting'
    this.error = null
    const launch = this.options.launch ?? forkWebGateway
    const gateway = launch((message) => {
      if (this.link?.gateway === gateway) this.onGateway(message)
    }, () => {
      if (this.link?.gateway === gateway) this.exited()
    })
    this.link = { gateway, port, lanProxy, files }
    gateway.send({ type: 'start', config: { port, lanProxy, coreUrl, files, drops: path.join(this.options.home, 'drops'), origins, devices: this.gatewayDevices() } })
    this.seenTimer = setInterval(() => this.checkSeen(), SEEN_CHECK_MS)
    this.seenTimer.unref()
  }

  private async closeLink(): Promise<void> {
    const link = this.link
    this.linkGone()
    await link?.gateway.stop()
  }

  private linkGone(): void {
    this.link = null
    this.code = null
    this.scans.clear()
    this.listeningSince = null
    if (this.seenTimer) clearInterval(this.seenTimer)
    this.seenTimer = null
  }

  // It went away by itself: again, more slowly each time. A taken port waits for the user instead.
  private exited(): void {
    const steady = this.listeningSince !== null && this.now() - this.listeningSince >= STEADY_MS
    this.linkGone()
    if (this.state !== 'failed') this.state = 'starting'
    if (this.error !== 'port-in-use') {
      if (steady) this.attempts = 0
      const delay = RESTART_DELAYS_MS[Math.min(this.attempts, RESTART_DELAYS_MS.length - 1)]!
      this.attempts += 1
      this.restartTimer = setTimeout(() => void this.settle(), delay)
      this.restartTimer.unref()
    }
    this.notify()
  }

  private onGateway(message: WebGatewayToCore): void {
    if (message.type === 'signIn') {
      void this.signIn(message.code, message.name).catch((error: unknown) => {
        console.error('[antumi-core] a browser could not be signed in:', error instanceof Error ? error.message : error)
        return null
      }).then((answer) => this.link?.gateway.send({ type: 'signedIn', requestId: message.requestId, answer }))
      return
    }
    if (message.type === 'scanOpen') {
      this.link?.gateway.send({ type: 'scanOpened', requestId: message.requestId, answer: this.openScan(message.name, message.origin) })
      return
    }
    if (message.type === 'scanWait') {
      void this.waitScan(message.token).then((state) => this.link?.gateway.send({ type: 'scanState', requestId: message.requestId, state }))
      return
    }
    if (message.type === 'listening') {
      this.state = 'running'
      this.error = null
      this.listeningSince = this.now()
    } else {
      this.state = 'failed'
      this.error = message.reason === 'port-in-use' ? 'port-in-use' : message.message
    }
    this.notify()
  }

  private async signIn(code: string, name: string): Promise<WebSignInAnswer> {
    const open = this.code
    if (!open || open.expiresAt <= this.now() || !timingSafeEqual(sha256(code), open.hash)) return null
    // Taken at once: one code, one browser.
    this.code = null
    const token = newToken()
    return { token, deviceId: await this.addDevice(shownName(name), sha256(token).toString('hex')) }
  }

  private openScan(name: string, origin: string): WebScanOpened | null {
    const computer = this.options.phones?.() ?? null
    if (!computer) return null
    const token = newToken()
    const code = this.scans.add(shownName(name), origin, sha256(token).toString('hex'))
    if (code === null) return null
    return { code, link: encodeWebScanLink({ computer, code }), token }
  }

  private async waitScan(token: string): Promise<WebScanState> {
    const tokenHash = sha256(token).toString('hex')
    // Let in while the page was not waiting, as on a line that dropped.
    if (this.settings.devices.some((device) => device.tokenHash === tokenHash)) return 'allowed'
    return await this.scans.wait(tokenHash)
  }

  private async addDevice(name: string, tokenHash: string, approvedBy?: string): Promise<string> {
    const now = this.now()
    const device: StoredWebDevice = { id: randomUUID(), name, tokenHash, signedInAt: now, lastSeenAt: now, ...(approvedBy ? { approvedBy } : {}) }
    await this.save({ devices: [...this.settings.devices, device] })
    // Known to the gateway before the browser is told.
    this.sendDevices()
    this.notify()
    return device.id
  }
}
