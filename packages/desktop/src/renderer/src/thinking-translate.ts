import { useEffect, useState } from 'react'
import {
  RpcError,
  needsThinkingTranslation,
  protectToolSummary,
  shouldSkipSessionTitle,
  type ThinkingChannelInput,
  type ThinkingChunkNotification,
  type ThinkingDiagnoseResult,
  type ThinkingFetchModelsParams,
  type ThinkingFetchModelsResult,
  type ThinkingTestChannelParams,
  type ThinkingTestChannelResult,
  type ThinkingTranslateMode,
  type ThinkingTranslateSettings,
  type ThinkingTranslateState,
  type ThinkingTranslateUpdate,
  type ThinkingTrigger,
  type TranslateLanguage
} from '@antumi/protocol'
import { create } from 'zustand'
import { useCore } from './core-store'
import { t } from './i18n'
import { reasonText } from './labels'
import { usePreferences } from './preferences'

export type ThinkingReasoningEntry = {
  status: 'pending' | 'streaming' | 'done' | 'failed'
  text: string
  engine?: 'machine' | 'small-model' | 'custom'
  model?: string | null
  error?: string
  showOriginal?: boolean
}

type ThinkingStore = {
  state: ThinkingTranslateState | null
  reasoning: Record<string, ThinkingReasoningEntry>
  summaries: Record<string, string>
  titles: Record<string, string>
}

export const useThinkingTranslate = create<ThinkingStore>()(() => ({
  state: null,
  reasoning: {},
  summaries: {},
  titles: {}
}))

const requestTargets = new Map<string, string>()
let requestCounter = 0

export function thinkingSettingsSignature(settings: ThinkingTranslateSettings | null, to: TranslateLanguage): string {
  if (!settings) return `none|${to}`
  const channel = settings.channels.find((ch) => ch.id === settings.activeChannelId) ?? settings.channels[0]
  return [
    settings.mode,
    settings.aiSource,
    settings.smallModelRoute.providerId ?? '',
    settings.smallModelRoute.agent ?? '',
    settings.smallModelRoute.model ?? '',
    settings.style,
    settings.customPromptMask ?? '',
    channel?.id ?? '',
    channel?.baseUrl ?? '',
    channel?.model ?? '',
    to
  ].join('|')
}

export function reasoningEntryKey(signature: string, conversationId: string, itemKey: string): string {
  return `${signature}\n${conversationId}\n${itemKey}`
}

export function shouldAutoTranslateReasoning(params: {
  mode: ThinkingTranslateMode
  trigger: ThinkingTrigger
  streaming: boolean
  wasStreaming: boolean
  isLatest: boolean
  open: boolean
  hasEntry: boolean
  needsTranslate: boolean
}): boolean {
  if (params.mode === 'off' || params.streaming || params.hasEntry || !params.needsTranslate) return false
  if (params.open) return true
  if (params.trigger === 'on-finish' && (params.wasStreaming || params.isLatest)) return true
  return false
}

export function receiveThinkingTranslateState(next: ThinkingTranslateState | null): void {
  useThinkingTranslate.setState((current) => {
    const prev = current.state
    const to = usePreferences.getState().translateTo
    const invalidated = !next
      || (prev && thinkingSettingsSignature(prev.settings, to) !== thinkingSettingsSignature(next.settings, to))
      || (prev && prev.cacheCount > 0 && next.cacheCount === 0)
    if (!invalidated) return { state: next }
    return { state: next, reasoning: {}, summaries: {}, titles: {} }
  })
}

export function receiveThinkingTranslateChunk(chunk: ThinkingChunkNotification): void {
  const entryKey = requestTargets.get(chunk.requestId)
  if (!entryKey) return
  useThinkingTranslate.setState((current) => {
    const prev = current.reasoning[entryKey]
    return {
      reasoning: {
        ...current.reasoning,
        [entryKey]: {
          ...prev,
          status: 'streaming',
          text: chunk.text
        }
      }
    }
  })
}

function formatError(error: unknown): string {
  if (error instanceof RpcError && error.reason) return reasonText(error.reason, error.message)
  return error instanceof Error ? error.message : String(error)
}

export async function loadThinkingTranslateSettings(conversationId?: string | null): Promise<ThinkingTranslateState | null> {
  const { rpc } = useCore.getState()
  if (!rpc || !rpc.features.includes('thinking-translate')) return null
  try {
    const state = await rpc.call('thinkingTranslate.getSettings', conversationId ? { conversationId } : {})
    receiveThinkingTranslateState(state)
    return state
  } catch {
    return null
  }
}

export async function updateThinkingTranslateSettings(patch: ThinkingTranslateUpdate): Promise<ThinkingTranslateState> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  const state = await rpc.call('thinkingTranslate.updateSettings', patch)
  receiveThinkingTranslateState(state)
  return state
}

export async function saveThinkingChannel(input: ThinkingChannelInput): Promise<ThinkingTranslateState> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  const state = await rpc.call('thinkingTranslate.saveChannel', input)
  receiveThinkingTranslateState(state)
  return state
}

export async function deleteThinkingChannel(id: string): Promise<ThinkingTranslateState> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  const state = await rpc.call('thinkingTranslate.deleteChannel', { id })
  receiveThinkingTranslateState(state)
  return state
}

export async function clearThinkingChannelKey(id: string): Promise<ThinkingTranslateState> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  const state = await rpc.call('thinkingTranslate.clearChannelKey', { id })
  receiveThinkingTranslateState(state)
  return state
}

export async function fetchThinkingChannelModels(params: ThinkingFetchModelsParams): Promise<ThinkingFetchModelsResult> {
  const { rpc } = useCore.getState()
  if (!rpc) return { ok: false, models: [], message: t('coreStore.notConnectedToAntumiCore') }
  try {
    return await rpc.call('thinkingTranslate.fetchModels', params)
  } catch (error) {
    return { ok: false, models: [], message: formatError(error) }
  }
}

export async function testThinkingChannel(params: ThinkingTestChannelParams): Promise<ThinkingTestChannelResult> {
  const { rpc } = useCore.getState()
  if (!rpc) return { ok: false, latencyMs: 0, reply: null, message: t('coreStore.notConnectedToAntumiCore') }
  try {
    return await rpc.call('thinkingTranslate.testChannel', params)
  } catch (error) {
    return { ok: false, latencyMs: 0, reply: null, message: formatError(error) }
  }
}

export async function clearThinkingTranslateCache(): Promise<number> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  const res = await rpc.call('thinkingTranslate.clearCache', {})
  useThinkingTranslate.setState((current) => ({
    state: current.state ? { ...current.state, cacheCount: res.cacheCount } : null,
    reasoning: {},
    summaries: {},
    titles: {}
  }))
  return res.cacheCount
}

export async function diagnoseThinkingTranslate(conversationId: string | null, to: TranslateLanguage): Promise<ThinkingDiagnoseResult> {
  const { rpc } = useCore.getState()
  if (!rpc) throw new Error(t('coreStore.notConnectedToAntumiCore'))
  return rpc.call('thinkingTranslate.diagnose', { ...(conversationId ? { conversationId } : {}), to })
}

export async function translateReasoning(
  conversationId: string,
  itemKey: string,
  text: string,
  to: TranslateLanguage,
  force = false
): Promise<void> {
  const store = useThinkingTranslate.getState()
  const settings = store.state?.settings
  if (!settings || settings.mode === 'off') return
  if (!needsThinkingTranslation(text, to, 4)) return
  const signature = thinkingSettingsSignature(settings, to)
  const entryKey = reasoningEntryKey(signature, conversationId, itemKey)
  const existing = store.reasoning[entryKey]
  if (!force && existing && (existing.status === 'pending' || existing.status === 'streaming' || existing.status === 'done')) return

  const { rpc } = useCore.getState()
  if (!rpc) return
  const requestId = `tr-${++requestCounter}-${Date.now()}`
  requestTargets.set(requestId, entryKey)
  useThinkingTranslate.setState((current) => ({
    reasoning: {
      ...current.reasoning,
      [entryKey]: {
        status: 'pending',
        text: existing?.text ?? '',
        showOriginal: existing?.showOriginal
      }
    }
  }))
  try {
    const res = await rpc.call('thinkingTranslate.translate', {
      requestId,
      kind: 'reasoning',
      text,
      to,
      conversationId,
      stream: settings.mode === 'ai' && settings.aiSource === 'custom'
    })
    useThinkingTranslate.setState((current) => ({
      state: current.state ? { ...current.state, cacheCount: res.cacheCount } : current.state,
      reasoning: {
        ...current.reasoning,
        [entryKey]: {
          ...current.reasoning[entryKey],
          status: 'done',
          text: res.text,
          engine: res.engine,
          model: res.model,
          error: undefined
        }
      }
    }))
  } catch (error) {
    useThinkingTranslate.setState((current) => ({
      reasoning: {
        ...current.reasoning,
        [entryKey]: {
          ...current.reasoning[entryKey],
          status: 'failed',
          text: current.reasoning[entryKey]?.text ?? '',
          error: formatError(error)
        }
      }
    }))
  } finally {
    requestTargets.delete(requestId)
  }
}

export function toggleReasoningOriginal(entryKey: string): void {
  useThinkingTranslate.setState((current) => {
    const prev = current.reasoning[entryKey]
    if (!prev) return current
    return {
      reasoning: {
        ...current.reasoning,
        [entryKey]: { ...prev, showOriginal: !prev.showOriginal }
      }
    }
  })
}

type BatchKind = 'tool-summary' | 'session-title'
type PendingItem = { cacheKey: string; text: string; to: TranslateLanguage; conversationId?: string }

const batchQueues: Record<BatchKind, Map<string, PendingItem>> = {
  'tool-summary': new Map(),
  'session-title': new Map()
}
const batchTimers: Record<BatchKind, ReturnType<typeof setTimeout> | null> = {
  'tool-summary': null,
  'session-title': null
}
const batchInFlight = new Set<string>()
const BATCH_DEBOUNCE_MS = 150
const BATCH_MAX = 20

function flushBatch(kind: BatchKind): void {
  batchTimers[kind] = null
  const queue = batchQueues[kind]
  if (queue.size === 0) return
  const entries = [...queue.values()].slice(0, BATCH_MAX)
  for (const item of entries) queue.delete(item.cacheKey)
  if (queue.size > 0) batchTimers[kind] = setTimeout(() => flushBatch(kind), BATCH_DEBOUNCE_MS)

  const { rpc } = useCore.getState()
  const settings = useThinkingTranslate.getState().state?.settings
  if (!rpc || !settings || settings.mode === 'off') return
  const enabled = kind === 'tool-summary' ? settings.translateToolSummary : settings.translateSessionTitle
  if (!enabled) return

  const first = entries[0]
  if (!first) return
  const byTo = new Map<TranslateLanguage, PendingItem[]>()
  for (const entry of entries) {
    const group = byTo.get(entry.to) ?? []
    group.push(entry)
    byTo.set(entry.to, group)
  }

  for (const [to, group] of byTo) {
    const items = group.map((entry, idx) => ({ key: String(idx), text: entry.text }))
    for (const entry of group) batchInFlight.add(entry.cacheKey)
    void rpc.call('thinkingTranslate.translateBatch', {
      kind,
      items,
      to,
      ...(group[0]?.conversationId ? { conversationId: group[0].conversationId } : {})
    }).then((res) => {
      const nextPatch: Record<string, string> = {}
      group.forEach((entry, idx) => {
        const translated = res.results[String(idx)]
        if (translated) nextPatch[entry.cacheKey] = translated
      })
      useThinkingTranslate.setState((current) => ({
        state: current.state ? { ...current.state, cacheCount: res.cacheCount } : current.state,
        ...(kind === 'tool-summary'
          ? { summaries: { ...current.summaries, ...nextPatch } }
          : { titles: { ...current.titles, ...nextPatch } })
      }))
    }).catch(() => {
      // Lossless fallback: keep original text on batch failure.
    }).finally(() => {
      for (const entry of group) batchInFlight.delete(entry.cacheKey)
    })
  }
}

function enqueueBatch(kind: BatchKind, item: PendingItem): void {
  if (batchInFlight.has(item.cacheKey)) return
  const queue = batchQueues[kind]
  if (queue.has(item.cacheKey)) return
  queue.set(item.cacheKey, item)
  if (!batchTimers[kind]) {
    batchTimers[kind] = setTimeout(() => flushBatch(kind), BATCH_DEBOUNCE_MS)
  }
}

export function useTranslatedToolSummary(conversationId: string | undefined, text: string | undefined): string {
  const settings = useThinkingTranslate((s) => s.state?.settings ?? null)
  const to = usePreferences((s) => s.translateTo)
  const enabled = Boolean(settings && settings.mode !== 'off' && settings.translateToolSummary)
  const signature = thinkingSettingsSignature(settings, to)
  const raw = text ?? ''
  const cacheKey = `${signature}\n${raw}`
  const translated = useThinkingTranslate((s) => (enabled ? s.summaries[cacheKey] : undefined))

  useEffect(() => {
    if (!enabled || !raw || translated !== undefined) return
    const info = protectToolSummary(raw)
    if (!info.translatable || !needsThinkingTranslation(info.masked, to, 2)) return
    enqueueBatch('tool-summary', { cacheKey, text: raw, to, conversationId })
  }, [cacheKey, conversationId, enabled, raw, to, translated])

  return enabled && translated ? translated : raw
}

export function useTranslatedSessionTitle(id: string, title: string): string {
  const settings = useThinkingTranslate((s) => s.state?.settings ?? null)
  const to = usePreferences((s) => s.translateTo)
  const enabled = Boolean(settings && settings.mode !== 'off' && settings.translateSessionTitle)
  const signature = thinkingSettingsSignature(settings, to)
  const cacheKey = `${signature}\n${title}`
  const translated = useThinkingTranslate((s) => (enabled ? s.titles[cacheKey] : undefined))

  useEffect(() => {
    if (!enabled || !title || translated !== undefined) return
    if (shouldSkipSessionTitle(title, to)) return
    enqueueBatch('session-title', { cacheKey, text: title, to, conversationId: id })
  }, [cacheKey, enabled, id, title, to, translated])

  return enabled && translated ? translated : title
}

export function useThinkingDraftState(initial: string): [string, (value: string) => void] {
  const [value, setValue] = useState(initial)
  useEffect(() => setValue(initial), [initial])
  return [value, setValue]
}
