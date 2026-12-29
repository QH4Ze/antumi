import { describe, expect, it } from 'vitest'
import { LEGACY_USAGE_WINDOW_KINDS, QUOTA_STALE_MS, quotaVerdict, tightestWindow, usageLevel, usagePresentable, usageReadable, windowExhausted, type AgentUsage, type UsageWindow } from './usage'

const window = (usedPercent: number, extra: Partial<UsageWindow> = {}): UsageWindow => ({
  kind: 'weekly',
  model: null,
  usedPercent,
  windowMinutes: 10_080,
  resetsAt: null,
  ...extra
})

const NOW = 1_790_000_000_000

const usage = (windows: UsageWindow[], extra: Partial<AgentUsage> = {}): AgentUsage => ({
  agent: 'claude',
  status: 'ok',
  windows,
  plan: 'max',
  error: null,
  updatedAt: NOW,
  resetCredits: null,
  ...extra
})

describe('usageLevel', () => {
  it('warns from 60% and turns critical from 80%', () => {
    expect([0, 59.9, 60, 79.9, 80, 100].map(usageLevel)).toEqual([
      'normal',
      'normal',
      'warning',
      'warning',
      'critical',
      'critical'
    ])
  })
})

describe('tightestWindow', () => {
  it('picks the window closest to its cap', () => {
    expect(tightestWindow([window(10), window(75), window(30)])?.usedPercent).toBe(75)
    expect(tightestWindow([])).toBeNull()
  })
})

describe('windowExhausted', () => {
  it('treats 100% as exhausted unless the service says it is not limited', () => {
    expect(windowExhausted(window(99))).toBe(false)
    expect(windowExhausted(window(100))).toBe(true)
    expect(windowExhausted(window(100, { limited: true }))).toBe(true)
    expect(windowExhausted(window(100, { limited: false }))).toBe(false)
  })
})

describe('quotaVerdict', () => {
  it('knows nothing without a reading or a sign-in', () => {
    expect(quotaVerdict(undefined, NOW)).toEqual({ state: 'unknown', window: null, stale: false })
    expect(quotaVerdict(usage([], { status: 'signed-out' }), NOW).state).toBe('unknown')
    expect(quotaVerdict(usage([]), NOW).state).toBe('unknown')
  })

  it('goes by the tightest window: tight from 80%, exhausted at the cap', () => {
    const session = window(85, { kind: 'session', windowMinutes: 300 })
    expect(quotaVerdict(usage([window(20), session]), NOW)).toEqual({ state: 'tight', window: session, stale: false })
    expect(quotaVerdict(usage([window(100), session]), NOW).state).toBe('exhausted')
    expect(quotaVerdict(usage([window(79)]), NOW).state).toBe('ok')
  })

  it('is tight, not exhausted, at 100% when the service still allows requests', () => {
    expect(quotaVerdict(usage([window(100, { limited: false })]), NOW).state).toBe('tight')
    expect(quotaVerdict(usage([window(100, { limited: true })]), NOW).state).toBe('exhausted')
    expect(quotaVerdict(usage([window(100)]), NOW).state).toBe('exhausted')
  })

  it('keeps a Go quota window to opencode-go models only', () => {
    const reading = usage([window(100, { model: 'opencode-go/', kind: 'session', windowMinutes: 300 })])
    expect(quotaVerdict(reading, NOW, 'opencode-go/glm-5.3').state).toBe('exhausted')
    expect(quotaVerdict(reading, NOW, 'anthropic/claude-sonnet-4').state).toBe('unknown')
    expect(quotaVerdict(reading, NOW, 'opencode/big-pickle').state).toBe('unknown')
    expect(quotaVerdict(reading, NOW).state).toBe('unknown')
    // Past its reset, it has started over for the models it does cap.
    expect(quotaVerdict(usage([window(100, { model: 'opencode-go/', resetsAt: NOW - 1 })]), NOW, 'opencode-go/glm-5.3').state).toBe('ok')
    // Caps on single models leave the agent's others open.
    expect(quotaVerdict(usage([window(100, { model: 'Opus' })]), NOW).state).toBe('ok')
  })

  it('skips a window that has reset since it was read', () => {
    const reset = window(100, { resetsAt: NOW - 1 })
    expect(quotaVerdict(usage([reset, window(10)]), NOW)).toMatchObject({ state: 'ok', window: { usedPercent: 10 } })
    expect(quotaVerdict(usage([reset]), NOW)).toEqual({ state: 'ok', window: null, stale: false })
  })

  it('counts a model-specific window only for the model it names', () => {
    const reading = usage([window(30), window(100, { model: 'Opus' })])
    expect(quotaVerdict(reading, NOW, 'opus Opus 5.5').state).toBe('exhausted')
    expect(quotaVerdict(reading, NOW, 'sonnet Sonnet 5').state).toBe('ok')
    expect(quotaVerdict(reading, NOW).state).toBe('ok')
  })

  it('flags numbers that failed to refresh or are old', () => {
    expect(quotaVerdict(usage([window(10)], { status: 'error' }), NOW).stale).toBe(true)
    expect(quotaVerdict(usage([window(10)], { updatedAt: NOW - QUOTA_STALE_MS - 1 }), NOW).stale).toBe(true)
    expect(quotaVerdict(usage([window(10)], { updatedAt: NOW - QUOTA_STALE_MS }), NOW).stale).toBe(false)
  })
})

describe('usageReadable', () => {
  it('holds a reading back from a client that does not know one of its window kinds', () => {
    const legacy = new Set(LEGACY_USAGE_WINDOW_KINDS)
    expect(usageReadable(legacy, usage([window(10), window(20, { kind: 'session' })]))).toBe(true)
    expect(usageReadable(legacy, usage([window(10, { kind: 'monthly' })], { agent: 'cursor' }))).toBe(false)
    expect(usageReadable(new Set(['session', 'weekly', 'monthly']), usage([window(10, { kind: 'monthly' })], { agent: 'cursor' }))).toBe(true)
    expect(usageReadable(legacy, usage([], { agent: 'cursor', status: 'signed-out' }))).toBe(true)
    const gemini = usage([window(25, { kind: 'daily', model: 'gemini-2.5-pro' })], { agent: 'gemini' })
    expect(usageReadable(new Set(['session', 'weekly', 'monthly']), gemini)).toBe(false)
    expect(usageReadable(new Set(['session', 'weekly', 'monthly', 'daily']), gemini)).toBe(true)
  })
})

describe('usagePresentable', () => {
  it('counts a window, a wallet or a subscription, and nothing else', () => {
    expect(usagePresentable(usage([window(10)]))).toBe(true)
    expect(usagePresentable(usage([], { wallet: { balance: '0', hasCredits: true, unlimited: false } }))).toBe(true)
    expect(usagePresentable(usage([], { subscription: { status: 'none', remainingPercent: null, endsAt: null } }))).toBe(true)
    // An older CLI answered nothing: not signed out, but nothing to draw.
    expect(usagePresentable(usage([]))).toBe(false)
    expect(usagePresentable(usage([window(10)], { status: 'signed-out' }))).toBe(false)
  })

  it('judges a provider plan reading as an agent reading', () => {
    const plan = { status: 'ok' as const, windows: [window(100)], plan: null, error: null, updatedAt: NOW }
    expect(usagePresentable(plan)).toBe(true)
    expect(quotaVerdict(plan, NOW).state).toBe('exhausted')
  })
})

describe('quotaVerdict of an agent read less often', () => {
  const old = (minutes: number) => ({ updatedAt: NOW - minutes * 60_000 })
  it('does not hold an agent read only by hand to an old limit nobody can say the end of', () => {
    const spent = window(100, { resetsAt: null })
    expect(quotaVerdict(usage([spent], { reads: 'manual', ...old(10) }), NOW).state).toBe('exhausted')
    expect(quotaVerdict(usage([spent], { reads: 'manual', ...old(31) }), NOW)).toEqual({ state: 'unknown', window: null, stale: true })
    expect(quotaVerdict(usage([spent], old(31)), NOW).state).toBe('exhausted')
    expect(quotaVerdict(usage([window(100, { resetsAt: NOW + 60_000 })], { reads: 'manual', ...old(31) }), NOW).state).toBe('exhausted')
  })
  it('takes an hourly reading as current until two are missed', () => {
    expect(quotaVerdict(usage([window(20)], { reads: 'hourly', ...old(90) }), NOW).stale).toBe(false)
    expect(quotaVerdict(usage([window(20)], { reads: 'hourly', ...old(121) }), NOW).stale).toBe(true)
  })
})
