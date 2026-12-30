import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { resolveUiLocale, type PluginBeforeToolAnswer, type PluginBeforeToolDeclaration, type PluginToolCall, PLUGIN_VIEW_LIMITS, pluginViewProblem, MAX_PLUGIN_PAGE_BYTES, MAX_PLUGIN_PAGE_PARAMS, type PluginCallContext, type PluginCheckinClaim, type PluginCheckinInspection, type PluginCheckinReceipt, type PluginCommandArgs, type PluginCommandResult, type PluginEvent, type PluginManifest, type PluginMemoryAnswer, type PluginMemoryDeclaration, type PluginMemoryMessage, type PluginMentionAnswer, type PluginTool, type PluginToolArgs, type PluginToolResult, type PluginMentionRequest, type PluginPageFiles, type PluginPromptContextAnswer, type PluginPromptContextDeclaration, type PluginQuotaReading, type PluginStyleFiles, type PluginView, type PluginViewTarget, type InterfaceLanguage } from '@antumi/protocol'
import type { BrowserService } from './browser-service'
import { pluginBrowserRequest } from './plugin-browser'
import { PluginCallSlots } from './plugin-call-slots'
import type { PluginData } from './plugin-data'
import type { PluginEventTarget } from './plugin-events'
import type { PluginHost } from './plugin-host'
import { packagePath } from './plugin-package'
import { masked } from './plugin-runs'
import type { PluginCheckinTarget } from './plugin-checkins'
import type { PluginBackgroundTarget } from './plugin-backgrounds'
import type { PluginHostAccess, PluginProcess, PluginSendGate } from './plugin-process'
import type { PluginQuotaTarget } from './plugin-quotas'
import type { PluginRegistry } from './plugin-registry'
import type { PluginSettingsStore } from './plugin-settings'
import { readStyleFiles } from './plugin-style-files'
import { sourceRejection } from './source-error'

const MAX_PLUGIN_COMMANDS = 2
const MAX_PLUGIN_VIEW_CALLS = 2
const VIEW_CALL_MS = 20_000
// An `@` search answers as the user types: a call, waiting included, ends within this.
const MENTION_CALL_MS = 5000
const MAX_PLUGIN_MENTION_CALLS = 2
// An agent waits on a tool: a call, waiting for its turn included, ends within this.
const TOOL_CALL_MS = 60_000
const MAX_PLUGIN_TOOL_CALLS = 2
// An enabled plugin that adds context to messages, as PluginPromptContext matches them.
export type PluginPromptContextTarget = { id: string; name: string; declaration: PluginPromptContextDeclaration }

// An enabled plugin that can be the memory store, as PluginMemory picks one.
// readsConversations: it has conversations:read, and so may be told the project a message is about.
export type PluginMemoryTarget = { id: string; declaration: PluginMemoryDeclaration; readsConversations: boolean }
// What it is asked about or handed; it is told the conversation only when it may read that one.
export type PluginMemoryAsk = { conversationId: string; text: string; at: number; project?: string }

// An enabled plugin asked before agents act, as PluginBeforeTool matches it.
export type PluginBeforeToolTarget = { id: string; name: string; declaration: PluginBeforeToolDeclaration }

export type CallRegistry = Pick<PluginRegistry, 'root' | 'browserNamespace' | 'plugins' | 'find' | 'isOn' | 'onRecord' | 'process' | 'problem' | 'directoryOf' | 'closing' | 'locale' | 'rememberLocale'>
// host, data and settings: the host channel, each plugin's data and its settings (features
// plugin-host and plugin-settings). Without them calls carry no context and offer no host.
// targets: why a plugin could not read a view's task or conversation (plugin-targets.ts), null
// when it could; without it no view call takes a target. browser: the sessions a page opens.
export type PluginCallsOptions = {
  host?: PluginHost
  data?: Pick<PluginData, 'refresh' | 'filesDirectory'>
  settings?: Pick<PluginSettingsStore, 'values' | 'secrets' | 'missing'>
  targets?: (manifest: PluginManifest, target: PluginViewTarget) => string | null
  browser?: Pick<BrowserService, 'pluginSession'>
}

// What runs in an enabled plugin's files once loaded: its pages and their calls, its style files,
// and its backend's views, commands, mentions, tools, prompt context, memory, quotas, check-ins, events and schedules, each checked
// against its manifest and bounded per plugin. It only reads the registry, but for the last
// interface language a client used.
export class PluginCalls {
  private readonly pageCalls = new Map<string, number>()
  private readonly commandCalls = new Map<string, number>()
  // View calls in flight per plugin, by what they fetch: an identical request joins the one running.
  private readonly viewCalls = new Map<string, Map<string, Promise<{ view: PluginView }>>>()
  private readonly mentionCalls = new Map<string, PluginCallSlots>()
  private readonly toolCalls = new Map<string, PluginCallSlots>()
  private readonly host?: PluginHost
  private readonly data?: PluginCallsOptions['data']
  private readonly settings?: PluginCallsOptions['settings']
  private readonly targets?: PluginCallsOptions['targets']
  private readonly browser?: PluginCallsOptions['browser']

  constructor(private readonly registry: CallRegistry, options: PluginCallsOptions = {}) {
    this.host = options.host
    this.data = options.data
    this.settings = options.settings
    this.targets = options.targets
    this.browser = options.browser
  }

  // A page, or a frame view, which is framed as a page is, by its id.
  private page(id: string, page: string) {
    const record = this.framing(id)
    const frame = record.manifest.contributes.views?.find((view) => view.id === page && view.render === 'frame')
    const declaration = record.manifest.contributes.pages.find((entry) => entry.id === page) ?? (frame?.entry ? { entry: frame.entry } : undefined)
    if (!declaration) throw new Error('插件未声明这个页面')
    const runtime = this.registry.process(id)
    if (!runtime) throw new Error(this.registry.problem(id) ?? '插件未加载')
    return { record, declaration, runtime }
  }

  private framing(id: string) {
    if (this.registry.closing) throw new Error('插件服务正在关闭')
    return this.registry.onRecord(id)
  }

  // A file viewer, which runs without a backend: only a plugin core refused to load has none to show.
  private viewer(id: string, page: string) {
    const record = this.framing(id)
    const declaration = record.manifest.contributes.fileViewers?.find((viewer) => viewer.id === page)
    if (!declaration) return null
    const problem = this.registry.problem(id)
    if (problem) throw new Error(problem)
    return { record, declaration }
  }

  // The themes and palettes the plugin declares, for a client to take in (feature plugin-styles).
  async styleFiles(id: string): Promise<PluginStyleFiles> {
    try {
      // Held off while it is off or refused, as its other contributions are.
      const record = this.registry.onRecord(id)
      const problem = this.registry.problem(id)
      if (problem) throw new Error(problem)
      return await readStyleFiles(this.registry.directoryOf(record), record.manifest.contributes)
    } catch (error) { throw sourceRejection(error) }
  }

  async pageFiles(id: string, page: string): Promise<PluginPageFiles> {
    try {
      const viewer = this.viewer(id, page)
      const { record, declaration } = viewer ?? this.page(id, page)
      const root = record.dev ? await realpath(this.registry.directoryOf(record)) : path.join(await realpath(this.registry.root), id, record.manifest.version)
      if (await realpath(root) !== root) throw new Error('插件页面路径越界')
      const directory = path.dirname(packagePath(root, declaration.entry))
      const files: PluginPageFiles['files'] = []
      let bytes = 0
      const walk = async (folder: string, prefix: string): Promise<void> => {
        if (!(await realpath(folder)).startsWith(`${root}${path.sep}`)) throw new Error('插件页面路径越界')
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          const name = `${prefix}${entry.name}`
          const file = packagePath(directory, name)
          const info = await lstat(file)
          if (info.isDirectory()) await walk(file, `${name}/`)
          else if (info.isFile()) {
            if (files.length >= 256) throw new Error('插件页面文件超过 256 个')
            bytes += info.size
            if (bytes > MAX_PLUGIN_PAGE_BYTES) throw new Error('插件页面文件超过 8 MiB')
            if (!(await realpath(file)).startsWith(`${root}${path.sep}`)) throw new Error('插件页面路径越界')
            const data = await readFile(file)
            if (data.length !== info.size) throw new Error('插件页面文件发生改变，请重试')
            files.push({ path: name, base64: data.toString('base64') })
          } else throw new Error('插件页面不允许符号链接或特殊文件')
        }
      }
      await walk(directory, '')
      return { version: record.manifest.version, entry: path.basename(declaration.entry), ...(viewer ? { viewer: true as const } : {}), files }
    } catch (error) {
      // The plugin's folder went while it was read: removed or replaced mid-call.
      if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) throw sourceRejection(new Error('插件页面文件不可用，请重试'))
      throw sourceRejection(error)
    }
  }

  async pageCall(id: string, page: string, method: string, params: unknown, showTab?: (tabId: string) => void, locale?: InterfaceLanguage): Promise<{ result: unknown }> {
    let counted = false
    try {
      const { runtime, record } = this.page(id, page)
      const json = JSON.stringify(params)
      if (json === undefined || Buffer.byteLength(json) > MAX_PLUGIN_PAGE_PARAMS) throw new Error('插件页面参数必须是 JSON，且不超过 3 MiB')
      const calls = this.pageCalls.get(id) ?? 0
      if (calls >= 4) throw new Error('插件页面同时调用不能超过 4 个，请稍后重试')
      this.pageCalls.set(id, calls + 1)
      counted = true
      const browser = this.browser
      const context = await this.callContext(record.manifest, locale)
      return await runtime.call('page', { page, method, params, ...(context ? { context } : {}) }, undefined, undefined, browser ? async (request, signal) => {
        signal.throwIfAborted()
        const resolved = pluginBrowserRequest(record.manifest, request, this.registry.browserNamespace(id))
        const result = await browser.pluginSession(resolved)
        if (!signal.aborted && result.tabId && request.action === 'open') showTab?.(result.tabId)
        return result
      } : undefined, this.hostFor(record.manifest))
    } catch (error) { throw sourceRejection(error) }
    finally {
      if (counted) {
        // The call may have written files of its own.
        void this.data?.refresh([id]).catch(() => {})
        const remaining = (this.pageCalls.get(id) ?? 1) - 1
        if (remaining) this.pageCalls.set(id, remaining)
        else this.pageCalls.delete(id)
      }
    }
  }

  // What every call of a plugin's backend carries (PluginCallContext); none without the stores.
  private async callContext(manifest: PluginManifest, locale?: InterfaceLanguage): Promise<PluginCallContext | undefined> {
    if (!this.data || !this.settings) return undefined
    this.registry.rememberLocale(locale)
    const fields = manifest.contributes.settings ?? []
    // A client's, else the last one seen, else the system's where core runs.
    const language = locale ?? this.registry.locale ?? resolveUiLocale('system', [Intl.DateTimeFormat().resolvedOptions().locale])
    return {
      settings: this.settings.values(manifest.id, fields),
      secrets: fields.some((field) => field.type === 'secret') ? this.settings.secrets(manifest.id) : {},
      locale: resolveUiLocale('system', [language]),
      language,
      dataDir: await this.data.filesDirectory(manifest.id)
    }
  }

  // The host channel for one plugin's call, checked against its installed manifest.
  private hostFor(manifest: PluginManifest): PluginHostAccess | undefined {
    const host = this.host
    return host ? { methods: host.methods, call: (method, params, signal) => host.call({ manifest, signal }, method, params) } : undefined
  }

  // The enabled plugins with a process to call, and what each SDK announced it answers: what
  // PluginEvents works out its subscriptions and schedules from.
  eventTargets(): PluginEventTarget[] {
    return this.registry.plugins.flatMap((record) => {
      const process = this.registry.isOn(record) ? this.registry.process(record.manifest.id) : undefined
      return process ? [{ id: record.manifest.id, manifest: record.manifest, features: process.announced, ...(process.handledEvents ? { events: process.handledEvents } : {}) }] : []
    })
  }

  // An enabled plugin's manifest, started or not.
  enabledManifest(id: string): PluginManifest | null {
    const record = this.registry.find(id)
    return record && this.registry.isOn(record) ? record.manifest : null
  }

  // The enabled plugins declaring promptContext with a process to ask, less one whose SDK said it
  // does not answer context (unknown until its first start, which counts as might).
  promptContextTargets(): PluginPromptContextTarget[] {
    return this.registry.plugins.flatMap((record) => {
      const declaration = record.manifest.contributes.promptContext
      const process = this.registry.isOn(record) && declaration ? this.registry.process(record.manifest.id) : undefined
      if (!declaration || !process || (process.announced && !process.announced.includes('context'))) return []
      return [{ id: record.manifest.id, name: record.manifest.name ?? record.manifest.id, declaration }]
    })
  }

  // A matching message, for context to add to it; PluginPromptContext bounds it with signal.
  askPromptContext(id: string, conversationId: string, text: string, signal: AbortSignal): Promise<PluginPromptContextAnswer> {
    return this.backendCall(id, (runtime, context, host) => runtime.call('context', { conversationId, text, context }, signal, undefined, undefined, host))
  }

  // The memory store: the one plugin declaring memory that is on (PluginRegistry sees to there being no
  // second), told apart as promptContextTargets does. Null while it lacks a setting it requires (its
  // service's key, say); none is looked for in its place.
  memoryStore(): PluginMemoryTarget | null {
    const manifest = this.registry.plugins.find((record) => this.registry.isOn(record) && record.manifest.contributes.memory)?.manifest
    const declaration = manifest?.contributes.memory
    const process = manifest && this.registry.process(manifest.id)
    if (!declaration || !process || (process.announced && !process.announced.includes('memoryRecall')) || this.settings?.missing(manifest.id, manifest.contributes.settings ?? [])) return null
    return { id: manifest.id, declaration, readsConversations: manifest.access?.antumi.some((grant) => grant.scope === 'conversations:read') ?? false }
  }

  // A message the store is asked about; PluginMemory bounds it with signal.
  recallMemory(id: string, ask: PluginMemoryAsk, signal: AbortSignal): Promise<PluginMemoryAnswer> {
    return this.backendCall(id, (runtime, context, host) => runtime.call('memoryRecall', { ...this.memoryMessage(id, ask), context }, signal, undefined, undefined, host))
  }

  // One it is handed to keep.
  rememberMessage(id: string, ask: PluginMemoryAsk, signal: AbortSignal): Promise<void> {
    return this.backendCall(id, async (runtime, context, host) => { await runtime.call('memoryRemember', { ...this.memoryMessage(id, ask), context }, signal, undefined, undefined, host) })
  }

  private memoryMessage(id: string, { conversationId, ...message }: PluginMemoryAsk): PluginMemoryMessage {
    const readable = this.targets?.(this.registry.onRecord(id).manifest, { kind: 'conversation', id: conversationId }) === null
    return { ...message, ...(readable ? { conversationId } : {}) }
  }

  // The enabled plugins to ask before an agent acts, told apart as promptContextTargets does.
  beforeToolTargets(): PluginBeforeToolTarget[] {
    return this.registry.plugins.flatMap((record) => {
      const declaration = record.manifest.contributes.beforeTool
      const process = this.registry.isOn(record) && declaration ? this.registry.process(record.manifest.id) : undefined
      if (!declaration || !process || (process.announced && !process.announced.includes('beforeTool'))) return []
      return [{ id: record.manifest.id, name: record.manifest.name ?? record.manifest.id, declaration }]
    })
  }

  // The plugins that keep a process running, once their settings are filled in. A new version, or
  // one turned off and on, is another PluginProcess.
  backgroundTargets(): PluginBackgroundTarget[] {
    return this.registry.plugins.flatMap((record) => {
      const { id, contributes } = record.manifest
      const process = this.registry.isOn(record) && contributes.background ? this.registry.process(id) : undefined
      return process && !process.isStopped && !this.settings?.missing(id, contributes.settings ?? []) ? [{ id, runtime: process }] : []
    })
  }

  // The process a plugin keeps, for as long as it runs; PluginBackgrounds ends it with signal.
  runBackground(id: string, signal: AbortSignal): Promise<unknown> {
    return this.backendCall(id, (runtime, context, host) => runtime.call('background', { context }, signal, undefined, undefined, host))
  }

  // Something an agent is about to do; PluginBeforeTool bounds it with signal.
  askBeforeTool(id: string, call: PluginToolCall, signal: AbortSignal): Promise<PluginBeforeToolAnswer> {
    return this.backendCall(id, (runtime, context, host) => runtime.call('beforeTool', { ...call, context }, signal, undefined, undefined, host))
  }

  // An `@` source searched, or the item picked from it: one the plugin declares, about a
  // conversation it can read when one is named. Two run per plugin; the rest wait, a newer search
  // of a source replacing one of it still waiting. Waiting included, it ends within MENTION_CALL_MS.
  async mention(id: string, request: PluginMentionRequest, locale?: InterfaceLanguage): Promise<PluginMentionAnswer> {
    try {
      const record = this.registry.onRecord(id)
      if (!record.manifest.contributes.mentions?.some((source) => source.id === request.source)) throw new Error('插件没有声明这个引用来源')
      // Unknown until core first starts it; its handshake then refuses what it does not answer.
      const announced = this.registry.process(id)?.announced
      if (announced && !announced.includes('mention')) throw new Error('这个插件的版本不提供引用来源，请更新插件')
      if (request.conversationId) {
        const refusal = this.targets ? this.targets(record.manifest, { kind: 'conversation', id: request.conversationId }) : 'not-found'
        if (refusal) throw new Error(refusal === 'access-denied' ? '插件没有在访问清单里声明读取会话' : '插件看不到这个会话')
      }
      const signal = AbortSignal.timeout(MENTION_CALL_MS)
      const slots = this.mentionCalls.get(id) ?? new PluginCallSlots(MAX_PLUGIN_MENTION_CALLS)
      this.mentionCalls.set(id, slots)
      let release: () => void
      try { release = await slots.acquire(request.action === 'search' ? request.source : null, signal) }
      catch (error) {
        if (slots.idle) this.mentionCalls.delete(id)
        throw error
      }
      // Ending the process tree can outlast the deadline. Keep its slot until it exits,
      // but don't make the composer wait for cleanup.
      const call = this.backendCall(id, async (runtime, context, host) => {
        const answer = await runtime.call('mention', { ...request, context }, signal, undefined, undefined, host)
        if (request.action === 'search' ? !('items' in answer) : !('text' in answer)) throw new Error('插件返回的引用内容与请求不符')
        return answer
      }, locale).finally(() => {
        signal.onabort = null
        release()
        if (slots.idle) this.mentionCalls.delete(id)
      })
      const deadline = new Promise<never>((_, reject) => {
        signal.onabort = () => reject(new Error('插件调用超时'))
      })
      return await Promise.race([call, deadline])
    } catch (error) { throw sourceRejection(error) }
  }

  // The tools an enabled, loaded plugin gives agents, less those of one whose SDK said it answers
  // none (unknown until its first start, which counts as might).
  toolsOf(id: string): readonly PluginTool[] {
    const process = this.registry.process(id)
    if (!process || (process.announced && !process.announced.includes('tool'))) return []
    return this.enabledManifest(id)?.contributes.tools ?? []
  }

  // One of those an agent called (PluginTools checks the conversation may use it). Two run per
  // plugin and the rest wait, all within TOOL_CALL_MS. The plugin is told the conversation only when
  // it may read it. What it throws goes to the agent, so the secrets it was given are masked in it.
  async tool(id: string, name: string, args: PluginToolArgs, conversationId: string, ended?: AbortSignal): Promise<PluginToolResult> {
    let release: (() => void) | undefined
    try {
      const { manifest } = this.registry.onRecord(id)
      if (!manifest.contributes.tools?.some((tool) => tool.name === name)) throw new Error('插件没有声明这个工具')
      const readable = this.targets?.(manifest, { kind: 'conversation', id: conversationId }) === null
      const signal = AbortSignal.any([AbortSignal.timeout(TOOL_CALL_MS), ...(ended ? [ended] : [])])
      const slots = this.toolCalls.get(id) ?? new PluginCallSlots(MAX_PLUGIN_TOOL_CALLS)
      this.toolCalls.set(id, slots)
      try { release = await slots.acquire(null, signal) }
      finally { if (!release && slots.idle) this.toolCalls.delete(id) }
      return await this.backendCall(id, async (runtime, context, host) => {
        try { return await runtime.call('tool', { name, args, ...(readable ? { conversationId } : {}), context }, signal, undefined, undefined, host) }
        catch (error) { throw new Error(masked(error instanceof Error ? error.message : String(error), Object.values(context.secrets))) }
      })
    } finally {
      if (release) {
        release()
        if (this.toolCalls.get(id)?.idle) this.toolCalls.delete(id)
      }
    }
  }

  // The quotas of the enabled plugins, told apart as promptContextTargets does, less those of one
  // that still lacks a setting it requires.
  quotaTargets(): PluginQuotaTarget[] {
    const store = this.settings
    return this.registry.plugins.flatMap(({ manifest }) => {
      const { quotas = [], settings = [] } = manifest.contributes
      const process = quotas.length > 0 && this.enabledManifest(manifest.id) ? this.registry.process(manifest.id) : undefined
      if (!store || !process || (process.announced && !process.announced.includes('quota')) || store.missing(manifest.id, settings)) return []
      const given = JSON.stringify([store.values(manifest.id, settings), store.secrets(manifest.id)])
      return quotas.map(({ id }) => ({ plugin: manifest.id, id, process, settings: given }))
    })
  }

  // One of those read; PluginQuotas bounds it with signal.
  readQuota(id: string, quota: string, signal: AbortSignal): Promise<PluginQuotaReading> {
    return this.backendCall(id, (runtime, context, host) => runtime.call('quota', { id: quota, context }, signal, undefined, undefined, host))
  }

  // The check-ins of the plugins whose quotas are read, told apart as those are. The declaration is
  // everything the user's consent rests on beyond the account and the settings: a version that
  // differs in any of it is asked about again.
  checkinTargets(): PluginCheckinTarget[] {
    const quotas = this.quotaTargets()
    return this.registry.plugins.flatMap(({ manifest }) => {
      const { checkins = [], settings = [] } = manifest.contributes
      return checkins.flatMap((checkin): PluginCheckinTarget[] => {
        const read = quotas.find((quota) => quota.plugin === manifest.id && quota.id === checkin.target.quota)
        const announced = this.registry.process(manifest.id)?.announced
        if (!read || (announced && !(announced.includes('checkinInspect') && announced.includes('checkinClaim')))) return []
        const { antumi, network, files, processes, networkFromSettings = false } = manifest.access ?? { antumi: [], network: [], files: [], processes: [] }
        const declaration = JSON.stringify([
          'manual', checkin.id, checkin.target.quota, checkin.timeZone, networkFromSettings,
          antumi.map(({ scope }) => scope).sort(), [...network].sort(), files.map(({ path, mode }) => `${mode} ${path}`).sort(), [...processes].sort(), [...manifest.env].sort(),
          settings.map(({ key, type }) => `${type} ${key}`).sort()
        ])
        return [{ plugin: manifest.id, id: checkin.id, quota: checkin.target.quota, timeZone: checkin.timeZone, process: read.process, settings: read.settings, declaration }]
      })
    })
  }

  // One of those looked up; PluginCheckins bounds it with signal.
  inspectCheckin(id: string, checkin: string, signal: AbortSignal): Promise<PluginCheckinInspection> {
    return this.backendCall(id, async (runtime, context, host) => {
      const answer = await runtime.call('checkinInspect', { id: checkin, context }, signal, undefined, undefined, host)
      return { ...answer, message: shownMessage(answer.message, [...Object.values(context.secrets), answer.subject ?? '']) }
    })
  }

  // One of those claimed, sent only as gate lets it (PluginCheckins).
  claimCheckin(id: string, checkin: string, claim: PluginCheckinClaim, gate: PluginSendGate, signal: AbortSignal): Promise<PluginCheckinReceipt> {
    return this.backendCall(id, async (runtime, context, host) => {
      const answer = await runtime.call('checkinClaim', { ...claim, id: checkin, context }, signal, undefined, undefined, host, gate)
      return { ...answer, message: shownMessage(answer.message, [...Object.values(context.secrets), claim.expectedSubject, answer.subject ?? '']) }
    })
  }

  deliverEvents(id: string, events: PluginEvent[], signal?: AbortSignal): Promise<void> {
    return this.backendCall(id, async (runtime, context, host) => { await runtime.call('event', { events, context }, signal, undefined, undefined, host) })
  }

  deliverSchedule(id: string, schedule: string): Promise<void> {
    return this.backendCall(id, async (runtime, context, host) => { await runtime.call('schedule', { id: schedule, context }, undefined, undefined, undefined, host) })
  }

  // A command the user ran: one of those the plugin declares, with what they acted on, at most
  // two at a time per plugin. Its refusals reach the user as its message.
  async command(id: string, command: string, args: PluginCommandArgs | undefined, locale?: InterfaceLanguage): Promise<PluginCommandResult> {
    let counted = false
    try {
      const record = this.registry.onRecord(id)
      const declared = record.manifest.contributes.commands?.find((each) => each.id === command)
      if (!declared) throw new Error('插件没有声明这个命令')
      // What the user has not sent goes only to a command that says it reads it.
      const { draft, ...rest } = args ?? {}
      const given = args && { ...rest, ...(draft && declared.draft ? { draft } : {}) }
      if (args?.view && !record.manifest.contributes.views?.some((each) => each.id === args.view?.id)) throw new Error('插件没有声明这个视图')
      // Unknown until core first starts it (startup defers that): then try, and the handshake refuses what it does not answer.
      const refusal = () => new Error('这个插件的版本不处理命令，请更新插件')
      const announced = this.registry.process(id)?.announced
      if (announced && !announced.includes('command')) throw refusal()
      const running = this.commandCalls.get(id) ?? 0
      if (running >= MAX_PLUGIN_COMMANDS) throw new Error(`插件同时运行的命令不能超过 ${MAX_PLUGIN_COMMANDS} 个，请稍后重试`)
      this.commandCalls.set(id, running + 1)
      counted = true
      try {
        const { draft: rewritten, ...result } = await this.backendCall(id, (runtime, context, host) => runtime.call('command', { id: command, ...(given ? { args: given } : {}), context }, undefined, undefined, undefined, host), locale)
        return { ...result, ...(rewritten && given?.draft ? { draft: rewritten } : {}) }
      } catch (error) {
        // The handshake just told what it answers: say it as a refusal up front would have.
        const learned = this.registry.process(id)?.announced
        throw !announced && learned && !learned.includes('command') ? refusal() : error
      }
    } catch (error) { throw sourceRejection(error) }
    finally {
      if (counted) {
        const remaining = (this.commandCalls.get(id) ?? 1) - 1
        if (remaining) this.commandCalls.set(id, remaining)
        else this.commandCalls.delete(id)
      }
    }
  }

  // A declarative view's content now: one the plugin declares, about a target it can read (a panel's
  // task or conversation; an overview card has none). At most two calls run per plugin; a request
  // the same as one running joins it.
  async view(id: string, viewId: string, target: PluginViewTarget | undefined, locale?: InterfaceLanguage): Promise<{ view: PluginView }> {
    try {
      const record = this.registry.onRecord(id)
      const declaration = record.manifest.contributes.views?.find((view) => view.id === viewId)
      if (!declaration) throw new Error('插件没有声明这个视图')
      if (declaration.render === 'frame') throw new Error('自绘视图的文件和调用请走插件页面的接口')
      if (declaration.slot === 'overview' && target) throw new Error('概览卡片不跟随任务或会话')
      if (declaration.slot === 'panel' && !target) throw new Error('面板需要它跟随的任务或会话')
      // Unknown until core first starts it; its handshake then refuses what it does not answer.
      const announced = this.registry.process(id)?.announced
      if (announced && !announced.includes('view')) throw new Error('这个插件的版本不提供视图，请更新插件')
      if (target) {
        const refusal = this.targets ? this.targets(record.manifest, target) : 'not-found'
        if (refusal) throw new Error(refusal === 'access-denied' ? `插件没有在访问清单里声明读取${target.kind === 'task' ? '任务' : '会话'}` : `插件看不到这个${target.kind === 'task' ? '任务' : '会话'}`)
      }
      const key = JSON.stringify([viewId, target?.kind ?? null, target?.id ?? null, locale ?? null])
      const running = this.viewCalls.get(id) ?? new Map<string, Promise<{ view: PluginView }>>()
      const joined = running.get(key)
      if (joined) return await joined
      if (running.size >= MAX_PLUGIN_VIEW_CALLS) throw new Error(`插件同时取的视图不能超过 ${MAX_PLUGIN_VIEW_CALLS} 个，请稍后重试`)
      const commands = new Set((record.manifest.contributes.commands ?? []).map((command) => command.id))
      const call = this.backendCall(id, async (runtime, context, host) => {
        const view = await runtime.call('view', { id: viewId, ...(target ? { target } : {}), context }, AbortSignal.timeout(VIEW_CALL_MS), undefined, undefined, host)
        // Its shape the process checked; what needs the manifest is checked here.
        const problem = pluginViewProblem(view, PLUGIN_VIEW_LIMITS, commands)
        if (problem) throw new Error(`插件返回的视图无效：${problem}`)
        return { view }
      }, locale).finally(() => {
        running.delete(key)
        if (running.size === 0) this.viewCalls.delete(id)
      })
      running.set(key, call)
      this.viewCalls.set(id, running)
      return await call
    } catch (error) { throw sourceRejection(error) }
  }

  // No client is involved, so the context's locale is the last one a client used (callContext). The call is
  // bounded by the process's own limit for backend calls.
  private async backendCall<T>(id: string, call: (runtime: PluginProcess, context: PluginCallContext, host: PluginHostAccess | undefined) => Promise<T>, locale?: InterfaceLanguage): Promise<T> {
    if (this.registry.closing) throw new Error('插件服务正在关闭')
    const record = this.registry.onRecord(id)
    const runtime = this.registry.process(id)
    if (!runtime) throw new Error(this.registry.problem(id) ?? '插件未加载')
    const context = await this.callContext(record.manifest, locale)
    if (!context) throw new Error('插件设置不可用')
    try { return await call(runtime, context, this.hostFor(record.manifest)) }
    finally { void this.data?.refresh([id]).catch(() => {}) }
  }

  // Whether calls get a context, the host channel and settings (features plugin-host, plugin-settings).
  hostReady(): boolean {
    return Boolean(this.host && this.data && this.settings)
  }
}

// A line a plugin has for the user, as plain text without the secrets and the account it is about.
function shownMessage(message: string | undefined, secrets: readonly string[]): string | undefined {
  return masked((message ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069]+/g, ' ').trim(), secrets).slice(0, 300) || undefined
}
