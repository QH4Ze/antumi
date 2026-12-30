import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { PLUGIN_PLATFORM_NAMES, pluginRunsOn, resolveUiLocale, type InterfaceLanguage, type PluginBrowserSite, type PluginIconImage, type PluginInstallSource, type PluginManifest, type PluginPlatform, type PluginsState } from '@antumi/protocol'
import { readJsonIfExists, writePrivateJson } from '@antumi/protocol/node'
import type { BrowserService } from './browser-service'
import { pluginBrowserKey } from './plugin-browser'
import type { PluginData } from './plugin-data'
import { packagePath, readPluginPackage } from './plugin-package'
import { PluginProcess } from './plugin-process'
import { PluginProcessSlots } from './plugin-process-slots'
import { PluginRuns } from './plugin-runs'
import { DevStored, Installed, Registry, type Loaded } from './plugin-record'
import type { PluginSettingsStore } from './plugin-settings'
import { Rejection } from './rejection'
import type { SourceConfigStore } from './source-config'
import type { SourceProvider } from './source-provider'
import type { SourceService } from './source-service'

// events: where a plugin's lifecycle and its paused deliveries go (PluginEvents, set up after the
// service). installed and updated tell it a version went live; uninstalling is waited for, bounded
// by its own limit; reset: the plugin was switched on, off or changed, so its failures are forgiven.
export type PluginLifecycle = {
  installed(id: string): void
  updated(id: string, previousVersion: string): void
  uninstalling(id: string): Promise<void>
  reset(id: string): void
  paused(id: string): { error: string; at: number } | null
  // A plugin started for the first time since core did, so what it answers is now known.
  learned?(id: string): void
}

export const ACCESS_WIDENED = 'plugin-access-widened'
export const PACKAGE_CHANGED = 'plugin-package-changed'
export const KEPT_DATA = 'plugin-kept-data'
export const RECORDS_UNREADABLE = 'plugins-unreadable'
export const ALL_OFF = 'plugins-all-off'
export const MANIFEST_CHANGED = '已安装插件的 manifest 发生改变，请从可信来源重新安装'
export const LEGACY_MANIFEST = '安装记录与 manifest 不一致，请核验原安装包或从可信来源重新安装'

// 0.23.2 discarded these fields. This only identifies a possible migration, never grants access.
export function legacyManifest(saved: PluginManifest, next: PluginManifest): boolean {
  const { name, description, translations, icon, access, platforms, ...earlier } = next
  return !!saved.entry && (saved.contributes.sources.length > 0 || saved.contributes.pages.length > 0)
    && isDeepStrictEqual(saved, earlier) && !isDeepStrictEqual(saved, next)
}

// Whether the package's manifest is the one recorded. An Antumi from before platforms recorded it
// without them, which only narrows where the plugin runs.
export function sameManifest(saved: PluginManifest, next: PluginManifest): boolean {
  if (saved.platforms || !next.platforms) return isDeepStrictEqual(saved, next)
  const { platforms, ...earlier } = next
  return isDeepStrictEqual(saved, earlier)
}

function checkManifest(expected: PluginManifest, actual: PluginManifest): void {
  if (!sameManifest(expected, actual)) throw new Error(legacyManifest(expected, actual) ? LEGACY_MANIFEST : MANIFEST_CHANGED)
}
// Refusals a client acts on by their reason, passed through serialize as they are.
const OWN_REASONS = new Set([ACCESS_WIDENED, PACKAGE_CHANGED, KEPT_DATA, RECORDS_UNREADABLE, ALL_OFF, 'plugin-dev-disabled'])

// What activating or removing a plugin sets off outside the registry: its data contributions taken
// in or withdrawn (forget: uninstalled, not just off), and published, once its records and
// providers changed, to whatever follows them (dev watchers, clients).
export type PluginRegistryHooks = {
  apply(record: Installed): Promise<void>
  withdraw(id: string, forget: boolean): Promise<void>
  published(): void
}

export type PluginRegistryOptions = {
  sources: Pick<SourceService, 'pause' | 'replaceProviders' | 'forgetCredentials'>
  config: Pick<SourceConfigStore, 'list'>
  builtins: readonly SourceProvider[]
  settings?: Pick<PluginSettingsStore, 'retain' | 'secrets'>
  lifecycle?: PluginLifecycle
  promptContext?: { reset(id: string): void }
  memory?: { reset(id: string): void }
  beforeTool?: { reset(id: string): void }
  browser?: Pick<BrowserService, 'pluginSession'>
  data?: Pick<PluginData, 'refresh'>
  // The system core runs on; undefined for one plugins cannot name.
  platform: PluginPlatform | undefined
  // Whether a package of this id from `to` may take over from the one installed from `from`.
  sameOrigin(id: string, from: Installed['origin'], to: PluginInstallSource): boolean
  hooks: PluginRegistryHooks
}

// The installed plugins as active.json keeps them, the processes of those that loaded and why the
// others did not. Every change to them goes through serialize, one at a time.
export class PluginRegistry {
  private registry: Registry = { version: 1, plugins: [], owners: { jira: 'builtin', github: 'antumi.github' } }
  private readonly loaded = new Map<string, Loaded>()
  private readonly problems = new Map<string, string>()
  // The logo of each record's manifest that names an icon file, read with the manifest it came with.
  private readonly icons = new Map<string, PluginIconImage>()
  // Saved records this version cannot read (a newer Antumi's, say), written back as they were.
  private unreadRecords: unknown[] = []
  // Why active.json could not be read. An empty list then says nothing about what is installed, so
  // whoever would act on a plugin being absent, or on the list, is refused (requireReadable).
  private unreadableFile?: PluginsState['unreadable']
  private readonly slots = new PluginProcessSlots()
  readonly runs = new PluginRuns()
  private lastLanguage?: InterfaceLanguage
  private pending: Promise<unknown> = Promise.resolve()
  private isClosing = false

  constructor(readonly root: string, private readonly interfaceVersion: string, private readonly options: PluginRegistryOptions) {}

  get plugins(): readonly Installed[] { return this.registry.plugins }
  get unread(): readonly unknown[] { return this.unreadRecords }
  get unreadable(): PluginsState['unreadable'] { return this.unreadableFile }
  get locale(): InterfaceLanguage | undefined { return this.lastLanguage }
  get allOff(): boolean { return this.registry.allOff ?? false }
  get closing(): boolean { return this.isClosing }
  get platform(): PluginPlatform | undefined { return this.options.platform }

  find(id: string): Installed | undefined {
    return this.registry.plugins.find((entry) => entry.manifest.id === id)
  }

  requireReadable(): void {
    if (this.unreadableFile) throw new Rejection(RECORDS_UNREADABLE, `插件的安装记录读不出来，现在没有加载任何插件，也不能安装或更改：${this.unreadableFile.file}（${this.unreadableFile.detail}）`)
  }

  // Whether a plugin counts as on. Every use of one asks here, or finds it in no loaded process:
  // record.enabled alone is only its own switch.
  isOn(record: Installed): boolean { return record.enabled && !this.allOff }

  // Before anything that would start one or bring one in.
  requireOn(): void {
    this.requireReadable()
    if (this.allOff) throw new Rejection(ALL_OFF, '所有插件都已停用，请先在「设置 → 插件」里关掉「停用所有插件」')
  }

  // The record of a plugin that is on, for a call into it.
  onRecord(id: string): Installed {
    const record = this.record(id)
    if (!record.enabled) throw new Error('插件已停用')
    this.requireOn()
    return record
  }

  // The plugin declaring memory whose own switch is on: at most one's is, being the user's choice of store.
  memoryOn(): Installed | undefined {
    return this.registry.plugins.find((record) => record.enabled && record.manifest.contributes.memory)
  }

  record(id: string): Installed {
    this.requireReadable()
    const record = this.find(id)
    if (!record) throw new Error('插件未安装')
    return record
  }

  process(id: string): PluginProcess | undefined { return this.loaded.get(id)?.process }
  isLoaded(id: string): boolean { return this.loaded.has(id) }
  problem(id: string): string | undefined { return this.problems.get(id) }
  icon(id: string): PluginIconImage | undefined { return this.icons.get(id) }

  private keepIcon(id: string, icon: PluginIconImage | undefined): void {
    if (icon) this.icons.set(id, icon)
    else this.icons.delete(id)
  }

  directoryOf(record: Installed): string {
    return record.dev && record.origin.kind === 'local' ? record.origin.path : path.join(this.root, record.manifest.id, record.manifest.version)
  }

  // What a plugin's browser sessions are named after, beside its id and the site.
  browserNamespace(id: string): string {
    const own = this.registry.browserSessions?.[id]
    return own ? `${this.root}\0${own}` : this.root
  }

  private get pointer(): string { return path.join(this.root, 'active.json') }

  private async save(registry: Registry): Promise<void> {
    this.requireReadable()
    const stored = registry.plugins.map((record) => record.dev ? { dev: true, manifest: record.manifest, enabled: record.enabled, origin: record.origin } : record)
    // locale, which an older core reads, is the language's Chinese or English.
    const language = this.lastLanguage ? { locale: resolveUiLocale('system', [this.lastLanguage]), language: this.lastLanguage } : {}
    await writePrivateJson(this.pointer, { ...registry, ...language, plugins: [...stored, ...this.unreadRecords] })
  }

  // The saved records, into registry. What cannot be read as a whole must not stop core: it starts
  // with no plugins and touches nothing of theirs (unreadableFile).
  private async read(): Promise<void> {
    let raw: unknown
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      raw = await readJsonIfExists(this.pointer)
      if (raw === undefined) return
      const saved = Registry.extend({ plugins: z.array(z.unknown()) }).parse(raw)
      const plugins: Installed[] = []
      for (const record of saved.plugins) {
        const parsed = Installed.safeParse(record)
        const dev = parsed.success ? undefined : DevStored.safeParse(record)
        if (parsed.success) plugins.push(parsed.data)
        else if (dev?.success) plugins.push(dev.data)
        else this.unreadRecords.push(record)
      }
      if (this.unreadRecords.length > 0) console.error(`[plugins] ${this.unreadRecords.length} saved plugin record(s) could not be read and are left as they are`)
      this.lastLanguage = saved.language ?? saved.locale
      this.registry = { ...saved, plugins }
    } catch (error) {
      const cause = z.object({ version: z.number().min(2) }).safeParse(raw).success ? 'newer' : 'broken'
      const detail = error instanceof z.ZodError ? error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ') : message(error)
      this.unreadableFile = { file: this.pointer, cause, detail: detail.slice(0, 500) }
      console.error(`[plugins] ${this.pointer} could not be read, so no plugin is loaded and the file is left as it is: ${detail}`)
    }
  }

  async load(): Promise<void> {
    await this.read()
    await this.loadAll()
    this.publish([])
  }

  // Starts serving every plugin that is on; the rest are only read. One that fails says why and stops
  // no other.
  private async loadAll(): Promise<void> {
    this.problems.clear()
    const marked = new Set<string>()
    await this.keepOneMemory()
    for (const record of [...this.registry.plugins]) {
      try {
        const directory = this.directoryOf(record)
        if (!this.isOn(record)) {
          const read = await readPluginPackage(directory, this.interfaceVersion)
          if (!record.dev) checkManifest(record.manifest, read.manifest)
          this.keepIcon(record.manifest.id, read.icon)
          continue
        }
        if (record.dev) {
          // The files are the author's and may have changed since: what they say now is what runs.
          const candidate = await this.prepare(directory)
          if (candidate.manifest.id !== record.manifest.id) throw new Error(`目录里的插件 ID 变成了 ${candidate.manifest.id}，与已注册的 ${record.manifest.id} 不一致`)
          // Its author may have made it a memory store since, beside another that is on.
          if (candidate.manifest.contributes.memory && this.registry.plugins.some((entry) => entry !== record && entry.enabled && entry.manifest.contributes.memory)) {
            const off = { ...record, manifest: candidate.manifest, enabled: false }
            this.registry = { ...this.registry, plugins: this.registry.plugins.map((entry) => entry === record ? off : entry) }
            this.keepIcon(record.manifest.id, candidate.icon)
            continue
          }
          const adopted = { ...record, manifest: candidate.manifest }
          this.registry = { ...this.registry, plugins: this.registry.plugins.map((entry) => entry === record ? adopted : entry), owners: withOwners(this.registry.owners, adopted) }
          this.loaded.set(record.manifest.id, candidate)
          this.keepIcon(record.manifest.id, candidate.icon)
          continue
        }
        // A plugin reading no environment has nothing to learn at startup once it has handshaken.
        const deferred = record.manifest.env.length === 0 && record.handshakeVersion === record.manifest.version
        const candidate = await this.prepare(directory, deferred, record.manifest)
        this.loaded.set(record.manifest.id, candidate)
        this.keepIcon(record.manifest.id, candidate.icon)
        if (candidate.handshaken && record.handshakeVersion !== record.manifest.version) marked.add(record.manifest.id)
      } catch (error) { this.problems.set(record.manifest.id, message(error)) }
    }
    if (marked.size > 0) {
      const next = { ...this.registry, plugins: this.registry.plugins.map((record) => marked.has(record.manifest.id) ? { ...record, handshakeVersion: record.manifest.version } : record) }
      // A failed write costs only a handshake at the next start.
      await this.save(next).then(() => { this.registry = next }, (error: unknown) => console.error(`[plugins] could not record handshakes: ${message(error)}`))
    }
  }

  // Two plugins declaring memory found on (a file edited by hand): the first by id stays on.
  private async keepOneMemory(): Promise<void> {
    const on = this.registry.plugins.filter((record) => record.enabled && record.manifest.contributes.memory).map((record) => record.manifest.id).sort()
    if (on.length < 2) return
    const off = new Set(on.slice(1))
    this.registry = { ...this.registry, plugins: this.registry.plugins.map((record) => off.has(record.manifest.id) ? { ...record, enabled: false } : record) }
    console.error(`[plugins] only one memory store may be on: ${on[0]} stays on, turned off ${[...off].join(', ')}`)
    // In force either way; unsaved, it is found and said again at the next start.
    await this.save(this.registry).catch((error: unknown) => console.error(`[plugins] could not record it: ${message(error)}`))
  }

  // The switch over all of them, kept with the records; each one's own is left as it is. On (off):
  // every process stops, sources pause and contributions are held for the return, not forgotten.
  // Its caller brings contributions back when the plugins are.
  async setAllOff(off: boolean): Promise<void> {
    if (this.allOff === off) return
    const { sources, hooks, lifecycle, promptContext, memory, beforeTool } = this.options
    const next = { ...this.registry, allOff: off || undefined }
    await this.save(next)
    this.registry = next
    const ids = next.plugins.flatMap((record) => record.manifest.contributes.sources.map((source) => source.id))
    try {
      // First, so what the sources are waiting on ends now rather than at its limit.
      this.stopProcesses()
      await sources.pause(ids)
      this.loaded.clear()
      for (const { manifest: { id } } of next.plugins) {
        lifecycle?.reset(id)
        promptContext?.reset(id)
        memory?.reset(id)
        beforeTool?.reset(id)
        if (off) await hooks.withdraw(id, false)
      }
      await this.loadAll()
    } finally { this.publish(ids) }
  }

  serialize<T>(run: () => Promise<T>): Promise<T> {
    const next = this.pending.then(() => {
      if (this.isClosing) throw new Error('插件服务正在关闭')
      this.requireReadable()
      return run()
    }).catch((error: unknown) => { throw error instanceof Rejection && OWN_REASONS.has(error.reason) ? error : new Rejection('plugin-failed', message(error)) })
    this.pending = next.catch(() => {})
    return next
  }

  // From here on serialize refuses new work; drain waits for what is already queued.
  markClosing(): void { this.isClosing = true }
  drain(): Promise<void> { return this.pending.then(() => {}, () => {}) }
  stopProcesses(): void { for (const plugin of this.loaded.values()) plugin.process?.stop() }

  // Records changed outside activation (a release found, an origin moved), held once saved.
  async commit(plugins: Installed[]): Promise<void> {
    const next = { ...this.registry, plugins }
    await this.save(next)
    this.registry = next
  }

  // Core has no interface language of its own: events, schedules, tools and the memory store involve
  // no client, so the language is the one a client last sent (plugins.list and calls that show something), kept in the registry file to survive a restart.
  rememberLocale(locale: InterfaceLanguage | undefined): void {
    if (!locale || locale === this.lastLanguage) return
    this.lastLanguage = locale
    void this.save(this.registry).catch((error: unknown) => console.error(`[plugins] could not record the interface language: ${message(error)}`))
  }

  // deferred: build the providers without starting the plugin (see deferredProviders).
  async prepare(directory: string, deferred = false, expected?: PluginManifest): Promise<Loaded> {
    this.requireOn()
    const { manifest, icon } = await readPluginPackage(directory, this.interfaceVersion)
    // A handshake can already run code and pass environment credentials.
    if (expected) checkManifest(expected, manifest)
    this.checkPlatform(manifest)
    this.checkOwners(manifest)
    const read = { manifest, ...(icon ? { icon } : {}) }
    if (!manifest.entry) return { ...read, providers: [], handshaken: false }
    const process = new PluginProcess(manifest, packagePath(directory, manifest.entry.main), undefined, undefined, { slots: this.slots, runs: this.runs, secrets: () => Object.values(this.options.settings?.secrets(manifest.id) ?? {}) })
    process.onAnnounced = () => this.options.lifecycle?.learned?.(manifest.id)
    return deferred ? { ...read, process, providers: process.deferredProviders(), handshaken: false } : { ...read, process, providers: await process.providers(), handshaken: true }
  }

  // Refuses a plugin not made for the system core runs on, before any of it runs.
  checkPlatform({ platforms }: Pick<PluginManifest, 'platforms'>): void {
    const { platform } = this.options
    if (!platforms || !platform || pluginRunsOn(platforms, platform)) return
    throw new Error(`这个插件只支持 ${platforms.map((each) => PLUGIN_PLATFORM_NAMES[each]).join('、')}，而 Antumi 后台运行在 ${PLUGIN_PLATFORM_NAMES[platform]} 上，不能使用`)
  }

  checkOwners(manifest: PluginManifest): void {
    for (const source of manifest.contributes.sources) {
      const owner = this.registry.owners[source.id]
      const migratingJira = source.id === 'jira' && owner === 'builtin' && manifest.id === 'antumi.jira'
      if ((owner && owner !== manifest.id && !migratingJira) || this.options.builtins.some((provider) => provider.id === source.id)) throw new Error(`来源 ${source.id} 已被占用`)
    }
    const old = this.find(manifest.id)
    // A dev plugin's sources change as its author writes them.
    if (old && !old.dev && !isDeepStrictEqual(old.manifest.contributes.sources.map((source) => source.id).sort(), manifest.contributes.sources.map((source) => source.id).sort())) throw new Error('首版不支持更新时增删来源 ID')
  }

  async validateSettings(candidate: Loaded): Promise<void> {
    for (const provider of candidate.providers) {
      const defaults = Object.fromEntries(provider.settings.flatMap((field) => field.default === undefined ? [] : [[field.key, field.default]]))
      for (const saved of this.options.config.list().filter((entry) => entry.provider === provider.id)) {
        const values = { ...defaults, ...saved.settings }
        for (const field of provider.settings) if (field.required && !values[field.key]) throw new Error(`新版本需要设置 ${field.label}，请先配置`)
        const normalized = await provider.normalizeSettings(values)
        if (!isDeepStrictEqual(normalized, values)) throw new Error('新版本会改变已有设置，首版只支持兼容更新')
      }
    }
  }

  // candidate: what runs now, none while it is off; checked: the version whose settings are held to
  // the saved ones, which is the candidate unless one prepared while off is given.
  // Of the plugins declaring memory only one is ever on. switchedOn: the user turned this one on, which
  // turns the other off in the same step; its id is returned. Coming in any other way (installed, or
  // updated into declaring memory) beside one that is on, it comes in off.
  async activate(record: Installed, candidate?: Loaded, checked: Loaded | undefined = candidate, switchedOn = false): Promise<string | undefined> {
    const { settings, data, lifecycle, promptContext, memory, beforeTool, hooks } = this.options
    const id = record.manifest.id
    const before = this.find(id)
    if (before?.manifest.version !== record.manifest.version) record = { ...record, update: undefined }
    if (checked?.handshaken) record = { ...record, handshakeVersion: record.manifest.version }
    const on = record.manifest.contributes.memory && record.enabled ? this.registry.plugins.find((entry) => entry.manifest.id !== id && entry.enabled && entry.manifest.contributes.memory) : undefined
    const other = switchedOn ? on : undefined
    if (on && !other) {
      record = { ...record, enabled: false }
      candidate = undefined
    }
    const ids = [record, ...(other ? [other] : [])].flatMap((each) => each.manifest.contributes.sources.map((source) => source.id))
    await this.options.sources.pause(ids)
    try {
      // A dev plugin's settings change as it is written: saved ones are not held to the old shape.
      if (checked && !record.dev) await this.validateSettings(checked)
      const parted = !before && await this.partFromLast(record)
      const { [id]: _back, ...departed } = this.registry.departed ?? {}
      const { [id]: sites = [], ...departedSites } = this.registry.departedSites ?? {}
      const lastNamespace = this.browserNamespace(id)
      const next: Registry = {
        ...this.registry,
        departed,
        departedSites,
        // New sessions, not only cleared ones: the app that holds the old may be closed now.
        ...(parted ? { browserSessions: { ...this.registry.browserSessions, [id]: randomUUID() } } : {}),
        // An update or a switch keeps the plugin where it was; only a new one goes last.
        plugins: this.registry.plugins.some((entry) => entry.manifest.id === id)
          ? this.registry.plugins.map((entry) => entry.manifest.id === id ? record : entry === other ? { ...entry, enabled: false } : entry)
          : [...this.registry.plugins, record],
        owners: withOwners(this.registry.owners, record)
      }
      await this.save(next)
      this.registry = next
      if (parted) this.clearBrowserSessions(id, [...sites, ...record.manifest.browserSites ?? []], lastNamespace)
      // A new version's settings: what it no longer declares goes.
      await settings?.retain(id, record.manifest.contributes.settings ?? [], before?.manifest.contributes.settings ?? []).catch((error: unknown) => console.error(`[plugins] settings of ${id} could not be updated: ${message(error)}`))
      this.loaded.get(id)?.process?.stop()
      if (candidate) this.loaded.set(id, candidate)
      else this.loaded.delete(id)
      if (other) await this.turnedOff(other.manifest.id)
      // checked was read from record's manifest; without it (turned off) the manifest is unchanged.
      if (checked) this.keepIcon(id, checked.icon)
      this.problems.delete(id)
      // Turned on or off, or a new version: what failed before no longer counts against delivery.
      lifecycle?.reset(id)
      promptContext?.reset(id)
      memory?.reset(id)
      beforeTool?.reset(id)
      // What an earlier install of it left, so that uninstalling asks about it.
      if (!before) await data?.refresh([id])
      if (this.isOn(record)) await hooks.apply(record)
      else await hooks.withdraw(id, false)
    } finally { this.publish(ids) }
    // A dev plugin's reloads are not versions: it is told once, when first registered.
    if (candidate && record.enabled) {
      try {
        if (!before) lifecycle?.installed(id)
        else if (!record.dev && before.manifest.version !== record.manifest.version) lifecycle?.updated(id, before.manifest.version)
      } catch (error) { console.error(`[plugins] telling ${id} it was installed or updated failed: ${message(error)}`) }
    }
    return other?.manifest.id
  }

  // What activate does for one turned off, for one that goes off with another's change.
  private async turnedOff(id: string): Promise<void> {
    const { lifecycle, promptContext, memory, beforeTool, hooks } = this.options
    this.loaded.get(id)?.process?.stop()
    this.loaded.delete(id)
    this.problems.delete(id)
    lifecycle?.reset(id)
    promptContext?.reset(id)
    memory?.reset(id)
    beforeTool?.reset(id)
    await hooks.withdraw(id, false)
  }

  // Where the plugin last uninstalled under an id came from; undefined when that was not kept.
  departedOrigin(id: string): Installed['origin'] | undefined { return this.registry.departed?.[id] }

  // Whether a package comes from where the last plugin of its id did. One whose origin was not kept
  // (removed by an older core, or built into Antumi then) counts as bundled: only the market's own
  // takes over.
  returns(id: string, origin: Installed['origin']): boolean {
    return origin.kind !== 'bundled' && this.options.sameOrigin(id, this.departedOrigin(id) ?? { kind: 'bundled' }, origin)
  }

  // Sources outlive their plugin with the user's sign-in on them. The next plugin of that id gets it
  // only when it comes from where the last one did; any other starts signed out.
  // True when it does not come from there.
  private async partFromLast(record: Installed): Promise<boolean> {
    const { manifest: { id, contributes }, origin } = record
    if (this.returns(id, origin)) return false
    // Those it leaves out too: a later version of it could name them, and would then match its own origin.
    const owned = Object.keys(this.registry.owners).filter((source) => this.registry.owners[source] === id)
    for (const source of new Set([...owned, ...contributes.sources.map((each) => each.id)])) await this.options.sources.forgetCredentials(source)
    return true
  }

  // Signs the plugins that had this id before out of the built-in browser. Not waited for: nothing
  // names these sessions any more, so with no app open they are only left on disk.
  private clearBrowserSessions(id: string, sites: readonly PluginBrowserSite[], namespace: string): void {
    const { browser } = this.options
    if (!browser) return
    for (const [key, site] of new Map(sites.map((site) => [pluginBrowserKey(id, site, namespace), site]))) {
      void browser.pluginSession({ key, site, request: { action: 'disconnect', site: site.id } })
        .catch((error: unknown) => console.error(`[plugins] an earlier ${id}'s browser sign-in to ${site.origin} could not be cleared: ${message(error)}`))
    }
  }

  // A dev plugin that no longer loads keeps its record and says why: it stops serving, and its
  // skills, servers or commands from the last good load go, until a load succeeds.
  async fail(record: Installed, error: unknown): Promise<void> {
    const id = record.manifest.id
    const ids = record.manifest.contributes.sources.map((source) => source.id)
    await this.options.sources.pause(ids)
    try {
      this.loaded.get(id)?.process?.stop()
      this.loaded.delete(id)
      this.problems.set(id, message(error))
      await this.options.hooks.withdraw(id, false)
    } finally { this.publish(ids) }
  }

  // Uninstalled: off the records, its process stopped, what it contributed forgotten. Its files,
  // settings and data are the caller's to remove.
  async remove(record: Installed): Promise<void> {
    const id = record.manifest.id
    const ids = record.manifest.contributes.sources.map((source) => source.id)
    await this.options.sources.pause(ids)
    try {
      const next = { ...this.registry, plugins: this.registry.plugins.filter((plugin) => plugin.manifest.id !== id), departed: { ...this.registry.departed, [id]: record.origin }, departedSites: { ...this.registry.departedSites, [id]: record.manifest.browserSites ?? [] } }
      await this.save(next)
      this.registry = next
      const process = this.loaded.get(id)?.process
      process?.stop()
      this.loaded.delete(id)
      // One that stays is given time to tidy up, and must not write where its data is being deleted.
      if (record.manifest.contributes.background) await process?.ended()
      this.problems.delete(id)
      this.icons.delete(id)
      this.runs.forget(id)
      await this.options.hooks.withdraw(id, true)
    } finally { this.publish(ids) }
  }

  // ids: the sources whose providers changed, resumed by replaceProviders.
  publish(ids: readonly string[]): void {
    this.options.sources.replaceProviders([...this.options.builtins, ...this.registry.plugins.flatMap((record) => this.loaded.get(record.manifest.id)?.providers ?? [])], ids)
    this.options.hooks.published()
  }
}

function withOwners(owners: Registry['owners'], record: Installed): Registry['owners'] {
  const id = record.manifest.id
  // A dev plugin may drop a source it declared before.
  const kept = record.dev ? Object.fromEntries(Object.entries(owners).filter(([, owner]) => owner !== id)) : owners
  return { ...kept, ...Object.fromEntries(record.manifest.contributes.sources.map((source) => [source.id, id])) }
}

function message(error: unknown): string { return error instanceof Error ? error.message : String(error) }
