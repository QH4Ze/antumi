import { z } from 'zod'
import { AgentKind } from './agent'
import { TranslateLanguage } from './translation'

export const THINKING_TRANSLATE_MODES = ['off', 'machine', 'ai'] as const
export const ThinkingTranslateMode = z.enum(THINKING_TRANSLATE_MODES)
export type ThinkingTranslateMode = z.infer<typeof ThinkingTranslateMode>

export const THINKING_AI_SOURCES = ['small-model', 'custom'] as const
export const ThinkingAiSource = z.enum(THINKING_AI_SOURCES)
export type ThinkingAiSource = z.infer<typeof ThinkingAiSource>

export const THINKING_TRIGGERS = ['on-finish', 'on-expand'] as const
export const ThinkingTrigger = z.enum(THINKING_TRIGGERS)
export type ThinkingTrigger = z.infer<typeof ThinkingTrigger>

export const THINKING_LAYOUTS = ['immersive', 'bilingual'] as const
export const ThinkingLayout = z.enum(THINKING_LAYOUTS)
export type ThinkingLayout = z.infer<typeof ThinkingLayout>

export const THINKING_POLISH_STYLES = ['engineering', 'concise', 'custom'] as const
export const ThinkingPolishStyle = z.enum(THINKING_POLISH_STYLES)
export type ThinkingPolishStyle = z.infer<typeof ThinkingPolishStyle>

export const THINKING_TRANSLATE_KINDS = ['reasoning', 'tool-summary', 'session-title'] as const
export const ThinkingTranslateKind = z.enum(THINKING_TRANSLATE_KINDS)
export type ThinkingTranslateKind = z.infer<typeof ThinkingTranslateKind>

export const ThinkingTranslateEngine = z.enum(['machine', 'small-model', 'custom'])
export type ThinkingTranslateEngine = z.infer<typeof ThinkingTranslateEngine>

export const DEFAULT_THINKING_CHANNEL_ID = 'default'

export const ThinkingSmallModelRoute = z.object({
  providerId: z.string().trim().min(1).max(120).nullable().default(null),
  agent: AgentKind.nullable().default(null),
  model: z.string().trim().min(1).max(200).nullable().default(null)
})
export type ThinkingSmallModelRoute = z.infer<typeof ThinkingSmallModelRoute>

export const ThinkingChannel = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  baseUrl: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  hasKey: z.boolean(),
  keyMask: z.string().nullable()
})
export type ThinkingChannel = z.infer<typeof ThinkingChannel>

export const ThinkingTranslateSettings = z.object({
  mode: ThinkingTranslateMode.default('off'),
  aiSource: ThinkingAiSource.default('small-model'),
  smallModelRoute: ThinkingSmallModelRoute.default({ providerId: null, agent: null, model: null }),
  trigger: ThinkingTrigger.default('on-finish'),
  layout: ThinkingLayout.default('immersive'),
  translateToolSummary: z.boolean().default(false),
  translateSessionTitle: z.boolean().default(false),
  style: ThinkingPolishStyle.default('concise'),
  hasCustomPrompt: z.boolean().default(false),
  customPromptMask: z.string().nullable().default(null),
  activeChannelId: z.string().trim().min(1).max(120).nullable().default(DEFAULT_THINKING_CHANNEL_ID),
  channels: z.array(ThinkingChannel).default([])
})
export type ThinkingTranslateSettings = z.infer<typeof ThinkingTranslateSettings>

export const ThinkingSmallModelStatus = z.object({
  source: z.enum(['provider', 'agent', 'conversation', 'auto']),
  agent: AgentKind,
  providerId: z.string().nullable(),
  providerName: z.string().nullable(),
  model: z.string().nullable(),
  modelLabel: z.string().nullable()
})
export type ThinkingSmallModelStatus = z.infer<typeof ThinkingSmallModelStatus>

export const ThinkingTranslateState = z.object({
  settings: ThinkingTranslateSettings,
  cacheCount: z.number().int().nonnegative(),
  smallModelAgents: z.array(AgentKind),
  resolvedSmallModel: ThinkingSmallModelStatus.nullable().default(null)
})
export type ThinkingTranslateState = z.infer<typeof ThinkingTranslateState>

export const ThinkingTranslateGetParams = z.object({
  conversationId: z.string().trim().min(1).max(120).nullable().optional()
})
export type ThinkingTranslateGetParams = z.infer<typeof ThinkingTranslateGetParams>

export const ThinkingTranslateUpdate = z.object({
  mode: ThinkingTranslateMode.optional(),
  aiSource: ThinkingAiSource.optional(),
  smallModelRoute: ThinkingSmallModelRoute.optional(),
  trigger: ThinkingTrigger.optional(),
  layout: ThinkingLayout.optional(),
  translateToolSummary: z.boolean().optional(),
  translateSessionTitle: z.boolean().optional(),
  style: ThinkingPolishStyle.optional(),
  customPrompt: z.string().max(8000).nullable().optional(),
  activeChannelId: z.string().trim().min(1).max(120).nullable().optional(),
  conversationId: z.string().trim().min(1).max(120).nullable().optional()
})
export type ThinkingTranslateUpdate = z.infer<typeof ThinkingTranslateUpdate>

export const ThinkingChannelInput = z.object({
  id: z.string().trim().min(1).max(120).nullable().default(null),
  name: z.string().trim().min(1).max(120),
  baseUrl: z.string().trim().max(2048),
  model: z.string().trim().max(200),
  apiKey: z.string().max(4096).nullable().optional(),
  activate: z.boolean().optional()
})
export type ThinkingChannelInput = z.infer<typeof ThinkingChannelInput>

export const ThinkingFetchModelsParams = z.object({
  channelId: z.string().trim().min(1).max(120).nullable().optional(),
  baseUrl: z.string().trim().max(2048),
  apiKey: z.string().max(4096).nullable().optional()
})
export type ThinkingFetchModelsParams = z.infer<typeof ThinkingFetchModelsParams>

export const ThinkingFetchModelsResult = z.object({
  ok: z.boolean(),
  models: z.array(z.string()),
  message: z.string().nullable()
})
export type ThinkingFetchModelsResult = z.infer<typeof ThinkingFetchModelsResult>

export const ThinkingTestChannelParams = z.object({
  channelId: z.string().trim().min(1).max(120).nullable().optional(),
  baseUrl: z.string().trim().max(2048).optional(),
  apiKey: z.string().max(4096).nullable().optional(),
  model: z.string().trim().max(200).optional()
})
export type ThinkingTestChannelParams = z.infer<typeof ThinkingTestChannelParams>

export const ThinkingTestChannelResult = z.object({
  ok: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  reply: z.string().nullable(),
  message: z.string().nullable()
})
export type ThinkingTestChannelResult = z.infer<typeof ThinkingTestChannelResult>

export const ThinkingTranslateParams = z.object({
  requestId: z.string().trim().min(1).max(120),
  kind: ThinkingTranslateKind,
  text: z.string().min(1).max(60_000),
  to: TranslateLanguage,
  conversationId: z.string().trim().min(1).max(120).nullable().optional(),
  stream: z.boolean().optional()
})
export type ThinkingTranslateParams = z.infer<typeof ThinkingTranslateParams>

export const ThinkingTranslateResult = z.object({
  text: z.string(),
  cached: z.boolean(),
  engine: ThinkingTranslateEngine,
  model: z.string().nullable(),
  cacheCount: z.number().int().nonnegative()
})
export type ThinkingTranslateResult = z.infer<typeof ThinkingTranslateResult>

export const ThinkingTranslateBatchParams = z.object({
  kind: z.enum(['tool-summary', 'session-title']),
  items: z.array(z.object({ key: z.string().min(1).max(200), text: z.string().min(1).max(2000) })).min(1).max(20),
  to: TranslateLanguage,
  conversationId: z.string().trim().min(1).max(120).nullable().optional()
})
export type ThinkingTranslateBatchParams = z.infer<typeof ThinkingTranslateBatchParams>

export const ThinkingTranslateBatchResult = z.object({
  results: z.record(z.string(), z.string()),
  cacheCount: z.number().int().nonnegative()
})
export type ThinkingTranslateBatchResult = z.infer<typeof ThinkingTranslateBatchResult>

export const ThinkingDiagnoseParams = z.object({
  conversationId: z.string().trim().min(1).max(120).nullable().optional(),
  to: TranslateLanguage
})
export type ThinkingDiagnoseParams = z.infer<typeof ThinkingDiagnoseParams>

export const ThinkingDiagnoseResult = z.object({
  conversationHasReasoning: z.enum(['has-text', 'no-text', 'no-conversation']),
  proxy: z.object({
    effectiveProxy: z.string().nullable(),
    source: z.string(),
    ok: z.boolean(),
    message: z.string()
  }),
  engine: z.object({
    mode: ThinkingTranslateMode,
    aiSource: ThinkingAiSource,
    label: z.string(),
    ok: z.boolean(),
    latencyMs: z.number().int().nonnegative().nullable(),
    message: z.string()
  })
})
export type ThinkingDiagnoseResult = z.infer<typeof ThinkingDiagnoseResult>

export const ThinkingChunkNotification = z.object({
  requestId: z.string(),
  delta: z.string(),
  text: z.string()
})
export type ThinkingChunkNotification = z.infer<typeof ThinkingChunkNotification>

export function maskSecretKey(raw: string): string {
  const key = raw.trim()
  if (key.length <= 8) return '••••'
  const prefixMatch = /^[a-zA-Z0-9]{1,4}-/.exec(key)
  const prefix = prefixMatch ? prefixMatch[0] : key.slice(0, 3)
  return `${prefix}••••${key.slice(-4)}`
}

export function maskCustomPrompt(raw: string): string {
  const compact = raw.replace(/\s+/g, ' ').trim()
  const chars = [...compact]
  if (chars.length <= 12) return `${chars.length}`
  return `${chars.slice(0, 6).join('')}••••${chars.slice(-4).join('')}`
}
