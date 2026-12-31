import { getLanguage, localized, t } from './i18n'
import { useEffect, useState } from 'react'
import { USUAL_WINDOW_MINUTES, onlyCap, tightestWindow, usageModelLabel, type AgentUsage, type GlobalResets, type ResetCreditOutcome, type UsageSubscription, type UsageWallet, type UsageWindow } from '@antumi/protocol'
import type { Preferences } from './preferences'
import { labelValue } from './text-punctuation'

// How usage numbers read wherever they show: the status bar, and next to an agent being picked.

export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    // The time stood still while this was off; just mounted, it is current and draws nothing again.
    setNow((previous) => (Date.now() - previous >= 1000 ? Date.now() : previous))
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs, enabled])
  return now
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) {
    return t('statFormat.lessThan1Minute')
  }
  if (minutes < 60) {
    return t('chatTools.min', { minutes: minutes })
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return minutes % 60 ? t('statFormat.hM', { hours: hours, value2: minutes % 60 }) : t('statFormat.h', { hours: hours })
  }
  return hours % 24 ? t('usageFormat.dH', { value1: Math.floor(hours / 24), value2: hours % 24 }) : t('usageFormat.d', { value1: Math.floor(hours / 24) })
}

export function formatClock(at: number, now: number): string {
  const date = new Date(at)
  const time = date.toLocaleTimeString(getLanguage(), { hour: '2-digit', minute: '2-digit', hour12: false })
  if (date.toDateString() === new Date(now).toDateString()) {
    return t('usageFormat.today', { time: time })
  }
  return `${date.toLocaleDateString(getLanguage(), { weekday: 'short' })} ${time}`
}

// Of a window known only by its length, that length where it is not its kind's (90 minutes is no
// "5h"); a month's 28 to 31 days are.
function oddLength({ kind, kindFromLength, windowMinutes }: UsageWindow): string | null {
  const usual = USUAL_WINDOW_MINUTES[kind]
  return kindFromLength && Math.abs(windowMinutes - usual) > usual / 10 ? formatDuration(windowMinutes * 60_000) : null
}

// When every window in a list carries the same model cap (e.g. OpenCode Go's three windows),
// showing the model on each row only repeats it; the list can show the bare periods instead.
export function sharedWindowModel(windows: readonly UsageWindow[]): boolean {
  return windows.length > 1 && onlyCap(windows) !== null
}

export function windowLabel(window: UsageWindow, omitModel = false): string {
  const model = omitModel || !window.model ? null : usageModelLabel(window.model) || null
  if (window.label) return model ? `${model} ${window.label}` : window.label
  const period = oddLength(window) ?? (window.kind === 'session' ? '5h' : window.kind === 'daily' ? t('usageFormat.thisDay') : window.kind === 'monthly' ? t('usageFormat.thisMonth') : t('usageFormat.thisWeek'))
  return model ? `${model} ${period}` : period
}

export function resetText(window: UsageWindow, now: number): string {
  if (window.resetsAt === null) {
    return ''
  }
  if (window.resetsAt <= now) {
    return t('UsageBar.resettingSoon')
  }
  return t('usageFormat.resetsIn', { value1: formatDuration(window.resetsAt - now), value2: formatClock(window.resetsAt, now) })
}

// Urgency colors always follow what is used; only the number and the fill flip.
export function shownPercent(window: UsageWindow, display: Preferences['usageDisplay']): number {
  return display === 'remaining' ? 100 - window.usedPercent : window.usedPercent
}

// How much of the window's time has gone, the mark its meter's fill is read against; null once it
// has no clock to go by.
export function elapsedPercent(window: UsageWindow, now: number): number | null {
  if (window.resetsAt === null || window.resetsAt <= now) return null
  return Math.min(100, Math.max(0, 100 - ((window.resetsAt - now) / (window.windowMinutes * 60_000)) * 100))
}

export function percentText(window: UsageWindow, display: Preferences['usageDisplay']): string {
  const value = Math.round(shownPercent(window, display))
  return display === 'remaining' ? t('usageFormat.remaining', { value: value }) : `${value}%`
}

// A wallet's balance as the service printed it, never turned into a percentage; a missing balance is
// not a balance of zero.
export function walletText(wallet: UsageWallet): string {
  if (wallet.unlimited) {
    return t('AgentAccounts.walletUnlimited')
  }
  const balance = wallet.balance?.trim() ?? ''
  if (balance) {
    return balance
  }
  return wallet.hasCredits ? t('AgentAccounts.walletUnknown') : t('AgentAccounts.walletNone')
}

// The subscription beside the windows. A percentage shows only where the service calculated one, so
// a period whose usage it cannot work out says that and nothing more.
export function subscriptionText(subscription: UsageSubscription): string {
  if (subscription.status === 'none') {
    return t('AgentAccounts.subscriptionNone')
  }
  const parts: string[] = []
  if (subscription.status === 'unlimited') {
    parts.push(t('AgentAccounts.subscriptionUnlimited'))
  } else if (subscription.remainingPercent !== null) {
    parts.push(t('AgentAccounts.subscriptionRemaining', { value1: Math.round(subscription.remainingPercent) }))
  } else {
    parts.push(t('AgentAccounts.subscriptionActive'))
  }
  if (subscription.endsAt !== null) {
    parts.push(t('AgentAccounts.subscriptionEnds', { value1: new Date(subscription.endsAt).toLocaleDateString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric' }) }))
  }
  return parts.join(' · ')
}

export function clearsText(clears: readonly UsageWindow['kind'][]): string {
  const session = clears.includes('session')
  const weekly = clears.includes('weekly')
  if (session && weekly) {
    return t('usageFormat.reset5hAndWeeklyUsage')
  }
  return session ? t('usageFormat.reset5hUsage') : weekly ? t('usageFormat.resetWeeklyUsage') : ''
}

// Said before a reset is spent: it cannot be taken back, and windows with room left waste it.
export function spendNote(usage: AgentUsage, clearing: readonly UsageWindow['kind'][]): string {
  const tightest = tightestWindow(usage.windows)
  const room = tightest && tightest.usedPercent < 100 ? t('usageFormat.quotaRemainsUsingTheCardAfterExhaustionOffers', { value1: 100 - Math.round(tightest.usedPercent) }) : ''
  const session = clearing.includes('session')
  const weekly = clearing.includes('weekly')
  return t('usageFormat.useOneCardToImmediatelyThisCannotBe', { clears: session && weekly ? 'both' : session ? 'session' : weekly ? 'weekly' : 'quota', room: room })
}

export const SPEND_OUTCOME_TEXT: Record<ResetCreditOutcome, string> = localized(() => ({
  reset: t('usageFormat.usedOneResetCardQuotaRestored'),
  'nothing-to-reset': t('usageFormat.noUsedQuotaToResetNoCardConsumed'),
  'no-credit': t('usageFormat.noResetCardsAvailable'),
  'already-used': t('usageFormat.thisResetCardWasAlreadyUsedQuotaRestored')
}))

// The resets a service announced for everyone, line by line: one still to land leads, and the odds
// of another only show while none is announced.
export function globalResetText(resets: GlobalResets, now: number): { upcoming: string | null; latest: string | null; chance: string | null } {
  const { upcoming, latest, chance48h } = resets
  const ago = (at: number) => t('usageFormat.ago', { value1: formatDuration(Math.max(0, now - at)) })
  return {
    upcoming: upcoming
      ? t(upcoming.resetType === 'banked' ? 'usageFormat.resetCardDistributionAnnouncedPosted'
        : upcoming.resetType === 'reset' ? 'usageFormat.serviceWideResetAnnouncedPosted' : 'usageFormat.resetTypeUnknownAnnouncedPosted',
      { value1: upcoming.scheduledFor !== null && upcoming.scheduledFor > now ? t('usageFormat.expected', { value1: formatClock(upcoming.scheduledFor, now) }) : '', value2: ago(upcoming.at) })
      : null,
    latest: latest ? labelValue(latest.kind === 'banked' ? t('usageFormat.latestResetCardDistributionToAllPaidAccounts') : t('usageFormat.latestServiceWideReset'), ago(latest.at)) : null,
    chance: !upcoming && chance48h !== null ? t('usageFormat.aboutChanceOfAnotherResetWithin48Hours', { value1: Math.round(chance48h * 100) }) : null
  }
}
