import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UsageWindow } from '@antumi/protocol'
import { findOnPath } from '../../environment-check'
import { UsageFetchError, type UsageAccountContext, type UsageReading, type UsageSource } from '../../usage-source'
import { opencodeCompatible, opencodeOutput, opencodeVersion } from './opencode-cli'

// No Go quota to read (signed out of OpenCode Console, no subscription, or a version without the
// endpoint): do not start OpenCode again for an hour unless the user asks.
export const NO_QUOTA_COOLDOWN_MS = 60 * 60_000
const USAGE_TIMEOUT_MS = 30_000
const OPENCODE_GO_MODEL = 'opencode-go/'

const GO_WINDOWS: readonly { key: string; kind: UsageWindow['kind']; windowMinutes: number }[] = [
  { key: 'rolling', kind: 'session', windowMinutes: 300 },
  { key: 'weekly', kind: 'weekly', windowMinutes: 10_080 },
  { key: 'monthly', kind: 'monthly', windowMinutes: 43_200 }
]

const emptyReading = (): UsageReading => ({ signedIn: true, windows: [], plan: null })

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Milliseconds, seconds (below 1e12) or an ISO string; null when absent, unreadable or non-positive.
function parseResetAt(value: unknown): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return numeric <= 0 ? null : numeric < 1e12 ? numeric * 1000 : numeric
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) || parsed <= 0 ? null : parsed
  }
  return null
}

function parseWindow(entry: unknown, kind: UsageWindow['kind'], windowMinutes: number): UsageWindow | null {
  if (!isRecord(entry)) return null
  const percent = entry.percent
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return null
  const usedPercent = Math.min(100, Math.max(0, percent))
  const window: UsageWindow = {
    kind,
    model: OPENCODE_GO_MODEL,
    usedPercent,
    windowMinutes,
    resetsAt: parseResetAt(entry.resetsAt)
  }
  // limited false at 100% means the service still allows requests, so it is not exhausted.
  return usedPercent >= 100 && entry.limited === false ? { ...window, limited: false } : window
}

export function parseOpenCodeUsage(raw: unknown): UsageReading {
  let value = raw
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return emptyReading()
    }
  }
  if (!isRecord(value) || !('data' in value)) return emptyReading()
  const data = value.data
  if (data === null) return { signedIn: false }
  if (!isRecord(data)) return emptyReading()
  const go = data.go
  if (!isRecord(go)) return emptyReading()
  const windows = GO_WINDOWS.flatMap(({ key, kind, windowMinutes }) => {
    const window = parseWindow(go[key], kind, windowMinutes)
    return window ? [window] : []
  })
  return { signedIn: true, windows, plan: windows.length > 0 ? 'Go' : null }
}

function errorDetails(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : ''
  const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : ''
  return [error.message, stdout, stderr].filter(Boolean).join('\n')
}

// The experimental endpoint may not exist on every version, or the command may not accept it yet:
// that is not a failure worth reporting, just no quota to show.
const UNSUPPORTED_ERROR = /\bhttp\s+(?:404|405|501)\b|\b(?:404\s+not\s+found|405\s+method\s+not\s+allowed|501\s+not\s+implemented)\b|unknown (?:sub)?command|unknown (?:option|flag|argument)|unrecognized (?:sub)?command|unrecognized (?:option|flag|argument)|invalid command/i
const AUTH_ERROR = /\b401\b|unauthorized|unauthenticated/i

export function createOpenCodeUsage(now: () => number = Date.now): UsageSource {
  let resting: { reading: UsageReading; until: number } | null = null
  // Whether the last answer had Go windows: most people run OpenCode on another provider, and a
  // failure to read a plan they do not have is not theirs to see.
  let subscribed = false

  const settle = (reading: UsageReading): UsageReading => {
    subscribed = reading.signedIn && reading.windows.length > 0
    resting = subscribed ? null : { reading, until: now() + NO_QUOTA_COOLDOWN_MS }
    return reading
  }

  return async (_home?: string, account?: UsageAccountContext): Promise<UsageReading> => {
    if (account?.manual !== true && resting && now() < resting.until) return resting.reading
    const command = await findOnPath('opencode', process.env.PATH ?? '', process.platform)
    if (!command) return { signedIn: false }
    const version = await opencodeVersion(command)
    if (!opencodeCompatible(version)) return { signedIn: false }

    // An empty folder keeps project config out of the probe; OpenCode still reads the user's own
    // credentials read-only.
    const emptyDir = await mkdtemp(path.join(os.tmpdir(), 'antumi-opencode-usage-'))
    try {
      let printed: string
      try {
        printed = await opencodeOutput(command, ['api', '--standalone', 'GET', '/api/experimental/usage/limits'], emptyDir, USAGE_TIMEOUT_MS)
      } catch (error) {
        const details = errorDetails(error)
        if (AUTH_ERROR.test(details)) {
          throw new UsageFetchError('auth-expired', `OpenCode usage request was refused: ${details}`)
        }
        if (UNSUPPORTED_ERROR.test(details)) return settle(emptyReading())
        if (subscribed) throw new UsageFetchError('request-failed', details || 'OpenCode usage request failed')
        console.warn('[antumi-core] opencode usage could not be read:', details)
        return emptyReading()
      }
      let parsed: unknown = null
      if (printed.trim()) {
        try {
          parsed = JSON.parse(printed)
        } catch {
          parsed = null
        }
      }
      return settle(parseOpenCodeUsage(parsed))
    } finally {
      await rm(emptyDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

export const readOpenCodeUsage = createOpenCodeUsage()
