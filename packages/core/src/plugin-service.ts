import { rcompare } from 'semver'
import { type PluginBackgroundState, type PluginMemoryAnswer, type PluginBeforeToolAnswer, type PluginToolCall, type PluginApproval, type PluginView, type PluginViewTarget, type PluginMentionAnswer, type PluginTool, type PluginToolArgs, type PluginToolResult, type PluginMentionRequest, type PluginPromptContextAnswer, type PluginQuotaReading, type PluginCheckinClaim, type PluginCheckinInspection, type PluginCheckinReceipt, type PluginCommandArgs, type PluginCommandResult, type PluginSettingsChange, type PluginSettingsState, type InterfaceLanguage, type PluginEvent, type PluginInfo, type PluginInspection, type PluginManifest, type PluginMarket, type PluginPageFiles, type PluginRunLog, type PluginInstallSource, type PluginKeptDataChoice, pluginContributions, pluginPlatform, type PluginStyleFiles, type PluginSwitched, type PluginsState, type RecommendedPlugin } from '@antumi/protocol'
import type { PluginBackgroundTarget } from './plugin-backgrounds'
import type { BrowserService } from './browser-service'
import { PluginCalls, type PluginBeforeToolTarget, type PluginMemoryAsk, type PluginMemoryTarget, type PluginPromptContextTarget } from './plugin-calls'
import type { PluginQuotaTarget } from './plugin-quotas'
import type { PluginCheckinTarget } from './plugin-checkins'
import type { PluginSendGate } from './plugin-process'
import { processMemory } from './process-memory'
import { ENGINE_FLOOR_PROBLEMS } from './plugin-package'
import type { PluginContributor } from './plugin-contributor'
import { PluginContributions } from './plugin-contributions'
import type { PluginData } from './plugin-data'
import { PluginDevMode, type DevWatch } from './plugin-dev-mode'
import type { PluginEventTarget } from './plugin-events'
import type { PluginHost } from './plugin-host'
import { PluginInstaller } from './plugin-installer'
import { flagFor } from './plugin-market'
import { described } from './plugin-record'
import { LEGACY_MANIFEST, MANIFEST_CHANGED, PluginRegistry, type PluginLifecycle } from './plugin-registry'
import type { PluginSettingsStore } from './plugin-settings'
import { Rejection } from './rejection'
import type { SourceConfigStore } from './source-config'
import type { SourceProvider } from './source-provider'
import type { SourceService } from './source-service'

export type { PluginLifecycle } from './plugin-registry'
export type { DevWatch, DevWatcher } from './plugin-dev-mode'
export type { PluginBeforeToolTarget, PluginMemoryAsk, PluginMemoryTarget, PluginPromptContextTarget } from './plugin-calls'

// host, data and settings: the host channel, each plugin's data and its settings (features
// plugin-host and plugin-settings). Without them calls carry no context and offer no host.
// targets: why a plugin could not read a view's task or conversation (plugin-targets.ts), null
// when it could; without it no view call takes a target.
// promptContext: whose prompt context is paused after failures (PluginPromptContext), and forgiving it.
// memory: the same of the memory store (PluginMemory).
// beforeTool: the same of who is asked before agents act (PluginBeforeTool).
// background: how the process of one that keeps it stands (PluginBackgrounds), and starting it afresh.
// sweepAfterMs: how long after load the leftovers of a crash or a busy file are swept.
// platform: the system plugins are held to, this one unless a test says another.
export type PluginServiceOptions = { watch?: DevWatch; debounceMs?: number; sweepAfterMs?: number; platform?: NodeJS.Platform; host?: PluginHost; data?: PluginData; settings?: PluginSettingsStore; events?: PluginLifecycle; targets?: (manifest: PluginManifest, target: PluginViewTarget) => string | null; promptContext?: Pausable; memory?: Pausable; beforeTool?: Pausable; background?: { state(id: string): PluginBackgroundState | null; restart(id: string): void } }
type Pausable = { paused(id: string): { error: string; at: number } | null; reset(id: string): void }

// The plugins as callers see them: one entry point over the registry (installed records, processes,
// the serialize queue), installation, dev mode, contributions and runtime calls. It wires them
// together, composes the listing clients get and keeps the order close follows.
export class PluginService {
  private readonly registry: PluginRegistry
  private readonly contributions: PluginContributions
  private readonly installer: PluginInstaller
  private readonly dev: PluginDevMode
  private readonly calls: PluginCalls
  private loadedOnce = false
  private readonly data?: PluginData
  private readonly settingsStore?: PluginSettingsStore
  private readonly lifecycle?: PluginLifecycle
  private readonly promptContext?: PluginServiceOptions['promptContext']
  private readonly memory?: PluginServiceOptions['memory']
  private readonly beforeTool?: PluginServiceOptions['beforeTool']
  private readonly background?: PluginServiceOptions['background']

  constructor(
    root: string,
    interfaceVersion: string,
    sources: SourceService,
    config: SourceConfigStore,
    builtins: readonly SourceProvider[],
    private readonly changed: (plugins: PluginInfo[]) => void = () => {},
    browser?: Pick<BrowserService, 'pluginSession'>,
    options: PluginServiceOptions = {}
  ) {
    this.data = options.data
    this.settingsStore = options.settings
    this.lifecycle = options.events
    this.promptContext = options.promptContext
    this.memory = options.memory
    this.beforeTool = options.beforeTool
    this.background = options.background
    this.registry = new PluginRegistry(root, interfaceVersion, {
      sources, config, builtins, settings: options.settings, lifecycle: options.events, promptContext: options.promptContext, memory: options.memory, beforeTool: options.beforeTool, browser, data: options.data, platform: pluginPlatform(options.platform ?? process.platform),
      sameOrigin: (id, from, to) => this.installer.sameOrigin(id, from, to),
      hooks: {
        apply: (record) => this.contributions.apply(record),
        withdraw: (id, forget) => this.contributions.withdraw(id, forget),
        published: () => {
          this.dev.syncWatchers()
          this.announce()
        }
      }
    })
    this.dev = new PluginDevMode(this.registry, { interfaceVersion, info: (id) => this.info(id), foreignData: (id, origin, choice) => this.installer.foreignData(id, origin, choice), data: options.data, watch: options.watch, debounceMs: options.debounceMs })
    this.contributions = new PluginContributions(this.registry, () => this.announce())
    this.installer = new PluginInstaller(this.registry, {
      root, interfaceVersion, requireDevMode: () => this.dev.requireOn(),
      listing: { list: () => this.list(), info: (id) => this.info(id), changed: (plugins) => this.changed(plugins) },
      lifecycle: options.events, settings: options.settings, data: options.data, sweepAfterMs: options.sweepAfterMs
    })
    this.calls = new PluginCalls(this.registry, { host: options.host, data: options.data, settings: options.settings, targets: options.targets, browser })
    this.data?.watch(() => { if (!this.registry.closing) this.announce() })
  }

  async load(): Promise<void> {
    await this.registry.load()
    this.loadedOnce = true
    // Nothing is known of what is installed, so nothing is caught up with or swept.
    if (this.registry.unreadable) return
    void this.data?.refresh(this.registry.plugins.map((record) => record.manifest.id)).catch(() => {})
    // Off the startup path: contributors catch up with plugins removed, or added before they existed.
    void this.registry.serialize(() => this.contributions.reconcile()).catch(() => {})
    this.installer.scheduleSweep()
  }

  // One per kind of contribution. One added after load() catches up on its own.
  addContributor(contributor: PluginContributor): void {
    this.contributions.add(contributor)
    if (this.loadedOnce) void this.registry.serialize(() => this.contributions.reconcile([contributor])).catch(() => {})
  }

  async close(): Promise<void> {
    this.registry.markClosing()
    this.installer.stopSweep()
    this.dev.syncWatchers()
    this.registry.stopProcesses()
    await this.installer.checksEnded()
    await this.registry.drain()
    this.registry.stopProcesses()
  }

  // Never with records that could not be read: an empty list reads as every plugin uninstalled, to
  // core's own stores (badges) and to clients (a plugin's palette they wear).
  private announce(): void {
    if (!this.registry.unreadable) this.changed(this.list())
  }

  state(): PluginsState {
    const { unreadable, allOff } = this.registry
    return { ...(allOff ? { allOff } : {}), ...(unreadable ? { unreadable } : {}) }
  }

  setAllOff(off: boolean): Promise<PluginsState> {
    return this.registry.serialize(async () => {
      await this.registry.setAllOff(off)
      if (!off) await this.contributions.reconcile()
      return this.state()
    })
  }

  list(): PluginInfo[] {
    this.registry.requireReadable()
    const flagged = this.installer.flagged()
    const memoryOn = this.registry.memoryOn()?.manifest.id
    return this.registry.plugins.map((record) => {
      const skipped = this.registry.isOn(record) ? this.contributions.skippedOf(record.manifest.id) : undefined
      const verified = record.verified?.find((entry) => entry.version === record.manifest.version)
      const flag = flagFor(record.manifest.id, record.manifest.version, flagged)
      const update = this.installer.updateOf(record)
      const problem = this.registry.problem(record.manifest.id) ?? null
      const manifestRecovery = problem === LEGACY_MANIFEST && this.installer.canVerify(record) ? 'verify'
        : problem !== null && (problem === MANIFEST_CHANGED || problem === LEGACY_MANIFEST || ENGINE_FLOOR_PROBLEMS.has(problem)) ? 'reinstall' : undefined
      const eventsPaused = this.lifecycle?.paused(record.manifest.id)
      const promptContextPaused = this.promptContext?.paused(record.manifest.id)
      const memoryPaused = this.memory?.paused(record.manifest.id)
      const beforeToolPaused = this.beforeTool?.paused(record.manifest.id)
      // Off, it may still be on its way out.
      const backgroundState = record.manifest.contributes.background && this.registry.isOn(record) ? this.background?.state(record.manifest.id) : undefined
      return {
        id: record.manifest.id, version: record.manifest.version, sources: record.manifest.contributes.sources, pages: record.manifest.contributes.pages,
        enabled: this.registry.isOn(record), ...(this.registry.allOff ? { ownEnabled: record.enabled } : {}), versions: [...record.versions].sort(rcompare), origin: record.origin,
        problem, ...(manifestRecovery ? { manifestRecovery } : {}),
        ...(update ? { update } : {}),
        ...described(record.manifest, this.registry.icon(record.manifest.id)),
        contributions: pluginContributions(record.manifest),
        ...(skipped ? { skipped } : {}),
        ...(record.dev ? { dev: true as const } : {}),
        ...(verified ? { scanned: { version: verified.version, at: verified.scanned.at } } : {}),
        ...(flag ? { flagged: { reason: flag.reason, reasonEn: flag.reasonEn } } : {}),
        ...this.declared(record.manifest),
        ...(this.data ? { hasData: this.data.hasData(record.manifest.id) || backgroundState?.state === 'running' } : {}),
        ...(eventsPaused ? { eventsPaused } : {}),
        ...(promptContextPaused ? { promptContextPaused } : {}),
        ...(memoryPaused ? { memoryPaused } : {}),
        ...(memoryOn && !record.enabled && record.manifest.contributes.memory ? { memoryTurnsOff: memoryOn } : {}),
        ...(beforeToolPaused ? { beforeToolPaused } : {}),
        ...(backgroundState ? { backgroundState } : {})
      }
    })
  }

  // What else the manifest declares, file viewers aside to run in its backend, each left out when there is none.
  private declared(manifest: PluginManifest) {
    const { settings = [], events = [], schedules = [], commands = [], menus, views = [], fileViewers = [], mentions = [], promptContext, memory, beforeTool, background, quotas = [], checkins = [], tools = [] } = manifest.contributes
    return {
      ...(views.length > 0 ? { views } : {}),
      ...(fileViewers.length > 0 ? { fileViewers } : {}),
      ...(mentions.length > 0 ? { mentions } : {}),
      ...(promptContext ? { promptContext } : {}),
      ...(memory ? { memory } : {}),
      ...(beforeTool ? { beforeTool } : {}),
      ...(background ? { background } : {}),
      ...(quotas.length > 0 ? { quotas } : {}),
      ...(checkins.length > 0 ? { checkins } : {}),
      ...(tools.length > 0 ? { tools } : {}),
      ...(settings.length > 0 ? { settings } : {}),
      ...(events.length > 0 ? { events } : {}),
      ...(schedules.length > 0 ? { schedules } : {}),
      ...(commands.length > 0 ? { commands } : {}),
      ...(menus && Object.values(menus).some((ids) => ids.length > 0) ? { menus } : {}),
      ...(this.settingsStore?.missing(manifest.id, settings) ? { settingsMissing: true as const } : {})
    }
  }

  // What this core remembers of the plugin's calls.
  runs(id: string): PluginRunLog {
    this.registry.record(id)
    return this.registry.runs.read(id)
  }

  // The same with the memory its staying process holds, which takes asking the system.
  async runsNow(id: string): Promise<PluginRunLog> {
    this.registry.record(id)
    const pid = this.registry.runs.runningPid(id)
    const memoryBytes = pid === undefined ? null : await processMemory(pid)
    const log = this.runs(id)
    return log.running && memoryBytes !== null ? { ...log, running: { ...log.running, memoryBytes } } : log
  }

  // What a client says its interface is in, for the calls that come from no client.
  rememberLanguage(language: InterfaceLanguage | undefined): void { this.registry.rememberLocale(language) }

  // The listing changed without the service changing it (a plugin's events were paused).
  refresh(): void {
    if (!this.registry.closing) this.announce()
  }

  resumeEvents(id: string): PluginInfo {
    this.registry.record(id)
    this.lifecycle?.reset(id)
    this.announce()
    return this.info(id)
  }

  resumePromptContext(id: string): PluginInfo {
    this.registry.record(id)
    this.promptContext?.reset(id)
    this.announce()
    return this.info(id)
  }

  resumeMemory(id: string): PluginInfo {
    this.registry.record(id)
    this.memory?.reset(id)
    this.announce()
    return this.info(id)
  }

  resumeBeforeTool(id: string): PluginInfo {
    this.registry.record(id)
    this.beforeTool?.reset(id)
    this.announce()
    return this.info(id)
  }

  resumeBackground(id: string): PluginInfo {
    this.registry.record(id)
    this.background?.restart(id)
    return this.info(id)
  }

  settings(id: string): PluginSettingsState {
    try {
      const store = this.requireSettings()
      return store.state(id, this.registry.record(id).manifest.contributes.settings ?? [])
    } catch (error) { throw error instanceof Rejection ? error : new Rejection('plugin-failed', this.message(error)) }
  }

  // The folders its user picked in its settings, none for a plugin that is gone.
  folders(id: string): string[] {
    return this.settingsStore?.folders(id, this.registry.find(id)?.manifest.contributes.settings ?? []) ?? []
  }

  saveSettings(id: string, values: PluginSettingsChange): Promise<PluginSettingsState> {
    return this.registry.serialize(async () => {
      const state = await this.requireSettings().save(id, this.registry.record(id).manifest.contributes.settings ?? [], values)
      // A corrected key counts from the next message.
      this.memory?.reset(id)
      // It was started with the old ones.
      this.background?.restart(id)
      this.announce()
      return state
    })
  }

  private requireSettings(): PluginSettingsStore {
    if (!this.settingsStore) throw new Error('插件设置不可用')
    return this.settingsStore
  }

  market(refresh = false): Promise<PluginMarket> {
    return this.installer.market(refresh)
  }

  authorAvatar(author: string): Promise<string | null> {
    return this.installer.authorAvatar(author)
  }

  recommended(): Promise<RecommendedPlugin[]> {
    return this.installer.recommended()
  }

  installRecommended(id: string): Promise<PluginInfo> {
    return this.installer.installRecommended(id)
  }

  installMarket(id: string, acceptAccess = false, approval?: PluginApproval, keptData?: PluginKeptDataChoice): Promise<PluginInfo> {
    return this.installer.installMarket(id, acceptAccess, approval, keptData)
  }

  install(source: PluginInstallSource, acceptAccess = false, approval?: PluginApproval, keptData?: PluginKeptDataChoice): Promise<PluginInfo> {
    return this.installer.install(source, acceptAccess, approval, keptData)
  }

  inspect(source: PluginInstallSource): Promise<PluginInspection> {
    return this.installer.inspect(source)
  }

  inspectVersion(id: string, version: string): Promise<PluginInspection> {
    return this.installer.inspectVersion(id, version)
  }

  githubPackages(repository: string): Promise<{ tag: string, packages: string[] }> {
    return this.installer.githubPackages(repository)
  }

  update(id: string, acceptAccess = false, approval?: PluginApproval): Promise<PluginInfo> {
    return this.installer.update(id, acceptAccess, approval)
  }

  checkUpdates(refresh = false): Promise<PluginInfo[]> {
    return this.installer.checkUpdates(refresh)
  }

  setEnabled(id: string, enabled: boolean): Promise<PluginSwitched> {
    return this.installer.setEnabled(id, enabled)
  }

  rollback(id: string, version: string, acceptAccess = false, approval?: PluginApproval): Promise<PluginInfo> {
    return this.installer.rollback(id, version, acceptAccess, approval)
  }

  uninstall(id: string, deleteData = false): Promise<void> {
    return this.installer.uninstall(id, deleteData)
  }

  // The developer switch is core's setting, not a client's: the directory is on core's machine, and a
  // remote core must refuse whatever client asks.
  setDeveloperMode(on: boolean): void {
    this.dev.setOn(on)
  }

  inspectDev(directory: string): Promise<PluginInspection> {
    return this.dev.inspect(directory)
  }

  installDev(directory: string, keptData?: PluginKeptDataChoice): Promise<PluginInfo> {
    return this.dev.install(directory, keptData)
  }

  reloadDev(id: string): Promise<PluginInfo> {
    return this.dev.reload(id)
  }

  styleFiles(id: string): Promise<PluginStyleFiles> {
    return this.calls.styleFiles(id)
  }

  pageFiles(id: string, page: string): Promise<PluginPageFiles> {
    return this.calls.pageFiles(id, page)
  }

  pageCall(id: string, page: string, method: string, params: unknown, showTab?: (tabId: string) => void, locale?: InterfaceLanguage): Promise<{ result: unknown }> {
    return this.calls.pageCall(id, page, method, params, showTab, locale)
  }

  eventTargets(): PluginEventTarget[] {
    return this.calls.eventTargets()
  }

  enabledManifest(id: string): PluginManifest | null {
    return this.calls.enabledManifest(id)
  }

  promptContextTargets(): PluginPromptContextTarget[] {
    return this.calls.promptContextTargets()
  }

  askPromptContext(id: string, conversationId: string, text: string, signal: AbortSignal): Promise<PluginPromptContextAnswer> {
    return this.calls.askPromptContext(id, conversationId, text, signal)
  }

  memoryStore(): PluginMemoryTarget | null {
    return this.calls.memoryStore()
  }

  recallMemory(id: string, ask: PluginMemoryAsk, signal: AbortSignal): Promise<PluginMemoryAnswer> {
    return this.calls.recallMemory(id, ask, signal)
  }

  rememberMessage(id: string, ask: PluginMemoryAsk, signal: AbortSignal): Promise<void> {
    return this.calls.rememberMessage(id, ask, signal)
  }

  quotaTargets(): PluginQuotaTarget[] {
    return this.calls.quotaTargets()
  }

  readQuota(id: string, quota: string, signal: AbortSignal): Promise<PluginQuotaReading> {
    return this.calls.readQuota(id, quota, signal)
  }

  checkinTargets(): PluginCheckinTarget[] {
    return this.calls.checkinTargets()
  }

  inspectCheckin(id: string, checkin: string, signal: AbortSignal): Promise<PluginCheckinInspection> {
    return this.calls.inspectCheckin(id, checkin, signal)
  }

  claimCheckin(id: string, checkin: string, claim: PluginCheckinClaim, gate: PluginSendGate, signal: AbortSignal): Promise<PluginCheckinReceipt> {
    return this.calls.claimCheckin(id, checkin, claim, gate, signal)
  }

  beforeToolTargets(): PluginBeforeToolTarget[] {
    return this.calls.beforeToolTargets()
  }

  backgroundTargets(): PluginBackgroundTarget[] {
    return this.calls.backgroundTargets()
  }

  runBackground(id: string, signal: AbortSignal): Promise<unknown> {
    return this.calls.runBackground(id, signal)
  }

  askBeforeTool(id: string, call: PluginToolCall, signal: AbortSignal): Promise<PluginBeforeToolAnswer> {
    return this.calls.askBeforeTool(id, call, signal)
  }

  mention(id: string, request: PluginMentionRequest, locale?: InterfaceLanguage): Promise<PluginMentionAnswer> {
    return this.calls.mention(id, request, locale)
  }

  toolsOf(id: string): readonly PluginTool[] {
    return this.calls.toolsOf(id)
  }

  // Whether it is a memory store by its manifest, in use as one or not.
  declaresMemory(id: string): boolean { return this.registry.find(id)?.manifest.contributes.memory !== undefined }

  tool(id: string, name: string, args: PluginToolArgs, conversationId: string, ended?: AbortSignal): Promise<PluginToolResult> {
    return this.calls.tool(id, name, args, conversationId, ended)
  }

  deliverEvents(id: string, events: PluginEvent[], signal?: AbortSignal): Promise<void> {
    return this.calls.deliverEvents(id, events, signal)
  }

  deliverSchedule(id: string, schedule: string): Promise<void> {
    return this.calls.deliverSchedule(id, schedule)
  }

  command(id: string, command: string, args: PluginCommandArgs | undefined, locale?: InterfaceLanguage): Promise<PluginCommandResult> {
    return this.calls.command(id, command, args, locale)
  }

  view(id: string, viewId: string, target: PluginViewTarget | undefined, locale?: InterfaceLanguage): Promise<{ view: PluginView }> {
    return this.calls.view(id, viewId, target, locale)
  }

  hostReady(): boolean {
    return this.calls.hostReady()
  }

  private info(id: string): PluginInfo {
    const info = this.list().find((entry) => entry.id === id)
    if (!info) throw new Error('插件未安装')
    return info
  }

  private message(error: unknown): string { return error instanceof Error ? error.message : String(error) }
}
