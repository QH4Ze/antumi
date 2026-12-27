import type { AccountCheckin, AgentKind } from '@antumi/protocol'
import { adapterOf } from './agents'
import { UsageFetchError } from './usage-source'

// Today's check-in of a single-account agent read from its own sign-in, without claiming it. Unlike the
// accounts' own check-in (TRAE's), nothing here writes to the service: the user checks in in the app.

function dayIn(timeZone: string, at: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

export async function readNativeCheckinStatus(agent: AgentKind, now: number = Date.now()): Promise<AccountCheckin> {
  const checkin = adapterOf(agent).nativeCheckin
  const timezone = checkin?.timezone ?? null
  if (!checkin) return { state: 'unsupported', day: null, timezone, streakDays: null, error: null, checkedAt: now }
  const day = dayIn(checkin.timezone, now)
  try {
    const reading = await checkin.status()
    if (reading === 'unsupported-sign-in') return { state: 'unsupported', day: null, timezone, streakDays: null, error: null, checkedAt: now, unsupported: 'sign-in' }
    if (reading === 'device-missing') return { state: 'unsupported', day: null, timezone, streakDays: null, error: null, checkedAt: now, blocked: 'device-missing' }
    if (!reading) return { state: 'missing', day: null, timezone, streakDays: null, error: null, checkedAt: now }
    if (reading.checkedIn === true || (reading.checkedIn === false && reading.active === true)) {
      return {
        state: reading.checkedIn ? 'checked-in' : 'available',
        day,
        timezone,
        streakDays: reading.streakDays ?? null,
        error: null,
        checkedAt: now
      }
    }
    if (reading.checkedIn === false && reading.active === false) {
      return { state: 'ended', day, timezone, streakDays: reading.streakDays ?? null, error: null, checkedAt: now }
    }
    throw new UsageFetchError('request-failed', '豆包签到状态无法识别')
  } catch (error) {
    const failure = error instanceof UsageFetchError ? error : null
    return {
      state: 'error',
      day: null,
      timezone,
      streakDays: null,
      error: failure?.code === 'auth-expired' ? 'auth-expired' : 'request-failed',
      ...(failure?.details ?? {}),
      checkedAt: now
    }
  }
}
