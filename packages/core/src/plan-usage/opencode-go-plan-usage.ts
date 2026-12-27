import { z } from 'zod'
import type { UsageWindow } from '@antumi/protocol'
import { UsageFetchError } from '../usage-source'
import { fetchPlanJson, planOrigin, type PlanUsageReader } from './plan-usage-reader'

// OpenCode Go's monthly plan: what is left of the 5-hour, weekly and monthly allowances its
// subscription models share, read with the plan's key from opencode.ai alone, where the key was
// made. The endpoint does not say which plan a key holds (Go, Go Plus or Go Teams), so the reading
// names no plan of its own rather than guess one.
const HOSTS: Readonly<Record<string, string>> = { 'opencode.ai': 'https://opencode.ai' }
const PATH = '/inference/go/v1/usage'

const Window = z.looseObject({
  percent: z.number().finite().optional().catch(undefined),
  // ISO text, or epoch seconds where the number is too small to be milliseconds.
  resetsAt: z.union([z.string(), z.number()]).optional().catch(undefined),
  // 'ok' or 'rate-limited' today; read for the day the reading acts on it (below).
  status: z.string().optional().catch(undefined)
})
const Body = z.looseObject({
  usage: z.looseObject({
    rolling: Window.optional().catch(undefined),
    weekly: Window.optional().catch(undefined),
    monthly: Window.optional().catch(undefined)
  }).optional().catch(undefined)
})

// Epoch milliseconds, or seconds where the number is too small to be milliseconds; ISO text as its
// own date. Nothing usable comes back as null.
function resetsOf(value: string | number | undefined): number | null {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null
  return value < 1e12 ? value * 1000 : value
}

const WINDOWS = [
  { field: 'rolling', kind: 'session', windowMinutes: 300 },
  { field: 'weekly', kind: 'weekly', windowMinutes: 10_080 },
  { field: 'monthly', kind: 'monthly', windowMinutes: 43_200 }
] as const

export function parseOpenCodeGoUsage(raw: unknown): { windows: UsageWindow[]; plan: string | null } {
  const body = Body.safeParse(raw).data
  const windows: UsageWindow[] = []
  for (const each of WINDOWS) {
    const entry = body?.usage?.[each.field]
    if (!entry || entry.percent === undefined) continue
    // A share outside 0 to 100 is the service's to correct, not ours to guess at.
    const usedPercent = Math.min(100, Math.max(0, entry.percent))
    // Where `status` says 'rate-limited' with the share at 100 and the plan's balance is on, the
    // service lets the request through anyway. The day that is seen on a real account, this is the
    // place the reading would say so; nothing is invented for it yet.
    windows.push({ kind: each.kind, model: null, usedPercent, windowMinutes: each.windowMinutes, resetsAt: resetsOf(entry.resetsAt) })
  }
  if (windows.length === 0) throw new UsageFetchError('request-failed', 'Unrecognized OpenCode Go usage')
  return { windows, plan: null }
}

export const readOpenCodeGoPlanUsage: PlanUsageReader = async (provider, apiKey) => {
  const url = `${planOrigin(provider, HOSTS)}${PATH}`
  // The key goes as a bearer token, over the agent's proxy where one is set. A 403 here is the key
  // holding no Go subscription (an EntitlementError), not a key refused outright.
  const response = await fetchPlanJson(provider, url, { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }, { agent: 'opencode', forbidden: 'no-subscription' })
  if (!response.ok) throw new UsageFetchError('request-failed', `OpenCode Go answered ${response.status}`)
  return parseOpenCodeGoUsage(response.body)
}
