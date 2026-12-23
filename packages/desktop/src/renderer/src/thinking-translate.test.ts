import { afterEach, describe, expect, it } from 'vitest'
import { ThinkingTranslateSettings } from '@antumi/protocol'
import {
  reasoningEntryKey,
  receiveThinkingTranslateChunk,
  receiveThinkingTranslateState,
  shouldAutoTranslateReasoning,
  thinkingSettingsSignature,
  toggleReasoningOriginal,
  useThinkingTranslate
} from './thinking-translate'

afterEach(() => {
  useThinkingTranslate.setState({ state: null, reasoning: {}, summaries: {}, titles: {} })
})

describe('thinking-translate desktop store', () => {
  it('computes distinct signatures when mode, source, style, channel, or language changes', () => {
    const base = ThinkingTranslateSettings.parse({
      mode: 'ai',
      aiSource: 'custom',
      style: 'concise',
      activeChannelId: 'default',
      channels: [{ id: 'default', name: 'Main', baseUrl: 'https://api.example.com/v1', model: 'deepseek-v4', hasKey: true, keyMask: 'sk-••••VnBY' }]
    })
    const sig1 = thinkingSettingsSignature(base, 'zh-CN')
    const sig2 = thinkingSettingsSignature({ ...base, style: 'engineering' }, 'zh-CN')
    const sig3 = thinkingSettingsSignature(base, 'ja')
    expect(sig1).not.toBe(sig2)
    expect(sig1).not.toBe(sig3)
  })

  it('decides auto-translate timing according to trigger mode', () => {
    expect(shouldAutoTranslateReasoning({ mode: 'off', trigger: 'on-finish', streaming: false, wasStreaming: true, isLatest: true, open: true, hasEntry: false, needsTranslate: true })).toBe(false)
    expect(shouldAutoTranslateReasoning({ mode: 'ai', trigger: 'on-finish', streaming: false, wasStreaming: true, isLatest: false, open: false, hasEntry: false, needsTranslate: true })).toBe(true)
    expect(shouldAutoTranslateReasoning({ mode: 'ai', trigger: 'on-expand', streaming: false, wasStreaming: true, isLatest: true, open: false, hasEntry: false, needsTranslate: true })).toBe(false)
    expect(shouldAutoTranslateReasoning({ mode: 'ai', trigger: 'on-expand', streaming: false, wasStreaming: false, isLatest: false, open: true, hasEntry: false, needsTranslate: true })).toBe(true)
    expect(shouldAutoTranslateReasoning({ mode: 'ai', trigger: 'on-finish', streaming: true, wasStreaming: true, isLatest: true, open: true, hasEntry: false, needsTranslate: true })).toBe(false)
  })

  it('invalidates rendered cache when settings change and toggles original view', () => {
    const settings1 = ThinkingTranslateSettings.parse({ mode: 'machine' })
    receiveThinkingTranslateState({ settings: settings1, cacheCount: 2, smallModelAgents: ['claude'], resolvedSmallModel: null })
    const key = reasoningEntryKey(thinkingSettingsSignature(settings1, 'zh-CN'), 'c1', 'item1')
    useThinkingTranslate.setState((s) => ({
      reasoning: { ...s.reasoning, [key]: { status: 'done', text: '译文内容' } }
    }))
    toggleReasoningOriginal(key)
    expect(useThinkingTranslate.getState().reasoning[key]?.showOriginal).toBe(true)

    const settings2 = ThinkingTranslateSettings.parse({ mode: 'ai', aiSource: 'small-model' })
    receiveThinkingTranslateState({ settings: settings2, cacheCount: 2, smallModelAgents: ['claude'], resolvedSmallModel: null })
    expect(useThinkingTranslate.getState().reasoning).toEqual({})
  })

  it('ignores unknown chunk requestIds safely', () => {
    receiveThinkingTranslateChunk({ requestId: 'unknown', delta: 'a', text: 'a' })
    expect(useThinkingTranslate.getState().reasoning).toEqual({})
  })
})
