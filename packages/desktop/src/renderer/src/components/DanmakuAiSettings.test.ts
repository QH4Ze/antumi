import { afterEach, describe, expect, it } from 'vitest'
import type { ChatCatalog, DanmakuStatus } from '@antumi/protocol'
import { setLocale } from '../i18n'
import { resolveDanmakuRouteDisplay } from './DanmakuAiSettings'

afterEach(() => setLocale('zh-CN'))

const usage: DanmakuStatus['usage'] = {
  requests: 0,
  todayRequests: 0,
  hourRequests: 0,
  failedRequests: 0,
  measuredRequests: 0,
  totalTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  todayTokens: 0,
  costUsd: null,
  lastAgent: null,
  lastModel: null,
  lastModelLabel: null
}

const catalog: ChatCatalog = {
  models: [
    { id: 'gemini-4-neon', label: 'Gemini Neon', description: null, efforts: [], isDefault: true },
    { id: 'gemini-4-carbon', label: 'Gemini Carbon', description: null, efforts: [], isDefault: false }
  ]
}

describe('resolveDanmakuRouteDisplay', () => {
  it('prompts to choose a model for Antigravity when no lightweight model matched instead of claiming default model', () => {
    setLocale('zh-CN')
    const unmatched: DanmakuStatus = {
      agents: ['antigravity'],
      route: { agent: 'antigravity', model: null, modelLabel: null, source: 'agent' },
      usage
    }

    const unpicked = resolveDanmakuRouteDisplay({
      prefs: { agent: 'antigravity', providerId: null, model: '' },
      status: unmatched,
      selectedProvider: null,
      modelCatalog: catalog
    })
    expect(unpicked.modelOptions.map((option) => option.value)).toEqual(['gemini-4-neon', 'gemini-4-carbon'])
    expect(unpicked.modelPlaceholder).toBe('请选择模型')
    expect(unpicked.routeBadgeText).toBe('Antigravity：请选择一个模型')
    expect(unpicked.routeMissing).toBe(true)

    setLocale('en')
    const unpickedEn = resolveDanmakuRouteDisplay({
      prefs: { agent: 'antigravity', providerId: null, model: '' },
      status: unmatched,
      selectedProvider: null,
      modelCatalog: catalog
    })
    expect(unpickedEn.modelPlaceholder).toBe('Choose a model')
    expect(unpickedEn.routeBadgeText).toBe('Antigravity: choose a model')
    expect(unpickedEn.routeMissing).toBe(true)

    // Picking an explicit model clears the missing state and shows the chosen model.
    setLocale('zh-CN')
    const picked = resolveDanmakuRouteDisplay({
      prefs: { agent: 'antigravity', providerId: null, model: 'gemini-4-carbon' },
      status: unmatched,
      selectedProvider: null,
      modelCatalog: catalog
    })
    expect(picked.routeBadgeText).toBe('当前模型：Antigravity · Gemini Carbon')
    expect(picked.routeMissing).toBe(false)
  })

  it('shows auto-matched Helium when Antigravity has a lightweight model, and keeps default fallback for command-based agents', () => {
    setLocale('zh-CN')
    const heliumStatus: DanmakuStatus = {
      agents: ['antigravity'],
      route: { agent: 'antigravity', model: 'gemini-helium', modelLabel: 'Gemini Helium', source: 'agent' },
      usage
    }
    const matched = resolveDanmakuRouteDisplay({
      prefs: { agent: 'antigravity', providerId: null, model: '' },
      status: heliumStatus,
      selectedProvider: null,
      modelCatalog: { models: [...catalog.models, { id: 'gemini-helium', label: 'Gemini Helium', description: null, efforts: [], isDefault: false }] }
    })
    expect(matched.modelOptions[0]).toEqual({ value: '', label: '自动匹配小模型（Gemini Helium）' })
    expect(matched.routeBadgeText).toBe('当前模型：Antigravity · Gemini Helium')
    expect(matched.routeMissing).toBe(false)

    // Loading state avoids prematurely showing Default model.
    const loading = resolveDanmakuRouteDisplay({
      prefs: { agent: 'antigravity', providerId: null, model: '' },
      status: null,
      selectedProvider: null,
      modelCatalog: catalog
    })
    expect(loading.modelOptions[0]).toEqual({ value: '', label: '自动匹配小模型（…）' })
    expect(loading.routeBadgeText).toBeNull()

    // Agents that fall back to their default model still show Default model when unmatched.
    const codexUnmatched: DanmakuStatus = {
      agents: ['codex'],
      route: { agent: 'codex', model: null, modelLabel: null, source: 'agent' },
      usage
    }
    const codex = resolveDanmakuRouteDisplay({
      prefs: { agent: 'codex', providerId: null, model: '' },
      status: codexUnmatched,
      selectedProvider: null,
      modelCatalog: { models: [{ id: 'gpt-7', label: 'GPT-7', description: null, efforts: [], isDefault: true }] }
    })
    expect(codex.modelOptions[0]).toEqual({ value: '', label: '自动匹配小模型（默认模型）' })
    expect(codex.routeBadgeText).toBe('自动匹配：Codex（默认模型）')
    expect(codex.routeMissing).toBe(false)
  })
})
