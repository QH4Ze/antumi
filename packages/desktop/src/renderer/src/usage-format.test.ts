import { describe, expect, it } from 'vitest'
import type { AgentUsage, UsageWindow } from '@antumi/protocol'
import { elapsedPercent, sharedWindowModel, spendNote, subscriptionText, walletText, windowLabel } from './usage-format'

const window = (kind: UsageWindow['kind'], model: string | null = null): UsageWindow => ({ kind, model, usedPercent: 9, windowMinutes: 1, resetsAt: null })

describe('windowLabel', () => {
  it('names each window by its period, and a model-specific one by its model too', () => {
    expect([window('session'), window('weekly'), window('weekly', 'Opus'), window('monthly'), window('monthly', 'API')].map((entry) => windowLabel(entry))).toEqual(['5h', '本周', 'Opus 本周', '本月', 'API 本月'])
    expect([window('daily'), window('daily', 'Gemini Pro')].map((entry) => windowLabel(entry))).toEqual(['今天', 'Gemini Pro 今天'])
  })

  it('handles a model on every kind and drops a trailing slash', () => {
    expect([window('session', 'opencode-go/'), window('weekly', 'opencode-go/'), window('monthly', 'opencode-go/')].map((entry) => windowLabel(entry))).toEqual([
      'opencode-go 5h', 'opencode-go 本周', 'opencode-go 本月'
    ])
    expect(windowLabel(window('weekly', 'opencode-go/'), true)).toBe('本周')
  })
})

describe('sharedWindowModel', () => {
  it('is true only for several windows sharing one non-empty model', () => {
    const go = [window('session', 'opencode-go/'), window('weekly', 'opencode-go/'), window('monthly', 'opencode-go/')]
    expect(sharedWindowModel(go)).toBe(true)
    expect(sharedWindowModel([window('session', 'opencode-go/')])).toBe(false)
    expect(sharedWindowModel([window('session', 'opencode-go/'), window('weekly')])).toBe(false)
    expect(sharedWindowModel([window('session', 'Opus'), window('weekly', 'Sonnet')])).toBe(false)
    expect(sharedWindowModel([window('session', ''), window('weekly', '')])).toBe(false)
  })

  it('gives a window known only by its length that length, where it is not the usual one of its kind', () => {
    const known = (kind: UsageWindow['kind'], windowMinutes: number, model: string | null = null) => windowLabel({ ...window(kind, model), windowMinutes, kindFromLength: true })
    expect([known('session', 300), known('session', 300, 'Large'), known('session', 90), known('session', 90, 'Large'), known('session', 180)]).toEqual(['5h', 'Large 5h', '1 小时 30 分', 'Large 1 小时 30 分', '3 小时'])
    expect([known('daily', 1440), known('daily', 4320), known('weekly', 10_080), known('weekly', 20_160)]).toEqual(['今天', '3 天', '本周', '14 天'])
    expect([28, 30, 31].map((days) => known('monthly', days * 1440))).toEqual(['本月', '本月', '本月'])
  })

  it('calls a window what its service calls it, with its model', () => {
    expect([window('monthly'), window('monthly', 'Large')].map((each) => windowLabel({ ...each, kindFromLength: true, label: '加量包' }))).toEqual(['加量包', 'Large 加量包'])
  })
})

describe('spendNote', () => {
  const usage = (usedPercent: number): AgentUsage => ({
    agent: 'codex',
    status: 'ok',
    windows: [{ kind: 'session', model: null, usedPercent: 30, windowMinutes: 300, resetsAt: null }, { kind: 'weekly', model: null, usedPercent, windowMinutes: 10_080, resetsAt: null }],
    plan: null,
    error: null,
    updatedAt: 0,
    resetCredits: { available: 1, credits: [{ expiresAt: null, label: null, clears: ['session', 'weekly'] }], blockedBy: null, usable: true }
  })

  it('says what a reset clears, and that it cannot be taken back', () => {
    expect(spendNote(usage(100), ['session', 'weekly'])).toBe('用掉一张，立即清零 5h 和每周额度，用掉后不能退回。')
  })

  it('points out the room left by the window closest to its cap', () => {
    expect(spendNote(usage(62.4), ['session', 'weekly'])).toBe('用掉一张，立即清零 5h 和每周额度，用掉后不能退回。现在额度还剩 38%，用完再用更划算。')
  })
})

describe('walletText', () => {
  it('prints the balance as the service gave it, and says what a missing one is not', () => {
    expect(walletText({ balance: '1234.5', hasCredits: true, unlimited: false })).toBe('1234.5')
    expect(walletText({ balance: '0', hasCredits: true, unlimited: false })).toBe('0')
    expect(walletText({ balance: null, hasCredits: true, unlimited: false })).toBe('服务未提供余额')
    expect(walletText({ balance: null, hasCredits: false, unlimited: false })).toBe('无可用额度')
    expect(walletText({ balance: null, hasCredits: false, unlimited: true })).toBe('无限')
  })
})

describe('subscriptionText', () => {
  it('shows only the percentage the service calculated, and never invents one', () => {
    expect(subscriptionText({ status: 'active', remainingPercent: 37, endsAt: null })).toBe('剩余 37%')
    expect(subscriptionText({ status: 'active', remainingPercent: null, endsAt: null })).toBe('有效')
    expect(subscriptionText({ status: 'unlimited', remainingPercent: null, endsAt: null })).toBe('无限')
    expect(subscriptionText({ status: 'none', remainingPercent: null, endsAt: null })).toBe('无有效订阅')
  })

  it('adds the end of the period where the service gave one', () => {
    expect(subscriptionText({ status: 'active', remainingPercent: 37, endsAt: Date.parse('2026-12-31T00:00:00Z') })).toContain('到期')
  })
})

describe('elapsedPercent', () => {
  it('measures the share of the window gone, and has none without a clock to go by', () => {
    const now = Date.parse('2026-10-30T12:00:00Z')
    const weekly: UsageWindow = { kind: 'weekly', model: null, usedPercent: 36, windowMinutes: 10_080, resetsAt: now + 140 * 3600_000 }
    expect(elapsedPercent(weekly, now)).toBeCloseTo(100 / 6)
    expect(elapsedPercent({ ...weekly, resetsAt: null }, now)).toBeNull()
    expect(elapsedPercent({ ...weekly, resetsAt: now }, now)).toBeNull()
    expect(elapsedPercent({ ...weekly, resetsAt: now + 200 * 3600_000 }, now)).toBe(0)
  })
})
