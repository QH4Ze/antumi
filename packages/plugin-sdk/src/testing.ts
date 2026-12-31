import os from 'node:os'
import path from 'node:path'
import type { z } from 'zod'
import { PLUGIN_ANSWERED_METHODS, PLUGIN_PROTOCOL_VERSION, PluginBrowserAnswer, PluginManifest, PluginMessage, pluginSchemas, type PluginResult } from '../../protocol/src/plugin.js'
import { pluginAccessScopeText } from '../../protocol/src/plugin-access-scope-text.js'
import { PluginBrowserResult } from '../../protocol/src/plugin-browser.js'
import { PluginCommandArgs, type PluginCommandResult } from '../../protocol/src/plugin-commands.js'
import { PLUGIN_EVENT_DATA, type PluginEventData, type PluginEventName } from '../../protocol/src/plugin-events.js'
import { isPluginHostMethod, MAX_PLUGIN_STORAGE_BYTES, PLUGIN_HOST_FEATURE, PLUGIN_HOST_UNSAID_METHODS, pluginHostSchemas, pluginJsonBytes, type PluginCallContext, type PluginHostAnswer, type PluginHostMethod, type PluginHostResult } from '../../protocol/src/plugin-host.js'
import { PluginMentionResolved, PluginMentionResults, type PluginMentionItem } from '../../protocol/src/plugin-mentions.js'
import type { PluginBeforeToolAnswer, PluginToolCall } from '../../protocol/src/plugin-before-tool.js'
import type { PluginMemoryAnswer, PluginMemoryMessage } from '../../protocol/src/plugin-memory.js'
import type { PluginPromptContextAnswer } from '../../protocol/src/plugin-prompt-context.js'
import type { PluginQuotaReading } from '../../protocol/src/plugin-quotas.js'
import type { PluginCheckinClaim, PluginCheckinInspection, PluginCheckinReceipt } from '../../protocol/src/plugin-checkins.js'
import { acceptsValue, pluginSettingValues } from '../../protocol/src/plugin-settings.js'
import { PLUGIN_VIEW_LIMITS, pluginViewProblem, type PluginView, type PluginViewTarget } from '../../protocol/src/plugin-views.js'
import { resolveUiLocale } from '../../protocol/src/localization.js'
import { PluginHostError, type Json } from './plugin-host-client.js'
import type { PluginToolResult } from '../../protocol/src/plugin-tools.js'
import { pluginRuntime, type PluginPageContext, type PluginPromptContextMessage, type PluginRegistration } from './plugin-runtime.js'
import { SourceError } from './source-error.js'

type HostAnswers = { [M in PluginHostMethod]?: (params: z.output<(typeof pluginHostSchemas)[M]['params']>) => PluginHostResult<M> | Promise<PluginHostResult<M>> }
type HostReply = Omit<z.input<typeof PluginHostAnswer>, 'type' | 'id'>

// What runPlugin takes, and what stands in for Antumi and the user.
export type TestPluginOptions = PluginRegistration & {
  // What Antumi answers, by host method. Throw a PluginHostError to refuse the call; any other error
  // is the test's own and fails it. storage.* is answered without one.
  answers?: HostAnswers
  // The Antumi the plugin runs on, by its host methods: just those listed, 'unsaid' for one from
  // before host.has, 'none' for one with no host at all. Every method this SDK knows unless given.
  hostMethods?: readonly PluginHostMethod[] | 'unsaid' | 'none'
  // What a page's context.browser gets; an error it throws reaches the page method, as Antumi's do.
  browser?: PluginPageContext['browser']
  // What the user filled in; the rest are the manifest's defaults.
  settings?: PluginCallContext['settings']
  secrets?: PluginCallContext['secrets']
  // The interface language, zh-CN unless given.
  locale?: string
  // A directory the test made. Without one, dataDir names a directory that does not exist.
  dataDir?: string
  // Aborting it cancels the running call, as Antumi does when the plugin is stopped.
  signal?: AbortSignal
}

// Each method makes one call of the plugin and resolves to what Antumi would take from it, or
// rejects with the error it would be told: a SourceError, whose cause is what went wrong.
export type TestPlugin = {
  event<N extends PluginEventName>(name: N, data: PluginEventData<N>, at?: number): Promise<void>
  schedule(id: string): Promise<void>
  command(id: string, args?: PluginCommandArgs): Promise<PluginCommandResult>
  // page: a page's id, or a frame view's.
  page(page: string, method: string, params?: unknown): Promise<unknown>
  view(id: string, target?: PluginViewTarget): Promise<PluginView>
  searchMentions(source: string, query: string, conversationId?: string): Promise<PluginMentionItem[]>
  resolveMention(source: string, item: string, conversationId?: string): Promise<PluginMentionResolved>
  promptContext(message: PluginPromptContextMessage): Promise<PluginPromptContextAnswer>
  // The memory store. The conversation and the project reach it only with conversations:read, as from
  // Antumi; at is now unless given.
  recall(message: PluginMemoryMessage): Promise<PluginMemoryAnswer>
  remember(message: PluginMemoryMessage): Promise<void>
  // Asked whether or not the call matches the manifest, as promptContext is.
  beforeTool(call: PluginToolCall): Promise<PluginBeforeToolAnswer>
  // Starts the process that stays, and resolves once its handler has set up; stop is Antumi telling it
  // to stop, and resolves at once: wait for what the handler closes yourself. Rejects when the handler throws.
  background(): Promise<{ stop(): void }>
  // name as the manifest has it, without the plugin's prefix an agent sees. The conversation reaches
  // the tool only with conversations:read, as from Antumi.
  tool(name: string, args?: Record<string, Json>, conversationId?: string): Promise<PluginToolResult>
  quota(id: string): Promise<PluginQuotaReading>
  inspectCheckin(id: string): Promise<PluginCheckinInspection>
  // One submission, as from a click. Antumi's own checks before it (the user turned it on, the
  // account and the day still stand, nothing was submitted today) are not made here. attemptId is a
  // new one unless given.
  claimCheckin(id: string, claim: Omit<PluginCheckinClaim, 'attemptId'> & { attemptId?: string }): Promise<PluginCheckinReceipt>
  // Every host call that reached Antumi, refused ones included, in order and across calls.
  readonly calls: { method: string; params: unknown }[]
  // The plugin's stored data, kept across calls: fill it before one, read it after.
  readonly storage: Map<string, Json>
}

const pluginHostMethodNames = Object.keys(pluginHostSchemas).filter(isPluginHostMethod)
// Kept from before a test fakes its timers.
const { nextTick } = process
// Everything between a plugin and Antumi is JSON.
const wire = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

export function testPlugin(options: TestPluginOptions): TestPlugin {
  const { answers, browser, signal, hostMethods = pluginHostMethodNames } = options
  const manifest = PluginManifest.parse(options.manifest)
  const context = callContext(manifest, options)
  const calls: TestPlugin['calls'] = []
  const storage: TestPlugin['storage'] = new Map()
  const host = fakeHost(manifest, { ...storageAnswers(storage), ...answers }, new Set(hostMethods === 'unsaid' ? PLUGIN_HOST_UNSAID_METHODS : hostMethods === 'none' ? [] : hostMethods))

  // One call as Antumi makes it: a runtime of its own, a handshake, then the operation. ending: closes
  // the runtime of one that stays, which answers nothing.
  const run = <M extends (typeof PLUGIN_ANSWERED_METHODS)[number] | 'page'>(method: M, params: object, registration: PluginRegistration = options, ending?: AbortSignal) => new Promise<PluginResult<M>>((resolve, reject) => {
    const call = { type: 'call', id: 'call', method, params: pluginSchemas[method].params.parse({ ...params, context }) }
    let cause: unknown
    const stop = (error: unknown) => {
      reject(error)
      runtime.close()
    }
    const cancel = () => stop(new SourceError('request-failed', '插件调用已取消'))
    // Never sooner than the handler's own next step, as from another process.
    const reply = (message: object) => nextTick(() => { runtime.receive(wire(message)).catch(stop) })
    const runtime = pluginRuntime(registration, {
      failed: (error) => { cause = error },
      broken: () => stop(new Error('The plugin runtime refused a message from the test host')),
      send(sent) {
        const message = PluginMessage.parse(wire(sent))
        if (message.type === 'host') {
          calls.push({ method: message.method, params: message.params })
          host(message.method, message.params).then((answer) => reply({ type: 'hostResult', id: message.id, ...answer }), stop)
        } else if (message.type === 'browser') {
          if (!browser) { stop(new Error('The plugin used context.browser: give testPlugin a browser')); return }
          const answer = (outcome: Omit<z.input<typeof PluginBrowserAnswer>, 'type' | 'id'>) => reply({ type: 'browserResult', id: message.id, ...outcome })
          Promise.resolve().then(() => browser(message.request)).then(
            (result) => answer({ result: PluginBrowserResult.parse(result) }),
            (error: unknown) => answer({ error: error instanceof Error ? error.message : String(error) })
          ).catch(stop)
        } else if (message.type === 'error') {
          const told = cause instanceof SourceError ? cause : new SourceError(message.error.code, message.error.message)
          if (told !== cause) told.cause = cause
          stop(told)
        } else if (message.type === 'result' && message.id === call.id) {
          resolve(pluginSchemas[method].result.parse(message.result))
          runtime.close()
        }
      }
    })
    if (signal?.aborted) { cancel(); return }
    signal?.addEventListener('abort', cancel, { once: true })
    ending?.addEventListener('abort', () => runtime.close(), { once: true })
    const hello = { type: 'call', id: 'hello', method: 'handshake', params: { protocolVersion: PLUGIN_PROTOCOL_VERSION, features: ['browser-sessions', 'browser-binary', ...(hostMethods === 'none' ? [] : [PLUGIN_HOST_FEATURE])], ...(typeof hostMethods === 'string' ? {} : { hostMethods: [...hostMethods] }) } }
    runtime.receive(hello).then(() => runtime.receive(wire(call))).catch(stop).finally(() => signal?.removeEventListener('abort', cancel))
  })

  const readsConversations = manifest.access?.antumi.some((grant) => grant.scope === 'conversations:read')
  const said = ({ text, conversationId, at = Date.now(), project }: PluginMemoryMessage): PluginMemoryMessage => ({ text, at, ...(readsConversations ? { conversationId, project } : {}) })

  return {
    calls, storage,
    async event(name, data, at = Date.now()) {
      const schema: z.ZodType = PLUGIN_EVENT_DATA[name]
      await run('event', { events: [{ name, at, data: schema.parse(data) }] })
    },
    async schedule(id) { await run('schedule', { id }) },
    command: async (id, args) => run('command', { id, ...(args ? { args: PluginCommandArgs.parse(args) } : {}) }),
    page: async (page, method, params = null) => (await run('page', { page, method, params })).result,
    async view(id, target) {
      const view = await run('view', { id, target })
      // Core checks this one against the manifest, after the SDK has checked the rest.
      const problem = pluginViewProblem(view, PLUGIN_VIEW_LIMITS, new Set(manifest.contributes.commands?.map((command) => command.id)))
      if (problem) throw new SourceError('request-failed', `插件返回的视图无效：${problem}`)
      return view
    },
    searchMentions: async (source, query, conversationId) => PluginMentionResults.parse(await run('mention', { action: 'search', source, query, conversationId })).items,
    resolveMention: async (source, item, conversationId) => PluginMentionResolved.parse(await run('mention', { action: 'resolve', source, item, conversationId })),
    promptContext: async (message) => run('context', message),
    recall: async (message) => run('memoryRecall', said(message)),
    remember: async (message) => { await run('memoryRemember', said(message)) },
    beforeTool: async (call) => run('beforeTool', call),
    background: () => new Promise((resolve, reject) => {
      const ending = new AbortController()
      const { background } = options
      const watched: PluginRegistration['background'] = background && (async (given) => {
        await background(given)
        resolve({ stop: () => ending.abort() })
      })
      run('background', {}, { ...options, background: watched }, ending.signal).catch(reject)
    }),
    quota: async (id) => run('quota', { id }),
    inspectCheckin: async (id) => run('checkinInspect', { id }),
    claimCheckin: async (id, claim) => run('checkinClaim', { attemptId: crypto.randomUUID(), ...claim, id }),
    tool: async (name, args = {}, conversationId) => run('tool', { name, args, ...(readsConversations ? { conversationId } : {}) })
  }
}

// What Antumi sends with a call, from what the user would have saved.
function callContext(manifest: PluginManifest, { settings = {}, secrets = {}, locale = 'zh-CN', dataDir }: TestPluginOptions): PluginCallContext {
  const fields = manifest.contributes.settings ?? []
  for (const [key, value] of Object.entries(settings)) {
    const field = fields.find((each) => each.key === key && each.type !== 'secret')
    if (!field) throw new Error(`The manifest declares no setting ${key} (a secret goes in secrets)`)
    if (!acceptsValue(field, value)) throw new Error(`Setting ${key} cannot hold ${JSON.stringify(value)}`)
  }
  for (const key of Object.keys(secrets)) if (!fields.some((field) => field.key === key && field.type === 'secret')) throw new Error(`The manifest declares no secret ${key}`)
  return {
    settings: pluginSettingValues(fields, settings), secrets,
    locale: resolveUiLocale('system', [locale]), language: locale,
    dataDir: dataDir ?? path.join(os.tmpdir(), 'give-testPlugin-a-dataDir')
  }
}

// Refuses what core's PluginHost refuses, in its order and words (testing-core.test.ts holds the two
// together), and answers the rest with the test's answers. Throws where the test is at fault.
function fakeHost(manifest: PluginManifest, answers: HostAnswers, has: ReadonlySet<string>): (method: string, params: unknown) => Promise<HostReply> {
  const answered = async <M extends PluginHostMethod>(method: M, raw: unknown): Promise<HostReply> => {
    const schemas: (typeof pluginHostSchemas)[M] = pluginHostSchemas[method]
    const answer: HostAnswers[M] = answers[method]
    if (!answer) throw new Error(`The plugin called ${method}, which the test does not answer: add '${method}' to testPlugin's answers`)
    let given: unknown
    try { given = await answer(schemas.params.parse(raw)) } catch (error) {
      if (error instanceof PluginHostError) return refusal(error.code, error.message)
      throw error
    }
    const result = schemas.result.safeParse(given)
    if (!result.success) throw new Error(`The test's answer to ${method} is not one Antumi gives: ${result.error.issues.map((issue) => `${issue.path.join('.') || 'result'}: ${issue.message}`).join('; ')}`)
    return { result: result.data }
  }
  return async (method, params) => {
    if (!isPluginHostMethod(method) || !has.has(method)) return refusal('unknown-method', `Antumi 没有宿主方法 ${method}`)
    const { scope } = pluginHostSchemas[method]
    if (!manifest.access) return refusal('access-denied', '插件没有声明访问清单')
    if (scope && !manifest.access.antumi.some((grant) => grant.scope === scope)) return refusal('access-denied', `插件没有在访问清单里声明「${pluginAccessScopeText(scope, 'zh-CN')}」（${scope}）`)
    return answered(method, params)
  }
}

function refusal(code: string, message: string): HostReply {
  return { error: { code, message } }
}

function storageAnswers(storage: Map<string, Json>): HostAnswers {
  const bytes = (key: string, value: Json) => Buffer.byteLength(key) + pluginJsonBytes(value)
  return {
    'storage.get': ({ key }) => ({ value: storage.get(key) }),
    'storage.set': ({ key, value }) => {
      const others = [...storage].reduce((sum, [each, held]) => each === key ? sum : sum + bytes(each, held), 0)
      if (others + bytes(key, value) > MAX_PLUGIN_STORAGE_BYTES) throw new PluginHostError('storage-full', `插件数据最多 ${MAX_PLUGIN_STORAGE_BYTES / 1024 / 1024} MiB`)
      storage.set(key, value)
      return {}
    },
    'storage.delete': ({ key }) => ({ deleted: storage.delete(key) }),
    'storage.keys': ({ prefix = '' }) => ({ keys: [...storage.keys()].filter((key) => key.startsWith(prefix)).sort() })
  }
}
