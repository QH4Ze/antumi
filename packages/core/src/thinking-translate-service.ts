import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  DEFAULT_THINKING_CHANNEL_ID,
  ThinkingAiSource,
  ThinkingLayout,
  ThinkingPolishStyle,
  ThinkingSmallModelRoute,
  ThinkingTranslateMode,
  ThinkingTrigger,
  maskCustomPrompt,
  maskSecretKey,
  needsThinkingTranslation,
  protectToolSummary,
  restoreProtected,
  shouldSkipSessionTitle,
  type AgentProxyStatus,
  type CostBaseline,
  type ThinkingChannel,
  type ThinkingChannelInput,
  type ThinkingDiagnoseParams,
  type ThinkingDiagnoseResult,
  type ThinkingFetchModelsParams,
  type ThinkingFetchModelsResult,
  type ThinkingSmallModelStatus,
  type ThinkingTestChannelParams,
  type ThinkingTestChannelResult,
  type ThinkingTranslateBatchParams,
  type ThinkingTranslateBatchResult,
  type ThinkingTranslateParams,
  type ThinkingTranslateResult,
  type ThinkingTranslateState,
  type ThinkingTranslateUpdate
} from '@antumi/protocol'
import { readJsonIfExists, writePrivateJson } from '@antumi/protocol/node'
import type { CredentialStore } from './credential-store'
import type { DanmakuRoutes } from './danmaku-route'
import { trimmed } from './provider-request'
import type { QuickRequests } from './quick-request'
import { Rejection } from './rejection'
import type { ThinkingTranslateCache } from './thinking-translate-cache'
import {
  buildBatchPrompts,
  buildReasoningPrompts,
  fetchCustomModels,
  parseBatchJson,
  requestCustomChannel,
  testCustomChannel,
  translateMachine,
  validateChannelBaseUrl,
  type ThinkingFetch
} from './thinking-translate-engine'

const CREDENTIAL_PROVIDER = 'thinking-translate'
const CUSTOM_PROMPT_INSTANCE = 'custom-prompt'
const MAX_CHANNELS = 20

const StoredChannel = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  baseUrl: z.string().trim().max(2048).default(''),
  model: z.string().trim().max(200).default('')
})
type StoredChannel = z.infer<typeof StoredChannel>

const StoredConfig = z.object({
  version: z.literal(1).default(1),
  mode: ThinkingTranslateMode.default('off'),
  aiSource: ThinkingAiSource.default('small-model'),
  smallModelRoute: ThinkingSmallModelRoute.default({ providerId: null, agent: null, model: null }),
  trigger: ThinkingTrigger.default('on-finish'),
  layout: ThinkingLayout.default('immersive'),
  translateToolSummary: z.boolean().default(false),
  translateSessionTitle: z.boolean().default(false),
  style: ThinkingPolishStyle.default('concise'),
  activeChannelId: z.string().trim().min(1).max(120).nullable().default(DEFAULT_THINKING_CHANNEL_ID),
  channels: z.array(StoredChannel).default([])
})
type StoredConfig = z.infer<typeof StoredConfig>

const DEFAULT_CHANNEL: StoredChannel = {
  id: DEFAULT_THINKING_CHANNEL_ID,
  name: 'OpenAI 兼容主力渠道',
  baseUrl: '',
  model: ''
}

function defaultStoredConfig(): StoredConfig {
  return {
    version: 1,
    mode: 'off',
    aiSource: 'small-model',
    smallModelRoute: { providerId: null, agent: null, model: null },
    trigger: 'on-finish',
    layout: 'immersive',
    translateToolSummary: false,
    translateSessionTitle: false,
    style: 'concise',
    activeChannelId: DEFAULT_CHANNEL.id,
    channels: [{ ...DEFAULT_CHANNEL }]
  }
}

export type ThinkingTranslateDeps = {
  file: string
  credentials: CredentialStore
  cache: ThinkingTranslateCache
  quick: QuickRequests
  routes: Pick<DanmakuRoutes, 'resolve' | 'agents'>
  costBaseline(conversationId: string): CostBaseline
  conversationHasReasoning(conversationId: string): 'has-text' | 'no-text' | 'no-conversation'
  proxyStatus(): Promise<AgentProxyStatus | null>
  broadcast?(state: ThinkingTranslateState): void
  fetchImpl?: ThinkingFetch
}

const channelInstance = (id: string) => `channel:${id}`

export class ThinkingTranslateService {
  private config: StoredConfig = defaultStoredConfig()
  private loaded: Promise<void> | null = null
  private writeQueue: Promise<unknown> = Promise.resolve()
  private readonly inFlight = new Map<string, Promise<{ text: string; model: string | null }>>()

  constructor(private readonly deps: ThinkingTranslateDeps) {}

  private ensureLoaded(): Promise<void> {
    return (this.loaded ??= this.load())
  }

  async load(): Promise<void> {
    try {
      const raw = await readJsonIfExists(this.deps.file)
      const parsed = raw === undefined ? null : StoredConfig.safeParse(raw)
      if (parsed?.success) {
        this.config = this.normalize(parsed.data)
        return
      }
      if (parsed && !parsed.success) {
        console.error(`[antumi-core] ${this.deps.file} is invalid; using default thinking translation settings`)
      }
    } catch (error) {
      console.error(`[antumi-core] cannot read ${this.deps.file}:`, error instanceof Error ? error.message : error)
    }
    this.config = defaultStoredConfig()
  }

  private normalize(config: StoredConfig): StoredConfig {
    const channels = config.channels.length > 0 ? config.channels : [{ ...DEFAULT_CHANNEL }]
    const activeChannelId = config.activeChannelId && channels.some((ch) => ch.id === config.activeChannelId)
      ? config.activeChannelId
      : channels[0]?.id ?? DEFAULT_CHANNEL.id
    return { ...config, channels, activeChannelId }
  }

  private channelKey(id: string): string | null {
    const raw = this.deps.credentials.get(CREDENTIAL_PROVIDER, channelInstance(id))?.payload.apiKey
    return raw?.trim() ? raw.trim() : null
  }

  private customPrompt(): string | null {
    const raw = this.deps.credentials.get(CREDENTIAL_PROVIDER, CUSTOM_PROMPT_INSTANCE)?.payload.prompt
    return raw?.trim() ? raw.trim() : null
  }

  private publicChannel(channel: StoredChannel): ThinkingChannel {
    const key = this.channelKey(channel.id)
    return {
      id: channel.id,
      name: channel.name,
      baseUrl: channel.baseUrl,
      model: channel.model,
      hasKey: Boolean(key),
      keyMask: key ? maskSecretKey(key) : null
    }
  }

  private async resolveSmallModelStatus(conversationId?: string | null): Promise<ThinkingSmallModelStatus | null> {
    const routeConfig = this.config.smallModelRoute
    try {
      const route = this.deps.routes.resolve({
        ...(routeConfig.providerId ? { providerId: routeConfig.providerId } : {}),
        ...(routeConfig.agent ? { agent: routeConfig.agent } : {}),
        ...(routeConfig.model ? { model: routeConfig.model } : {}),
        ...(!routeConfig.providerId && !routeConfig.agent && conversationId ? { conversationId } : {})
      })
      if (route.provider) {
        return {
          source: route.source,
          agent: route.agent,
          providerId: route.provider.id,
          providerName: route.provider.name,
          model: route.provider.request.model,
          modelLabel: route.provider.label
        }
      }
      const picked = await this.deps.quick.modelFor(route.agent, route.model)
      return {
        source: route.source,
        agent: route.agent,
        providerId: null,
        providerName: null,
        model: picked.model,
        modelLabel: picked.label
      }
    } catch {
      return null
    }
  }

  async state(conversationId?: string | null): Promise<ThinkingTranslateState> {
    await this.ensureLoaded()
    const prompt = this.customPrompt()
    return {
      settings: {
        mode: this.config.mode,
        aiSource: this.config.aiSource,
        smallModelRoute: this.config.smallModelRoute,
        trigger: this.config.trigger,
        layout: this.config.layout,
        translateToolSummary: this.config.translateToolSummary,
        translateSessionTitle: this.config.translateSessionTitle,
        style: this.config.style,
        hasCustomPrompt: Boolean(prompt),
        customPromptMask: prompt ? maskCustomPrompt(prompt) : null,
        activeChannelId: this.config.activeChannelId,
        channels: this.config.channels.map((ch) => this.publicChannel(ch))
      },
      cacheCount: this.deps.cache.count(),
      smallModelAgents: this.deps.routes.agents(),
      resolvedSmallModel: await this.resolveSmallModelStatus(conversationId)
    }
  }

  private persist(next: StoredConfig): Promise<void> {
    const normalized = this.normalize(next)
    const run = this.writeQueue.then(async () => {
      await writePrivateJson(this.deps.file, normalized)
      this.config = normalized
    })
    this.writeQueue = run.catch(() => {})
    return run
  }

  private async emitState(conversationId?: string | null): Promise<ThinkingTranslateState> {
    const snapshot = await this.state(conversationId)
    this.deps.broadcast?.(snapshot)
    return snapshot
  }

  async updateSettings(patch: ThinkingTranslateUpdate): Promise<ThinkingTranslateState> {
    await this.ensureLoaded()
    if (patch.activeChannelId && !this.config.channels.some((ch) => ch.id === patch.activeChannelId)) {
      throw new Rejection('invalid-configuration', '所选渠道不存在')
    }
    if (patch.customPrompt !== undefined) {
      const value = patch.customPrompt?.trim() ?? ''
      if (value) {
        await this.deps.credentials.set(CREDENTIAL_PROVIDER, CUSTOM_PROMPT_INSTANCE, {
          kind: 'thinking-prompt',
          payload: { prompt: value },
          account: null,
          updatedAt: Date.now()
        })
      } else {
        await this.deps.credentials.delete(CREDENTIAL_PROVIDER, CUSTOM_PROMPT_INSTANCE)
      }
    }
    await this.persist({
      ...this.config,
      ...(patch.mode !== undefined ? { mode: patch.mode } : {}),
      ...(patch.aiSource !== undefined ? { aiSource: patch.aiSource } : {}),
      ...(patch.smallModelRoute !== undefined ? { smallModelRoute: patch.smallModelRoute } : {}),
      ...(patch.trigger !== undefined ? { trigger: patch.trigger } : {}),
      ...(patch.layout !== undefined ? { layout: patch.layout } : {}),
      ...(patch.translateToolSummary !== undefined ? { translateToolSummary: patch.translateToolSummary } : {}),
      ...(patch.translateSessionTitle !== undefined ? { translateSessionTitle: patch.translateSessionTitle } : {}),
      ...(patch.style !== undefined ? { style: patch.style } : {}),
      ...(patch.activeChannelId !== undefined ? { activeChannelId: patch.activeChannelId } : {})
    })
    return this.emitState(patch.conversationId)
  }

  async saveChannel(input: ThinkingChannelInput): Promise<ThinkingTranslateState> {
    await this.ensureLoaded()
    let baseUrl = ''
    if (input.baseUrl.trim()) {
      try {
        baseUrl = validateChannelBaseUrl(input.baseUrl)
      } catch (error) {
        throw new Rejection('invalid-configuration', error instanceof Error ? error.message : String(error))
      }
    }
    const existing = input.id ? this.config.channels.find((ch) => ch.id === input.id) ?? null : null
    if (!existing && this.config.channels.length >= MAX_CHANNELS) {
      throw new Rejection('invalid-configuration', `最多支持保存 ${MAX_CHANNELS} 个渠道预设`)
    }
    const id = existing ? existing.id : (input.id || `ch-${randomUUID().slice(0, 8)}`)
    const givenKey = input.apiKey?.trim() ?? ''
    const hadKey = existing ? Boolean(this.channelKey(existing.id)) : false
    const urlChanged = existing !== null && existing.baseUrl !== '' && trimmed(existing.baseUrl) !== trimmed(baseUrl)
    // Never forward a previously stored API key to a newly changed baseUrl.
    if (urlChanged && hadKey && !givenKey) {
      throw new Rejection('invalid-configuration', '修改接口地址后需重新填写 API Key，或先清除旧密钥')
    }
    if (givenKey) {
      await this.deps.credentials.set(CREDENTIAL_PROVIDER, channelInstance(id), {
        kind: 'thinking-channel',
        payload: { apiKey: givenKey },
        account: null,
        updatedAt: Date.now()
      })
    }
    const updated: StoredChannel = {
      id,
      name: input.name.trim(),
      baseUrl,
      model: input.model.trim()
    }
    const channels = existing
      ? this.config.channels.map((ch) => (ch.id === id ? updated : ch))
      : [...this.config.channels, updated]
    await this.persist({
      ...this.config,
      channels,
      activeChannelId: input.activate === false ? this.config.activeChannelId : id
    })
    return this.emitState()
  }

  async deleteChannel(id: string): Promise<ThinkingTranslateState> {
    await this.ensureLoaded()
    if (this.config.channels.length <= 1) {
      throw new Rejection('invalid-configuration', '至少保留一个渠道预设')
    }
    const remaining = this.config.channels.filter((ch) => ch.id !== id)
    if (remaining.length === this.config.channels.length) {
      throw new Rejection('not-found', '渠道预设不存在')
    }
    await this.deps.credentials.delete(CREDENTIAL_PROVIDER, channelInstance(id))
    const activeChannelId = this.config.activeChannelId === id ? remaining[0]?.id ?? null : this.config.activeChannelId
    await this.persist({ ...this.config, channels: remaining, activeChannelId })
    return this.emitState()
  }

  async clearChannelKey(id: string): Promise<ThinkingTranslateState> {
    await this.ensureLoaded()
    if (!this.config.channels.some((ch) => ch.id === id)) {
      throw new Rejection('not-found', '渠道预设不存在')
    }
    await this.deps.credentials.delete(CREDENTIAL_PROVIDER, channelInstance(id))
    return this.emitState()
  }

  private resolveChannelCredentials(channelId: string | null | undefined, baseUrl: string | undefined, apiKey: string | null | undefined, model?: string): { baseUrl: string; apiKey: string; model: string } {
    const targetId = channelId ?? this.config.activeChannelId
    const saved = targetId ? this.config.channels.find((ch) => ch.id === targetId) ?? null : null
    const resolvedBaseUrl = (baseUrl ?? saved?.baseUrl ?? '').trim()
    const resolvedModel = (model ?? saved?.model ?? '').trim()
    const givenKey = apiKey?.trim() ?? ''
    if (givenKey) return { baseUrl: resolvedBaseUrl, apiKey: givenKey, model: resolvedModel }
    if (saved && (!saved.baseUrl || trimmed(saved.baseUrl) === trimmed(resolvedBaseUrl))) {
      return { baseUrl: resolvedBaseUrl, apiKey: this.channelKey(saved.id) ?? '', model: resolvedModel }
    }
    return { baseUrl: resolvedBaseUrl, apiKey: '', model: resolvedModel }
  }

  async fetchModels(params: ThinkingFetchModelsParams): Promise<ThinkingFetchModelsResult> {
    await this.ensureLoaded()
    const creds = this.resolveChannelCredentials(params.channelId, params.baseUrl, params.apiKey)
    return fetchCustomModels(creds.baseUrl, creds.apiKey, this.deps.fetchImpl)
  }

  async testChannel(params: ThinkingTestChannelParams): Promise<ThinkingTestChannelResult> {
    await this.ensureLoaded()
    const creds = this.resolveChannelCredentials(params.channelId, params.baseUrl, params.apiKey, params.model)
    return testCustomChannel({ baseUrl: creds.baseUrl, apiKey: creds.apiKey, model: creds.model, fetchImpl: this.deps.fetchImpl })
  }

  async clearCache(): Promise<{ cacheCount: number }> {
    await this.ensureLoaded()
    const cacheCount = this.deps.cache.clear()
    await this.emitState()
    return { cacheCount }
  }

  private activeEngineContext(conversationId?: string | null): {
    engine: 'machine' | 'small-model' | 'custom'
    signature: string
    model: string | null
    channel?: { id: string; baseUrl: string; apiKey: string; model: string }
    route?: ReturnType<DanmakuRoutes['resolve']>
  } {
    if (this.config.mode === 'machine') {
      return { engine: 'machine', signature: 'machine', model: null }
    }
    if (this.config.aiSource === 'small-model') {
      const routeConfig = this.config.smallModelRoute
      const route = this.deps.routes.resolve({
        ...(routeConfig.providerId ? { providerId: routeConfig.providerId } : {}),
        ...(routeConfig.agent ? { agent: routeConfig.agent } : {}),
        ...(routeConfig.model ? { model: routeConfig.model } : {}),
        ...(!routeConfig.providerId && !routeConfig.agent && conversationId ? { conversationId } : {})
      })
      const sig = route.provider
        ? `small:${route.provider.request.routeKey}:${route.provider.request.model}`
        : `small:${route.agent}:${route.model ?? ''}`
      return { engine: 'small-model', signature: sig, model: route.provider?.request.model ?? route.model ?? null, route }
    }
    const active = this.config.channels.find((ch) => ch.id === this.config.activeChannelId) ?? this.config.channels[0]
    if (!active) throw new Rejection('invalid-configuration', '未配置 OpenAI 兼容渠道')
    let baseUrl: string
    try {
      baseUrl = validateChannelBaseUrl(active.baseUrl)
    } catch (error) {
      throw new Rejection('invalid-configuration', error instanceof Error ? error.message : String(error))
    }
    const model = active.model.trim()
    if (!model) throw new Rejection('invalid-configuration', '请先在渠道设置中填写模型 ID')
    const apiKey = this.channelKey(active.id) ?? ''
    return {
      engine: 'custom',
      signature: `custom:${active.id}:${baseUrl}:${model}`,
      model,
      channel: { id: active.id, baseUrl, apiKey, model }
    }
  }

  private styleSignature(kind: ThinkingTranslateParams['kind']): string {
    if (kind !== 'reasoning' || this.config.mode !== 'ai') return ''
    if (this.config.style !== 'custom') return this.config.style
    const prompt = this.customPrompt() ?? ''
    return `custom:${createHash('sha256').update(prompt).digest('hex').slice(0, 16)}`
  }

  private buildCacheKey(kind: ThinkingTranslateParams['kind'], engineSig: string, styleSig: string, to: ThinkingTranslateParams['to'], sourceText: string): string {
    return createHash('sha256').update(`${kind}\n${engineSig}\n${styleSig}\n${to}\n${sourceText}`).digest('hex')
  }

  async translate(params: ThinkingTranslateParams, onChunk?: (delta: string, accumulated: string) => void): Promise<ThinkingTranslateResult> {
    await this.ensureLoaded()
    if (this.config.mode === 'off') {
      throw new Rejection('thinking-translate-off', '思考转译当前已关闭')
    }
    const minUnits = params.kind === 'reasoning' ? 4 : 2
    if (params.kind === 'session-title' && shouldSkipSessionTitle(params.text, params.to)) {
      return { text: params.text, cached: true, engine: this.config.mode === 'machine' ? 'machine' : this.config.aiSource, model: null, cacheCount: this.deps.cache.count() }
    }
    if (params.kind === 'reasoning' && !needsThinkingTranslation(params.text, params.to, minUnits)) {
      return { text: params.text, cached: true, engine: this.config.mode === 'machine' ? 'machine' : this.config.aiSource, model: null, cacheCount: this.deps.cache.count() }
    }
    const protectedInfo = params.kind === 'reasoning' ? null : protectToolSummary(params.text)
    if (protectedInfo && params.kind === 'tool-summary' && (!protectedInfo.translatable || !needsThinkingTranslation(protectedInfo.masked, params.to, 2))) {
      return { text: params.text, cached: true, engine: this.config.mode === 'machine' ? 'machine' : this.config.aiSource, model: null, cacheCount: this.deps.cache.count() }
    }

    const ctx = this.activeEngineContext(params.conversationId)
    const styleSig = this.styleSignature(params.kind)
    const cacheKey = this.buildCacheKey(params.kind, ctx.signature, styleSig, params.to, params.text)
    const cached = this.deps.cache.get(cacheKey)
    if (cached) {
      return { text: cached.translated, cached: true, engine: ctx.engine, model: cached.model, cacheCount: this.deps.cache.count() }
    }

    const runWork = async (): Promise<{ text: string; model: string | null }> => {
      const payloadText = protectedInfo ? protectedInfo.masked : params.text
      let translated: string
      let model = ctx.model
      if (ctx.engine === 'machine') {
        translated = await translateMachine(payloadText, params.to, this.deps.fetchImpl)
      } else if (ctx.engine === 'small-model' && ctx.route) {
        const prompts = params.kind === 'reasoning'
          ? buildReasoningPrompts(payloadText, params.to, this.config.style, this.customPrompt())
          : buildBatchPrompts(params.kind, [{ key: '0', text: payloadText }], params.to)
        const prompt = `${prompts.system}\n\n${prompts.user}`
        const tracking = {
          kind: 'translation' as const,
          conversationId: params.conversationId ?? null,
          baseline: () => (params.conversationId ? this.deps.costBaseline(params.conversationId) : { model: null, context: null, price: null })
        }
        const reply = await this.deps.quick.ask(ctx.route.agent, prompt, ctx.route.model, tracking, ctx.route.provider?.request, { allowDriver: true })
        model = reply.model
        translated = params.kind === 'reasoning' ? reply.text.trim() : (parseBatchJson(reply.text)['0'] ?? params.text)
      } else if (ctx.channel) {
        const prompts = params.kind === 'reasoning'
          ? buildReasoningPrompts(payloadText, params.to, this.config.style, this.customPrompt())
          : buildBatchPrompts(params.kind, [{ key: '0', text: payloadText }], params.to)
        const raw = await requestCustomChannel({
          baseUrl: ctx.channel.baseUrl,
          apiKey: ctx.channel.apiKey,
          model: ctx.channel.model,
          system: prompts.system,
          user: prompts.user,
          stream: Boolean(params.stream && params.kind === 'reasoning' && onChunk),
          onChunk: params.kind === 'reasoning' ? onChunk : undefined,
          fetchImpl: this.deps.fetchImpl
        })
        translated = params.kind === 'reasoning' ? raw.trim() : (parseBatchJson(raw)['0'] ?? params.text)
      } else {
        throw new Rejection('invalid-configuration', '没有可用的翻译引擎')
      }
      const restored = protectedInfo ? restoreProtected(translated, protectedInfo.tokens, params.text) : translated
      this.deps.cache.set(cacheKey, params.kind, params.to, restored, model)
      return { text: restored, model }
    }

    const existing = !params.stream ? this.inFlight.get(cacheKey) : undefined
    const work = existing ?? runWork()
    if (!existing) {
      this.inFlight.set(cacheKey, work)
      void work.finally(() => {
        if (this.inFlight.get(cacheKey) === work) this.inFlight.delete(cacheKey)
      })
    }
    const outcome = await work
    return { text: outcome.text, cached: false, engine: ctx.engine, model: outcome.model, cacheCount: this.deps.cache.count() }
  }

  async translateBatch(params: ThinkingTranslateBatchParams): Promise<ThinkingTranslateBatchResult> {
    await this.ensureLoaded()
    const results: Record<string, string> = {}
    if (this.config.mode === 'off') {
      for (const item of params.items) results[item.key] = item.text
      return { results, cacheCount: this.deps.cache.count() }
    }
    const ctx = this.activeEngineContext(params.conversationId)
    const pending: Array<{ key: string; original: string; masked: string; tokens: string[]; cacheKey: string }> = []

    for (const item of params.items) {
      if (params.kind === 'session-title' && shouldSkipSessionTitle(item.text, params.to)) {
        results[item.key] = item.text
        continue
      }
      const info = protectToolSummary(item.text)
      if (params.kind === 'tool-summary' && (!info.translatable || !needsThinkingTranslation(info.masked, params.to, 2))) {
        results[item.key] = item.text
        continue
      }
      const cacheKey = this.buildCacheKey(params.kind, ctx.signature, '', params.to, item.text)
      const hit = this.deps.cache.get(cacheKey)
      if (hit) {
        results[item.key] = hit.translated
        continue
      }
      pending.push({ key: item.key, original: item.text, masked: info.masked, tokens: info.tokens, cacheKey })
    }

    if (pending.length > 0) {
      if (ctx.engine === 'machine') {
        for (const item of pending) {
          try {
            const raw = await translateMachine(item.masked, params.to, this.deps.fetchImpl)
            const restored = restoreProtected(raw, item.tokens, item.original)
            this.deps.cache.set(item.cacheKey, params.kind, params.to, restored, null)
            results[item.key] = restored
          } catch {
            results[item.key] = item.original
          }
        }
      } else {
        const prompts = buildBatchPrompts(params.kind, pending.map((item) => ({ key: item.key, text: item.masked })), params.to)
        try {
          let rawReply = ''
          let model = ctx.model
          if (ctx.engine === 'small-model' && ctx.route) {
            const tracking = {
              kind: 'translation' as const,
              conversationId: params.conversationId ?? null,
              baseline: () => (params.conversationId ? this.deps.costBaseline(params.conversationId) : { model: null, context: null, price: null })
            }
            const reply = await this.deps.quick.ask(ctx.route.agent, `${prompts.system}\n\n${prompts.user}`, ctx.route.model, tracking, ctx.route.provider?.request, { allowDriver: true })
            rawReply = reply.text
            model = reply.model
          } else if (ctx.channel) {
            rawReply = await requestCustomChannel({
              baseUrl: ctx.channel.baseUrl,
              apiKey: ctx.channel.apiKey,
              model: ctx.channel.model,
              system: prompts.system,
              user: prompts.user,
              stream: false,
              fetchImpl: this.deps.fetchImpl
            })
          }
          const parsed = parseBatchJson(rawReply)
          for (const item of pending) {
            const candidate = parsed[item.key]
            if (!candidate) {
              results[item.key] = item.original
              continue
            }
            const restored = restoreProtected(candidate, item.tokens, item.original)
            this.deps.cache.set(item.cacheKey, params.kind, params.to, restored, model)
            results[item.key] = restored
          }
        } catch {
          for (const item of pending) results[item.key] = item.original
        }
      }
    }
    return { results, cacheCount: this.deps.cache.count() }
  }

  async diagnose(params: ThinkingDiagnoseParams): Promise<ThinkingDiagnoseResult> {
    await this.ensureLoaded()
    const conversationHasReasoning = params.conversationId
      ? this.deps.conversationHasReasoning(params.conversationId)
      : 'no-conversation'

    const proxyStatus = await this.deps.proxyStatus().catch(() => null)
    const effectiveProxy = proxyStatus?.env.present
      ? (proxyStatus.env.httpsProxy ?? proxyStatus.env.httpProxy ?? proxyStatus.env.allProxy)
      : (proxyStatus?.effectiveGlobal.httpsProxy ?? proxyStatus?.effectiveGlobal.httpProxy ?? proxyStatus?.effectiveGlobal.allProxy ?? null)
    const proxySource = proxyStatus?.env.present ? 'env' : (proxyStatus?.os.source ?? 'direct')
    const proxy = {
      effectiveProxy,
      source: effectiveProxy ? proxySource : 'direct',
      ok: true,
      message: effectiveProxy ? `已复用 Antumi 代理：${effectiveProxy}` : '当前直连（未检测到生效代理）'
    }

    if (this.config.mode === 'off') {
      return {
        conversationHasReasoning,
        proxy,
        engine: { mode: 'off', aiSource: this.config.aiSource, label: '已关闭', ok: true, latencyMs: null, message: '思考转译当前处于关闭状态' }
      }
    }

    if (this.config.mode === 'machine') {
      const started = Date.now()
      try {
        const translated = await translateMachine('Checking connection.', params.to, this.deps.fetchImpl)
        return {
          conversationHasReasoning,
          proxy,
          engine: { mode: 'machine', aiSource: this.config.aiSource, label: '免费机器翻译', ok: true, latencyMs: Date.now() - started, message: `连通正常（测试译文：${translated}）` }
        }
      } catch (error) {
        return {
          conversationHasReasoning,
          proxy,
          engine: { mode: 'machine', aiSource: this.config.aiSource, label: '免费机器翻译', ok: false, latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error) }
        }
      }
    }

    if (this.config.aiSource === 'small-model') {
      const resolved = await this.resolveSmallModelStatus(params.conversationId)
      if (!resolved) {
        return {
          conversationHasReasoning,
          proxy,
          engine: { mode: 'ai', aiSource: 'small-model', label: 'Antumi 小模型', ok: false, latencyMs: null, message: '未找到可用的小模型路由，请登录 Agent 或配置模型服务商' }
        }
      }
      const target = resolved.providerName ? `${resolved.providerName} (${resolved.agent})` : resolved.agent
      const modelName = resolved.modelLabel ?? resolved.model ?? '默认小模型'
      return {
        conversationHasReasoning,
        proxy,
        engine: { mode: 'ai', aiSource: 'small-model', label: `${target} · ${modelName}`, ok: true, latencyMs: null, message: `小模型路由就绪：${target} / ${modelName}` }
      }
    }

    const active = this.config.channels.find((ch) => ch.id === this.config.activeChannelId) ?? this.config.channels[0]
    if (!active) {
      return {
        conversationHasReasoning,
        proxy,
        engine: { mode: 'ai', aiSource: 'custom', label: '自定义渠道', ok: false, latencyMs: null, message: '尚未配置 OpenAI 兼容渠道' }
      }
    }
    const test = await this.testChannel({ channelId: active.id })
    return {
      conversationHasReasoning,
      proxy,
      engine: {
        mode: 'ai',
        aiSource: 'custom',
        label: `${active.name}${active.model ? ` · ${active.model}` : ''}`,
        ok: test.ok,
        latencyMs: test.latencyMs,
        message: test.ok ? `连通正常（${test.latencyMs}ms，回复：${test.reply ?? ''}）` : (test.message ?? '测试失败')
      }
    }
  }
}
