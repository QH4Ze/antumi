import { PLUGIN_BACKGROUND_STOP_MS } from '../../protocol/src/plugin-background.js'
import { BEFORE_TOOL_REASON_LIMIT, type PluginBeforeToolAnswer, type PluginToolCall } from '../../protocol/src/plugin-before-tool.js'
import { createInterface } from 'node:readline'
import type { Readable, Writable } from 'node:stream'
import type { ZodError } from 'zod'
import { PLUGIN_ANSWERED_METHODS, PLUGIN_PROTOCOL_VERSION, PluginAnswer, PluginBrowserAnswer, PluginCall, PluginManifest, PluginMessage, pluginSchemas } from '../../protocol/src/plugin.js'
import { PluginBrowserRequest, PluginBrowserResult } from '../../protocol/src/plugin-browser.js'
import { PLUGIN_HOST_FEATURE, PluginHostAnswer, type PluginCallContext } from '../../protocol/src/plugin-host.js'
import type { PluginEvent, PluginEventName, PluginEventOf } from '../../protocol/src/plugin-events.js'
import type { PluginCommandArgs, PluginCommandResult } from '../../protocol/src/plugin-commands.js'
import type { PluginView, PluginViewTarget } from '../../protocol/src/plugin-views.js'
import type { PluginMentionItem, PluginMentionResolved } from '../../protocol/src/plugin-mentions.js'
import type { PluginMemoryAnswer, PluginMemoryMessage } from '../../protocol/src/plugin-memory.js'
import { PROMPT_CONTEXT_TEXT_LIMIT } from '../../protocol/src/plugin-prompt-context.js'
import { PLUGIN_TOOL_TEXT_LIMIT, type PluginToolArgs, type PluginToolResult } from '../../protocol/src/plugin-tools.js'
import type { PluginQuotaReading } from '../../protocol/src/plugin-quotas.js'
import type { PluginCheckinClaim, PluginCheckinInspection, PluginCheckinReceipt } from '../../protocol/src/plugin-checkins.js'
import { LoginNotice, LoginPrompt } from '../../protocol/src/source.js'
import { SourceError, sourceProblem } from './source-error.js'
import type { LoginSession, SourcePlugin } from './source-plugin.js'
import { hostChannel, type PluginHostClient } from './plugin-host-client.js'

// What every handler of a page, an event, a schedule or a command is given: the call's signal,
// the host channel, its settings and secrets, the interface language and its files directory.
export type PluginCallFields = {
  signal: AbortSignal
  host: PluginHostClient
  settings: PluginCallContext['settings']
  secrets: PluginCallContext['secrets']
  // The interface language, a BCP 47 tag (zh-CN, en, pt-BR): choose text for it with pickText. An
  // Antumi before it sends only zh-CN or en.
  locale: string
  // Reading it throws under an Antumi too old to give one.
  readonly dataDir: string
}
export type PluginPageContext = PluginCallFields & { browser(request: PluginBrowserRequest): Promise<PluginBrowserResult> }
export type PluginPageHandler = (params: unknown, context: PluginPageContext) => unknown | Promise<unknown>
export type PluginPages = Record<string, Record<string, PluginPageHandler>>
// A method signature, so the typed handlers below are assignable to it (method parameters compare both ways).
export type PluginEventHandler = { handle(event: PluginEvent, context: PluginCallFields): unknown | Promise<unknown> }['handle']
// A handler gets the typed data of its own event; the runtime dispatches by name through the loose PluginEventHandler.
type HandlerOf<N extends PluginEventName> = (event: PluginEventOf<N>, context: PluginCallFields) => unknown | Promise<unknown>
export type PluginEvents = { [N in PluginEventName]?: HandlerOf<N> }
export type PluginScheduleHandler = (context: PluginCallFields) => unknown | Promise<unknown>
export type PluginSchedules = Record<string, PluginScheduleHandler>
// args: what the place it ran from says, such as a menu's task; params: the args of the view
// action that ran it.
export type PluginCommandHandler = (args: PluginCommandArgs | undefined, context: PluginCallFields) => PluginCommandResult | void | Promise<PluginCommandResult | void>
export type PluginCommands = Record<string, PluginCommandHandler>
// target: the task or conversation a panel follows; absent for an overview card.
export type PluginViewFields = PluginCallFields & { target: PluginViewTarget | undefined }
export type PluginViewHandler = (context: PluginViewFields) => PluginView | Promise<PluginView>
// By view id: a declarative view's handler returns its tree; a frame view's entry is an object of
// the methods its frame calls, as a page's are.
export type PluginViews = Record<string, PluginViewHandler | Record<string, PluginPageHandler>>
// conversationId: the conversation being written in, when the plugin may read it.
export type PluginMentionFields = PluginCallFields & { conversationId: string | undefined }
// By source id: search as the user types, then resolve the item they picked to what the message carries.
export type PluginMentions = Record<string, {
  search(query: string, context: PluginMentionFields): PluginMentionItem[] | Promise<PluginMentionItem[]>
  resolve(item: string, context: PluginMentionFields): PluginMentionResolved | Promise<PluginMentionResolved>
}>
// A message the user is sending that matched contributes.promptContext; what it returns (at most
// 4000 characters) goes to the agent after the message, and nothing when it returns nothing.
export type PluginPromptContextMessage = { conversationId: string; text: string }
export type PluginPromptContextHandler = (message: PluginPromptContextMessage, context: PluginCallFields) => { title?: string; text: string } | null | void | Promise<{ title?: string; text: string } | null | void>
// The external memory store (contributes.memory). conversationId: the conversation the message is in,
// when the plugin may read it. at: when it was sent, in milliseconds since the epoch. project: the
// user's project it is about, as the absolute path of the repository's main checkout; only with
// conversations:read, and absent where there is none.
export type PluginMemory = {
  // Asked before a message of the user's goes to an agent: what it remembers that may bear on it (at
  // most 4000 characters), or nothing. The user waits, for 5 seconds at most;
  // context.signal aborts half a second before that.
  recall(message: PluginMemoryMessage, context: PluginCallFields): PluginMemoryAnswer | void | Promise<PluginMemoryAnswer | void>
  // A message the user sent, to keep. Given when, and only when, the manifest says remember: true.
  remember?(message: PluginMemoryMessage, context: PluginCallFields): unknown | Promise<unknown>
}
// What an agent is about to do that matched contributes.beforeTool. { deny } stops it, the reason going
// to the agent and the user; { note } shows the user a line on the approval card, where there is
// one; nothing leaves it as it was. Nothing it returns approves anything.
export type PluginBeforeToolHandler = (call: PluginToolCall, context: PluginCallFields) => PluginBeforeToolAnswer | void | Promise<PluginBeforeToolAnswer | void>
// The process Antumi keeps running while the plugin is on (contributes.background). Set up what it
// listens to and return: the process stays by itself until context.signal aborts, which leaves it 2
// seconds to close what it opened. host works until then. Throwing, or an error nobody catches, ends
// the process, and Antumi starts it again after a while.
export type PluginBackgroundHandler = (context: PluginCallFields) => unknown | Promise<unknown>
// conversationId: the conversation the agent works in, when the plugin may read it.
export type PluginToolFields = PluginCallFields & { conversationId: string | undefined }
// A tool an agent called. args is what its model wrote: hold it to what the tool takes before using
// it. The text returned, or thrown as an error, is what the agent reads.
export type PluginToolHandler = (args: PluginToolArgs, context: PluginToolFields) => string | PluginToolResult | Promise<string | PluginToolResult>
export type PluginTools = Record<string, PluginToolHandler>
// A quota Antumi reads every 15 minutes, or when the last reading asked (nextReadMinutes), by its id: what is left now, as plan windows, a balance or both.
export type PluginQuotaHandler = (context: PluginCallFields) => PluginQuotaReading | Promise<PluginQuotaReading>
export type PluginQuotas = Record<string, PluginQuotaHandler>
// A daily check-in, by its id. Each runs in a process of its own, so they share only what is stored.
export type PluginCheckins = Record<string, {
  // Where it stands today. Reads only: it must submit nothing.
  inspect(context: PluginCallFields): PluginCheckinInspection | Promise<PluginCheckinInspection>
  // Claims today's, submitting at most once. First check, with the session that will submit, that the
  // account is expectedSubject and the service's day expectedDay; if either is not, submit nothing
  // and return failed. Pass attemptId to a service that takes an idempotency key. Whatever is thrown
  // from here reads as maybe submitted, and is not tried again that day.
  claim(context: PluginCallFields & PluginCheckinClaim): PluginCheckinReceipt | Promise<PluginCheckinReceipt>
}>
type Handlers = Readonly<Record<string, unknown>>
const own = <T>(handlers: Readonly<Record<string, T>>, name: string): T | undefined => Object.hasOwn(handlers, name) ? handlers[name] : undefined
// Registered handlers must be exactly the declared ones, as pages are.
const matches = (handlers: Handlers, declared: readonly string[]) => new Set(declared).size === declared.length && Object.keys(handlers).length === declared.length && declared.every((name) => typeof own(handlers, name) === 'function')
// What is wrong with a result, for the author to read.
const issuesOf = (error: ZodError, whole: string) => error.issues.slice(0, 3).map((issue) => `${issue.path.join('.') || whole}: ${issue.message}`).join('; ')
// Events may be fewer than declared: one only the plugin's pages hear needs no handler, and core
// starts no process for it once the handshake says so.
const within = (handlers: Handlers, declared: readonly string[]) => Object.keys(handlers).every((name) => declared.includes(name) && typeof own(handlers, name) === 'function')

type SourceOptions = {
  manifest: unknown
  sources: readonly SourcePlugin[]
  input?: Readable
  output?: Writable
  env?: Readonly<Record<string, string | undefined>>
}

// A plugin's manifest and what it registers for it.
export type PluginRegistration = { manifest: unknown; sources?: readonly SourcePlugin[]; pages?: PluginPages; events?: PluginEvents; schedules?: PluginSchedules; commands?: PluginCommands; views?: PluginViews; mentions?: PluginMentions; tools?: PluginTools; quotas?: PluginQuotas; checkins?: PluginCheckins; promptContext?: PluginPromptContextHandler; memory?: PluginMemory; beforeTool?: PluginBeforeToolHandler; background?: PluginBackgroundHandler }
// The other end of a runtime. broken: it sent what the protocol does not allow. failed: what a call
// failed with, before send gives it in the words the other end reads.
type PluginConnection = { send(message: typeof PluginMessage._output): void; broken(): void; failed?(error: unknown): void }

export function runPlugin(options: Omit<SourceOptions, 'sources'> & PluginRegistration): { close(): void } {
  const input = options.input ?? process.stdin
  const output = options.output ?? process.stdout
  let closed = false
  let bytes = 0
  const close = () => {
    if (closed) return
    closed = true
    runtime.close()
    // Told to stop, or Antumi is gone: whatever it left open must not keep it here.
    if (input === process.stdin && runtime.stays()) setTimeout(() => process.exit(), PLUGIN_BACKGROUND_STOP_MS).unref()
    input.off('data', count)
    input.off('error', close)
    output.off('error', close)
    lines.close()
    input.pause()
  }
  const fail = () => {
    if (input === process.stdin) process.exitCode = 1
    close()
  }
  const count = (chunk: Buffer | string) => {
    bytes += Buffer.byteLength(chunk)
    if (bytes > 8 * 1024 * 1024) fail()
  }
  // Before stdin is touched: a registration that does not match the manifest throws here.
  const runtime = pluginRuntime(options, { send: (message) => { output.write(`${JSON.stringify(message)}\n`) }, broken: fail })
  const lines = createInterface({ input, crlfDelay: Infinity })
  input.on('data', count)
  input.on('error', close)
  output.on('error', close)
  lines.on('close', close)
  lines.on('line', (line) => {
    if (closed) return
    if (runtime.stays()) bytes = 0
    let raw: unknown
    try { raw = JSON.parse(line) } catch { fail(); return }
    void runtime.receive(raw)
  })
  return { close }
}

// A plugin's handlers behind the protocol, apart from what carries it: runPlugin puts it on stdin
// and stdout, testPlugin (testing.ts) in front of a host in the same process.
export function pluginRuntime(options: PluginRegistration & Pick<SourceOptions, 'env'>, connection: PluginConnection): { receive(raw: unknown): Promise<void>; stays(): boolean; close(): void } {
  const manifest = PluginManifest.parse(options.manifest)
  const registered = options.sources ?? []
  const pages = options.pages ?? {}
  const expectedPages = manifest.contributes.pages.map((page) => page.id)
  if (new Set(expectedPages).size !== expectedPages.length || Object.keys(pages).length !== expectedPages.length || expectedPages.some((id) => !Object.hasOwn(pages, id))) throw new Error('Plugin pages must match the manifest exactly')
  const events: Readonly<Record<string, PluginEventHandler | undefined>> = options.events ?? {}
  const schedules = options.schedules ?? {}
  const commands = options.commands ?? {}
  if (!within(events, manifest.contributes.events ?? [])) throw new Error('Plugin events must be ones the manifest declares')
  const handledEvents = Object.keys(events)
  if (!matches(schedules, (manifest.contributes.schedules ?? []).map((schedule) => schedule.id))) throw new Error('Plugin schedules must match the manifest exactly')
  if (!matches(commands, (manifest.contributes.commands ?? []).map((command) => command.id))) throw new Error('Plugin commands must match the manifest exactly')
  const tools = options.tools ?? {}
  if (!matches(tools, (manifest.contributes.tools ?? []).map((tool) => tool.name))) throw new Error('Plugin tools must match the manifest exactly')
  const quotas = options.quotas ?? {}
  if (!matches(quotas, (manifest.contributes.quotas ?? []).map((quota) => quota.id))) throw new Error('Plugin quotas must match the manifest exactly')
  const checkins: PluginCheckins = options.checkins ?? {}
  const declaredCheckins = (manifest.contributes.checkins ?? []).map((checkin) => checkin.id)
  if (Object.keys(checkins).length !== declaredCheckins.length || declaredCheckins.some((id) => {
    const checkin = own(checkins, id)
    return typeof checkin !== 'object' || checkin === null || typeof checkin.inspect !== 'function' || typeof checkin.claim !== 'function'
  })) throw new Error('Plugin check-ins must match the manifest exactly: inspect and claim for each')
  const views: PluginViews = options.views ?? {}
  const declaredViews = manifest.contributes.views ?? []
  if (Object.keys(views).length !== declaredViews.length || declaredViews.some((view) => {
    const handler = own(views, view.id)
    return view.render === 'declarative' ? typeof handler !== 'function' : typeof handler !== 'object' || handler === null || Object.values(handler).some((method) => typeof method !== 'function')
  })) throw new Error('Plugin views must match the manifest exactly: a function for a declarative view, an object of methods for a frame view')
  const mentions: PluginMentions = options.mentions ?? {}
  const declaredMentions = (manifest.contributes.mentions ?? []).map((source) => source.id)
  if (Object.keys(mentions).length !== declaredMentions.length || declaredMentions.some((id) => {
    const source = own(mentions, id)
    return typeof source !== 'object' || source === null || typeof source.search !== 'function' || typeof source.resolve !== 'function'
  })) throw new Error('Plugin mentions must match the manifest exactly: search and resolve for each source')
  const promptContext = options.promptContext
  if ((typeof promptContext === 'function') !== (manifest.contributes.promptContext !== undefined)) throw new Error('A promptContext handler goes with contributes.promptContext, and only with it')
  const memory = options.memory
  const declaredMemory = manifest.contributes.memory
  if ((typeof memory?.recall === 'function') !== (declaredMemory !== undefined)) throw new Error('A memory.recall handler goes with contributes.memory, and only with it')
  if ((typeof memory?.remember === 'function') !== (declaredMemory?.remember === true)) throw new Error('A memory.remember handler goes with remember: true in contributes.memory, and only with it')
  const beforeTool = options.beforeTool
  if ((typeof beforeTool === 'function') !== (manifest.contributes.beforeTool !== undefined)) throw new Error('A beforeTool handler goes with contributes.beforeTool, and only with it')
  const background = options.background
  if ((typeof background === 'function') !== (manifest.contributes.background !== undefined)) throw new Error('A background handler goes with contributes.background, and only with it')
  // A frame view's methods, by its id; called as a page's are.
  const framed = (id: string): Record<string, PluginPageHandler> | undefined => {
    const handlers = declaredViews.some((view) => view.id === id && view.render === 'frame') ? own(views, id) : undefined
    return typeof handlers === 'object' ? handlers : undefined
  }
  const sources = new Map(registered.map((source) => [source.id, source]))
  const expected = manifest.contributes.sources.map((source) => source.id)
  if (sources.size !== registered.length || new Set(expected).size !== expected.length || sources.size !== expected.length || expected.some((id) => !sources.has(id))) {
    throw new Error('Plugin sources must match the manifest exactly')
  }
  if (manifest.contributes.sources.some((entry) => entry.commentSync === 1 && !sources.get(entry.id)?.comments)) throw new Error('Comment sync capability requires a comments implementation')
  if (manifest.contributes.sources.some((entry) => { const source = sources.get(entry.id); return entry.writeback === 1 && !(source?.transitions && source.transition && (source.comment || entry.writebackComment === false)) })) throw new Error('Writeback capability requires transitions, transition and comment implementations')
  if (manifest.contributes.sources.some((entry) => entry.commentMentions === 1 && (entry.writeback !== 1 || !sources.get(entry.id)?.comment))) throw new Error('Comment mentions capability requires writeback and a comment implementation')
  if (manifest.contributes.sources.some((entry) => entry.credentialRenewal === 1 && !sources.get(entry.id)?.renewCredential)) throw new Error('Credential renewal capability requires a renewCredential implementation')
  const env = options.env ?? process.env
  const controller = new AbortController()
  let closed = false
  let busy = false
  let handshaken = false
  let called = false
  let staying = false
  let counter = 0
  let pending: { id: string; resolve(value: string): void; reject(error: Error): void } | undefined
  let browserSupported = false
  let binarySupported = false
  let hostSupported = false
  let saidMethods: string[] | undefined
  let host: ReturnType<typeof hostChannel> | undefined
  let browserPending: { id: string; resolve(value: PluginBrowserResult): void; reject(error: Error): void } | undefined
  const close = () => {
    if (closed) return
    closed = true
    controller.abort()
    pending?.reject(new SourceError('login-cancelled', '登录已取消'))
    pending = undefined
    browserPending?.reject(new SourceError('request-failed', '浏览器请求已取消'))
    browserPending = undefined
    host?.close()
  }
  const send = (message: unknown) => {
    if (!closed) connection.send(PluginMessage.parse(message))
  }

  async function dispatch(request: typeof PluginCall._output): Promise<unknown> {
    if (request.method === 'handshake') {
      const { protocolVersion, features, hostMethods } = pluginSchemas.handshake.params.parse(request.params)
      if (handshaken || protocolVersion !== PLUGIN_PROTOCOL_VERSION) throw new SourceError('request-failed', '不支持的插件协议版本')
      handshaken = true
      browserSupported = features?.includes('browser-sessions') ?? false
      binarySupported = features?.includes('browser-binary') ?? false
      hostSupported = features?.includes(PLUGIN_HOST_FEATURE) ?? false
      saidMethods = hostMethods
      return pluginSchemas.handshake.result.parse({ protocolVersion: PLUGIN_PROTOCOL_VERSION, id: manifest.id, version: manifest.version, sources: expected, pages: expectedPages, features: [...PLUGIN_ANSWERED_METHODS], ...(manifest.contributes.events?.length ? { events: handledEvents } : {}) })
    }
    if (!handshaken || called) throw new SourceError('request-failed', '每个插件进程必须先握手，再执行一个操作')
    called = true
    const method = request.method
    // A handler's error reads as its message; a SourceError keeps its code too.
    const readable = async <T>(run: () => T | Promise<T>): Promise<T> => {
      try { return await run() }
      catch (error) {
        if (error instanceof Error && !(error instanceof SourceError)) {
          const told = new SourceError('request-failed', error.message)
          told.cause = error
          throw told
        }
        throw error
      }
    }
    // context is absent from an Antumi before it: no host, settings or data directory then.
    const fields = <E extends object>(signal: AbortSignal, context: PluginCallContext | undefined, extra: E): PluginCallFields & E => {
      host = hostChannel({ supported: hostSupported, methods: saidMethods, signal, send, stays: staying })
      const base: PluginCallFields = {
        signal, host: host.client,
        settings: context?.settings ?? {}, secrets: context?.secrets ?? {}, locale: context?.language ?? context?.locale ?? 'zh-CN',
        get dataDir() {
          if (!context) throw new SourceError('request-failed', '当前 Antumi 不提供插件数据目录，请升级 Antumi')
          return context.dataDir
        }
      }
      // assign, not spread: a spread would read dataDir.
      return Object.assign(base, extra)
    }
    if (method === 'view') {
      const { id, target, context } = pluginSchemas.view.params.parse(request.params)
      const handler = own(views, id)
      if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个视图')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(18_000)])
      const view = pluginSchemas.view.result.safeParse(await readable(() => handler(fields(signal, context, { target }))))
      // Said here, where the author reads it, rather than as a broken message.
      if (!view.success) throw new SourceError('request-failed', `视图无效：${issuesOf(view.error, 'view')}`)
      return view.data
    }
    if (method === 'quota') {
      const { id, context } = pluginSchemas.quota.params.parse(request.params)
      const handler = own(quotas, id)
      if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个额度')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(28_000)])
      const reading = pluginSchemas.quota.result.safeParse(await readable(() => handler(fields(signal, context, {}))))
      if (!reading.success) throw new SourceError('request-failed', `额度读数无效：${issuesOf(reading.error, 'reading')}`)
      return reading.data
    }
    if (method === 'checkinInspect') {
      const { id, context } = pluginSchemas.checkinInspect.params.parse(request.params)
      const checkin = own(checkins, id)
      if (!checkin) throw new SourceError('not-found', '插件未声明这个签到')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(28_000)])
      const inspection = pluginSchemas.checkinInspect.result.safeParse(await readable(() => checkin.inspect(fields(signal, context, {}))))
      if (!inspection.success) throw new SourceError('request-failed', `签到状态无效：${issuesOf(inspection.error, 'inspection')}`)
      return inspection.data
    }
    if (method === 'checkinClaim') {
      const { id, context, ...claim } = pluginSchemas.checkinClaim.params.parse(request.params)
      const checkin = own(checkins, id)
      if (!checkin) throw new SourceError('not-found', '插件未声明这个签到')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)])
      const receipt = pluginSchemas.checkinClaim.result.safeParse(await readable(() => checkin.claim(fields(signal, context, claim))))
      if (!receipt.success) throw new SourceError('request-failed', `签到回执无效：${issuesOf(receipt.error, 'receipt')}`)
      return receipt.data
    }
    if (method === 'mention') {
      const asked = pluginSchemas.mention.params.parse(request.params)
      const source = own(mentions, asked.source)
      if (!source) throw new SourceError('not-found', '插件未声明这个引用来源')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)])
      const given = fields(signal, asked.context, { conversationId: asked.conversationId })
      if (asked.action === 'search') return { items: await readable(() => source.search(asked.query, given)) }
      return readable(() => source.resolve(asked.item, given))
    }
    if (method === 'context') {
      const { conversationId, text, context } = pluginSchemas.context.params.parse(request.params)
      if (!promptContext) throw new SourceError('not-found', '插件未声明补充上下文')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(2500)])
      return (await readable(() => promptContext({ conversationId, text }, fields(signal, context, {})))) ?? null
    }
    if (method === 'memoryRecall') {
      const { context, ...message } = pluginSchemas.memoryRecall.params.parse(request.params)
      if (!memory) throw new SourceError('not-found', '插件未声明记忆库')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(4500)])
      const answer = pluginSchemas.memoryRecall.result.safeParse((await readable(() => memory.recall(message, fields(signal, context, {})))) ?? null)
      if (!answer.success) throw new SourceError('request-failed', `memory.recall 的结果无效：只能返回 { title?, text } 或什么都不返回，text 最多 ${PROMPT_CONTEXT_TEXT_LIMIT} 个字符，title 最多 120 个`)
      return answer.data
    }
    if (method === 'memoryRemember') {
      const { context, ...message } = pluginSchemas.memoryRemember.params.parse(request.params)
      if (!memory?.remember) throw new SourceError('not-found', '插件未声明 remember')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(14_000)])
      await readable(() => memory.remember?.(message, fields(signal, context, {})))
      return {}
    }
    if (method === 'beforeTool') {
      const { context, ...call } = pluginSchemas.beforeTool.params.parse(request.params)
      if (!beforeTool) throw new SourceError('not-found', '插件未声明 beforeTool')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(2500)])
      const answer = pluginSchemas.beforeTool.result.safeParse((await readable(() => beforeTool(call, fields(signal, context, {})))) ?? null)
      if (!answer.success) throw new SourceError('request-failed', `beforeTool 的结果无效：只能返回 { deny: 理由 }、{ note: 提示 } 或什么都不返回，文字最多 ${BEFORE_TOOL_REASON_LIMIT} 个字符`)
      return answer.data
    }
    if (method === 'background') {
      const { context } = pluginSchemas.background.params.parse(request.params)
      if (!background) throw new SourceError('not-found', '插件未声明一直运行的后台')
      staying = true
      const { signal } = controller
      const ended = new Promise<void>((resolve) => { signal.addEventListener('abort', () => resolve(), { once: true }) })
      await readable(() => background(fields(signal, context, {})))
      if (!signal.aborted) await ended
      return {}
    }
    if (method === 'tool') {
      const { name, args, conversationId, context } = pluginSchemas.tool.params.parse(request.params)
      const handler = own(tools, name)
      if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个工具')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)])
      const told = await readable(() => handler(args, fields(signal, context, { conversationId })))
      const result = pluginSchemas.tool.result.safeParse(typeof told === 'string' ? { text: told } : told)
      if (!result.success) throw new SourceError('request-failed', `工具结果无效：要返回文本或 { text, isError? }，文本最多 ${PLUGIN_TOOL_TEXT_LIMIT} 个字符`)
      return result.data
    }
    if (method === 'event' || method === 'schedule' || method === 'command') {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(55_000)])
      if (method === 'schedule') {
        const { id, context } = pluginSchemas.schedule.params.parse(request.params)
        const handler = own(schedules, id)
        if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个定时触发')
        await readable(() => handler(fields(signal, context, {})))
        return {}
      }
      if (method === 'command') {
        const { id, args, context } = pluginSchemas.command.params.parse(request.params)
        const handler = own(commands, id)
        if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个命令')
        return (await readable(() => handler(args, fields(signal, context, {})))) ?? {}
      }
      const { events: batch, context } = pluginSchemas.event.params.parse(request.params)
      const given = fields(signal, context, {})
      // Every event gets its turn; the first failure is the call's.
      let failure: unknown
      for (const event of batch) {
        const handler = own(events, event.name)
        try {
          // Declared for its pages alone: core sent it before it knew, and there is nothing to do.
          if (typeof handler !== 'function' && manifest.contributes.events?.includes(event.name)) continue
          if (typeof handler !== 'function') throw new SourceError('not-found', '插件未订阅这个事件')
          await readable(() => handler(event, given))
        } catch (error) { failure ??= error }
      }
      if (failure !== undefined) throw failure
      return {}
    }
    if (method === 'page') {
      const { page, method: name, params, context } = pluginSchemas.page.params.parse(request.params)
      const handlers = Object.hasOwn(pages, page) ? pages[page] : framed(page)
      const handler = handlers && Object.hasOwn(handlers, name) ? handlers[name] : undefined
      if (typeof handler !== 'function') throw new SourceError('not-found', '插件未声明这个页面或方法')
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)])
      const browser = (raw: PluginBrowserRequest): Promise<PluginBrowserResult> => {
        if (!browserSupported) return Promise.reject(new SourceError('request-failed', '当前 Antumi 不支持插件登录，请升级 Antumi'))
        if (raw.action === 'request' && raw.bodyEncoding === 'base64' && !binarySupported) return Promise.reject(new SourceError('request-failed', '当前 Antumi 不支持上传文件，请升级 Antumi'))
        if (browserPending) return Promise.reject(new SourceError('request-failed', '请等待上一个浏览器请求完成'))
        signal.throwIfAborted()
        const request = PluginBrowserRequest.parse(raw)
        return new Promise((resolve, reject) => {
          const id = `browser-${++counter}`
          const abort = () => { browserPending = undefined; reject(new SourceError('request-failed', '浏览器请求已取消或超时')) }
          signal.addEventListener('abort', abort, { once: true })
          browserPending = {
            id,
            resolve: (result) => { signal.removeEventListener('abort', abort); resolve(result) },
            reject: (error) => { signal.removeEventListener('abort', abort); reject(error) }
          }
          send({ type: 'browser', id, request })
        })
      }
      const given = fields(signal, context, { browser })
      return { result: await readable(() => handler(params, given)) }
    }
    const params = pluginSchemas[method].params.parse(request.params)
    const source = sources.get(params.source)
    if (!source) throw new SourceError('not-found', '插件未声明这个任务来源')
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(method === 'login' ? 15 * 60_000 : 120_000)])
    const session: LoginSession = {
      prompt: (value) => {
        const prompt = LoginPrompt.parse(value)
        if (pending) return Promise.reject(new SourceError('request-failed', '同一时间只能等待一个登录问题'))
        signal.throwIfAborted()
        return new Promise<string>((resolve, reject) => {
          const id = `prompt-${++counter}`
          if (counter > 32) { reject(new SourceError('request-failed', '登录问题过多')); return }
          const abort = () => {
            pending = undefined
            reject(new SourceError('login-timeout', '登录已取消或超时'))
          }
          signal.addEventListener('abort', abort, { once: true })
          pending = {
            id,
            resolve: (answer) => { signal.removeEventListener('abort', abort); resolve(answer) },
            reject: (error) => { signal.removeEventListener('abort', abort); reject(error) }
          }
          send({ type: 'prompt', id, prompt })
        })
      },
      notify: (notice) => send({ type: 'notify', notice: LoginNotice.parse(notice) })
    }
    switch (method) {
      case 'normalizeSettings': return source.normalizeSettings(pluginSchemas.normalizeSettings.params.parse(params).settings)
      case 'normalizeKey': {
        const { key } = pluginSchemas.normalizeKey.params.parse(params)
        return source.normalizeKey?.(key) ?? key
      }
      case 'envCredential': return source.envCredential?.(env) ?? null
      case 'login': return source.login(session, pluginSchemas.login.params.parse(params).settings, signal)
      case 'renewCredential': {
        const { settings, credential } = pluginSchemas.renewCredential.params.parse(params)
        return (await source.renewCredential?.(settings, credential, signal)) ?? null
      }
      case 'list': {
        const { settings, credential } = pluginSchemas.list.params.parse(params)
        return source.list(settings, credential, signal)
      }
      case 'comments': {
        const { settings, credential, key, checkpoint, continuation } = pluginSchemas.comments.params.parse(params)
        if (!source.comments) throw new SourceError('request-failed', '来源不支持评论同步')
        return source.comments(settings, credential, key, signal, { checkpoint, continuation })
      }
      case 'image': {
        const { settings, credential, key, id } = pluginSchemas.image.params.parse(params)
        if (!source.image) throw new SourceError('request-failed', '来源不支持读取评论图片')
        const image = await source.image(settings, credential, key, id, signal)
        return { name: image.name, base64: Buffer.from(image.bytes).toString('base64') }
      }
      case 'transitions': {
        const { settings, credential, key } = pluginSchemas.transitions.params.parse(params)
        if (!source.transitions) throw new SourceError('request-failed', '来源不支持回写')
        return source.transitions(settings, credential, key, signal)
      }
      case 'transition': {
        const { settings, credential, key, id, values } = pluginSchemas.transition.params.parse(params)
        if (!source.transition) throw new SourceError('request-failed', '来源不支持回写')
        return source.transition(settings, credential, key, id, signal, { ...(values ? { values } : {}) })
      }
      case 'comment': {
        const { settings, credential, key, markdown, writeId, mentions } = pluginSchemas.comment.params.parse(params)
        if (!source.comment) throw new SourceError('request-failed', '来源不支持回写')
        return source.comment(settings, credential, key, { markdown, writeId, ...(mentions?.length ? { mentions } : {}) }, signal)
      }
      case 'fetch': {
        const { settings, credential, key, images } = pluginSchemas.fetch.params.parse(params)
        const detail = await source.fetch(settings, credential, key, signal, { images: images ?? true })
        return { ...detail, images: detail.images?.map((image) => ({ name: image.name, base64: Buffer.from(image.bytes).toString('base64') })) }
      }
    }
  }

  // A call settles once it is answered.
  async function receive(raw: unknown): Promise<void> {
    if (closed) return
    const hostAnswer = PluginHostAnswer.safeParse(raw)
    if (hostAnswer.success) {
      if (!host?.answer(hostAnswer.data)) connection.broken()
      return
    }
    const browserAnswer = PluginBrowserAnswer.safeParse(raw)
    if (browserAnswer.success) {
      if (!browserPending || browserPending.id !== browserAnswer.data.id) { connection.broken(); return }
      const waiting = browserPending
      browserPending = undefined
      if (browserAnswer.data.error !== undefined) waiting.reject(new SourceError('request-failed', browserAnswer.data.error))
      else {
        const result = PluginBrowserResult.safeParse(browserAnswer.data.result)
        if (!result.success) { waiting.reject(new SourceError('request-failed', '无效的浏览器响应')); connection.broken(); return }
        waiting.resolve(result.data)
      }
      return
    }
    const answer = PluginAnswer.safeParse(raw)
    if (answer.success) {
      if (!pending || pending.id !== answer.data.id) { connection.broken(); return }
      const question = pending
      pending = undefined
      question.resolve(answer.data.value)
      return
    }
    const request = PluginCall.safeParse(raw)
    if (!request.success || busy) { connection.broken(); return }
    busy = true
    await dispatch(request.data).then((result) => {
      if (pending || browserPending || host?.busy()) throw new SourceError('request-failed', '插件没有等待宿主调用完成')
      send({ type: 'result', id: request.data.id, result: pluginSchemas[request.data.method].result.parse(result) })
    }).catch((error: unknown) => {
      connection.failed?.(error)
      send({ type: 'error', id: request.data.id, error: sourceProblem(error) })
    }).finally(() => { busy = false })
  }
  return { receive, stays: () => staying, close }
}

export const runSourcePlugin: (options: SourceOptions) => { close(): void } = runPlugin
