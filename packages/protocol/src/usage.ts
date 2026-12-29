import { z } from 'zod'
import { AgentKind } from './task'

// session: rolling 5 hours · weekly: 7 days · monthly: billing month · daily: the provider's day.
// A client names the kinds it reads (usage.list); core sends it no reading with another, since an
// older client fails to parse the whole list over one unknown kind.
export const USAGE_WINDOW_KINDS = ['session', 'weekly', 'monthly', 'daily'] as const
export const UsageWindowKind = z.enum(USAGE_WINDOW_KINDS)
// What a client that names no kinds reads.
export const LEGACY_USAGE_WINDOW_KINDS: readonly string[] = ['session', 'weekly']
export type UsageWindowKind = z.infer<typeof UsageWindowKind>
// How long each lasts.
export const USUAL_WINDOW_MINUTES = { session: 300, daily: 1440, weekly: 10_080, monthly: 43_200 } as const

export const UsageWindow = z.object({
  kind: UsageWindowKind,
  // Set when the cap applies to one model only, such as a model-specific weekly limit.
  model: z.string().nullable(),
  usedPercent: z.number().min(0).max(100),
  windowMinutes: z.number().int().positive(),
  resetsAt: z.number().nullable(),
  // The service named no kind: it is only the nearest to windowMinutes (a plugin's quota).
  kindFromLength: z.literal(true).optional(),
  // What the service calls it, shown in place of its kind or length (a plugin's quota).
  label: z.string().optional(),
  recentRate: z.object({ percentPerHour: z.number().nonnegative(), measuredAt: z.number() }).optional(),
  // The service reports 100% reached while still allowing requests (e.g. OpenCode's Use balance).
  limited: z.boolean().optional()
})
export type UsageWindow = z.infer<typeof UsageWindow>

// What a model is called in quota text: providers store ids like `opencode-go/`, with no model
// after the slash, so a trailing slash is not part of the name.
export function usageModelLabel(model: string): string {
  return model.replace(/\/+$/, '')
}

// A window at 100% is only exhausted when the service says requests are limited; a service that
// keeps allowing them at 100% (limited: false) is tight but not used up.
export function windowExhausted(window: Pick<UsageWindow, 'usedPercent' | 'limited'>): boolean {
  return window.usedPercent >= 100 && window.limited !== false
}

// ok: fresh numbers · signed-out: no local credentials for this agent
// error: the last refresh failed; `windows` keeps the previous numbers, now stale
export const UsageStatus = z.enum(['ok', 'signed-out', 'error'])
export type UsageStatus = z.infer<typeof UsageStatus>

// A provider's wallet beside its plan windows: what the service says is left, exactly as it printed
// it. A null balance is the service not saying, not a balance of zero; hasCredits false is a wallet
// with none of them.
export const UsageWallet = z.object({
  balance: z.string().nullable(),
  hasCredits: z.boolean(),
  unlimited: z.boolean()
})
export type UsageWallet = z.infer<typeof UsageWallet>

// A subscription the service reports apart from its windows: active with what remains of the period,
// unlimited, or none. endsAt is Unix milliseconds.
export const UsageSubscription = z.object({
  status: z.enum(['active', 'unlimited', 'none']),
  remainingPercent: z.number().min(0).max(100).nullable(),
  endsAt: z.number().nullable()
})
export type UsageSubscription = z.infer<typeof UsageSubscription>

// A "usage limit reset" the account holds: using it restores the windows in `clears` once.
export const ResetCredit = z.object({
  // The service's id for it, where it names one: spending this one rather than whichever it picks.
  id: z.string().optional(),
  expiresAt: z.number().nullable(),
  // The service's own description, such as the promotion it came with.
  label: z.string().nullable().default(null),
  clears: z.array(UsageWindowKind).default([])
})
export type ResetCredit = z.infer<typeof ResetCredit>

export const ResetCredits = z.object({
  available: z.number().int().nonnegative(),
  // The available ones the service listed, soonest to expire first; may be fewer than `available`.
  credits: z.array(ResetCredit),
  // Why the service would not say, when that is something the user can fix: 'cli_version'.
  blockedBy: z.string().nullable().default(null),
  // Core can spend one itself (usage.useResetCredit); otherwise only the agent's own app can.
  usable: z.boolean().optional()
})
export type ResetCredits = z.infer<typeof ResetCredits>

// reset: one was spent and the windows cleared · nothing-to-reset: nothing was used up, so none was
// spent · no-credit: none left · already-used: this request id was spent before.
export const ResetCreditOutcome = z.enum(['reset', 'nothing-to-reset', 'no-credit', 'already-used'])
export type ResetCreditOutcome = z.infer<typeof ResetCreditOutcome>

// A reset the service gave everyone, as announced in public (on X) and gathered by a community
// tracker: reset: everyone's windows cleared · banked: a reset credit for every paid account ·
// upcoming: announced, not landed yet; `scheduledFor` is the tracker's estimate of when.
export const GlobalReset = z.object({
  kind: z.enum(['reset', 'banked', 'upcoming']),
  at: z.number(),
  text: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  scheduledFor: z.number().nullable(),
  // An upcoming event can restore quota or distribute a card; absent on older cores.
  resetType: z.enum(['reset', 'banked']).nullable().optional()
})
export type GlobalReset = z.infer<typeof GlobalReset>

// A community tracker credited for what it gathered, as it asks to be.
export const ResetSource = z.object({ name: z.string(), url: z.string() })
export type ResetSource = z.infer<typeof ResetSource>

export const GlobalResets = z.object({
  latest: GlobalReset.nullable(),
  upcoming: GlobalReset.nullable(),
  // The tracker's odds of another within 48 hours, from past intervals; null without enough history.
  chance48h: z.number().min(0).max(1).nullable(),
  checkedAt: z.number(),
  // Who told of these; older cores leave it out, asking LimitReset and Codex Resets only.
  sources: z.array(ResetSource).optional()
})
export type GlobalResets = z.infer<typeof GlobalResets>

export const AgentUsage = z.object({
  agent: AgentKind,
  // The account it is of (AgentAccount.id); older cores leave it out, for the default account.
  account: z.string().optional(),
  status: UsageStatus,
  windows: z.array(UsageWindow),
  plan: z.string().nullable(),
  // Stable code the UI can localize, e.g. 'auth-expired'.
  error: z.string().nullable(),
  updatedAt: z.number(),
  // Only Codex reports these; null when there are none to show or the agent has no such thing.
  resetCredits: ResetCredits.nullable().default(null),
  // The wallet the service reports apart from its windows (TRAE's credits); older cores leave it out.
  wallet: UsageWallet.nullable().optional(),
  // The subscription it reports apart from its windows; older cores leave it out.
  subscription: UsageSubscription.nullable().optional(),
  // For an agent the tracker follows (AgentDescriptor.resetTracker), while the user has it on
  // (ChatSettings.resetAnnouncements). Older cores leave it out.
  globalResets: GlobalResets.nullable().optional(),
  // Where the user has it read less often than usual (ChatSettings.quotaReads).
  reads: z.enum(['hourly', 'manual']).optional().catch(undefined)
})
export type AgentUsage = z.infer<typeof AgentUsage>

// A provider reports plan windows or a pay-as-you-go balance with the key saved for it.
export const ProviderPlanUsage = z.object({
  status: UsageStatus,
  windows: z.array(UsageWindow),
  plan: z.string().nullable(),
  wallet: UsageWallet.extend({
    toppedUp: z.string().optional(),
    granted: z.string().optional()
  }).optional(),
  // Stable code the UI can localize: 'auth-expired' is the key being refused, 'no-subscription'
  // the key holding no active plan.
  error: z.string().nullable(),
  updatedAt: z.number(),
  // How long the numbers stand, where they are read less often than usual; else QUOTA_STALE_MS.
  staleAfterMs: z.number().positive().optional()
})
export type ProviderPlanUsage = z.infer<typeof ProviderPlanUsage>

// A plugin's quota (contributes.quotas) as last read: id is the one its manifest declares.
// identity: whose it is, as a mark that is new whenever the account may be another (PluginCheckin.identity).
export const PluginQuota = z.object({ plugin: z.string().max(120), id: z.string().max(32), usage: ProviderPlanUsage, identity: z.string().max(64).optional() })
export type PluginQuota = z.infer<typeof PluginQuota>
// Every one there is a reading of; one a client cannot read (a newer core's) is left out alone.
export const PluginQuotas = z.object({ quotas: z.array(z.unknown()).transform((quotas) => quotas.flatMap((quota) => {
  const parsed = PluginQuota.safeParse(quota)
  return parsed.success ? [parsed.data] : []
})) })

// What judging a reading takes, so an agent's usage and a provider's plan are judged alike.
export type QuotaReading = Pick<AgentUsage, 'status' | 'windows' | 'updatedAt'> & {
  wallet?: UsageWallet | null
  subscription?: UsageSubscription | null
  staleAfterMs?: number
  reads?: AgentUsage['reads']
}

export function usageReadable(kinds: ReadonlySet<string>, usage: AgentUsage): boolean {
  return usage.windows.every((window) => kinds.has(window.kind))
}

// Something a client can show: a window, a wallet, or a subscription. A signed-out account, or an
// older CLI that answered nothing, has none, and the status bar leaves it out rather than draw an
// empty segment.
export function usagePresentable(usage: QuotaReading): boolean {
  return usage.status !== 'signed-out' && (usage.windows.length > 0 || usage.wallet != null || usage.subscription != null)
}

export type UsageLevel = 'normal' | 'warning' | 'critical'

export function usageLevel(usedPercent: number): UsageLevel {
  if (usedPercent >= 80) {
    return 'critical'
  }
  return usedPercent >= 60 ? 'warning' : 'normal'
}

// Tells the windows of one reading apart.
export const usageWindowKey = ({ kind, windowMinutes, model, label }: UsageWindow): string => JSON.stringify([kind, windowMinutes, model, label ?? null])

// The window closest to its cap is the one that will stall the agent first.
export function tightestWindow(windows: readonly UsageWindow[]): UsageWindow | null {
  return windows.reduce<UsageWindow | null>(
    (tightest, window) => (!tightest || window.usedPercent > tightest.usedPercent ? window : tightest),
    null
  )
}

// The one model every window of a reading caps, null where any is shared or they cap different ones.
export function onlyCap(windows: readonly UsageWindow[]): string | null {
  const model = windows[0]?.model
  return model && windows.every((window) => window.model === model) ? model : null
}

// ok: room to run · tight: close to a cap · exhausted: a cap is reached, the agent would stall
// unknown: nothing to judge by (signed out, no reading yet)
export type QuotaState = 'ok' | 'tight' | 'exhausted' | 'unknown'

// `window` is the one the state comes from; `stale` means the numbers may have moved since.
export type QuotaVerdict = { state: QuotaState; window: UsageWindow | null; stale: boolean }

// Two missed polls: numbers older than this are shown with a caveat.
export const QUOTA_STALE_MS = 30 * 60_000

export function quotaStaleAfter(usage: Pick<QuotaReading, 'staleAfterMs' | 'reads'>): number {
  return usage.staleAfterMs ?? (usage.reads === 'hourly' ? 2 * 60 * 60_000 : QUOTA_STALE_MS)
}

// `model` is any text naming the model to run (its id, label, description): a model-specific
// cap counts when that text names it, as 'Opus' names "Opus 5.5". Without one, only the caps
// every model shares count.
export function capCounts(cap: UsageWindow['model'], model?: string | null): boolean {
  return cap === null || (model?.toLowerCase().includes(cap.toLowerCase()) ?? false)
}

// `model`: as capCounts takes it.
export function quotaVerdict(usage: QuotaReading | null | undefined, now: number, model?: string | null): QuotaVerdict {
  if (!usage || usage.status === 'signed-out') {
    return { state: 'unknown', window: null, stale: false }
  }
  const old = now - usage.updatedAt > quotaStaleAfter(usage)
  const stale = usage.status === 'error' || old
  // Used up with no word on when it lifts, and no read coming to tell: it may have lifted long ago.
  const unsettled = (window: UsageWindow) => usage.reads === 'manual' && old && window.resetsAt === null && windowExhausted(window)
  const counted = usage.windows.filter((window) => capCounts(window.model, model))
  const windows = counted.filter(
    // A window past its reset has started over; its percentage is from before.
    (window) => (window.resetsAt === null || window.resetsAt > now) && !unsettled(window)
  )
  const window = tightestWindow(windows)
  if (!window) {
    if (counted.some(unsettled)) return { state: 'unknown', window: null, stale }
    // A cap on one provider's models ('opencode-go/') tells nothing of the agent's other providers.
    const told = usage.windows.some((each) => !each.model?.endsWith('/') || capCounts(each.model, model))
    return { state: told ? 'ok' : 'unknown', window: null, stale }
  }
  if (windowExhausted(window)) {
    return { state: 'exhausted', window, stale }
  }
  return { state: usageLevel(window.usedPercent) === 'critical' ? 'tight' : 'ok', window, stale }
}
