import type { Routine } from './routine'
import { isPrecheckSkip, PRECHECK_UNAVAILABLE } from './routine-precheck'
import type { ScheduledRun } from './schedule'

// A routine whose runs keep failing stops itself rather than failing at every occurrence until the
// user looks: after this many failed runs in a row it is paused, and says why (Routine.pausedReason).
export const ROUTINE_FAILURES_TO_PAUSE = 5
export const ROUTINE_PAUSED_BY_FAILURES = 'routine-failures'

type Run = Pick<ScheduledRun, 'status' | 'outcome' | 'finishedAt' | 'error' | 'createdAt'>

// Failures a run of a routine gone or paused meanwhile meets are the user's doing, not the run's.
const NOT_THE_RUNS = new Set(['routine-paused', 'routine-not-found'])

// How a run counts towards pausing: it could not start, or its turn failed; or its turn completed.
// The rest count for nothing: a run let pass, one waiting on the user, one interrupted (the user
// stopped it, or the agent went with the daemon) and one not over yet.
export function routineRunVerdict(run: Run): 'failed' | 'succeeded' | null {
  if (run.status === 'failed') return NOT_THE_RUNS.has(run.error ?? '') ? null : 'failed'
  if (run.status !== 'started' || run.finishedAt == null) return null
  if (run.outcome === 'failed') return 'failed'
  return run.outcome === 'completed' ? 'succeeded' : null
}

// Failed runs in a row, newest first, back to the latest that succeeded or to `since` (when the
// user last resumed the routine: what failed before that they have seen to).
export function failedRunsInARow(runs: readonly Run[], since: number | null): number {
  let failed = 0
  for (const run of runs) {
    if (since !== null && run.createdAt < since) break
    const verdict = routineRunVerdict(run)
    if (verdict === 'succeeded') break
    if (verdict === 'failed') failed++
  }
  return failed
}

// Whether the routine pauses itself now. One run only by hand is left alone: it never runs unattended,
// and the user who starts it sees each failure.
export function pausesForFailures(routine: Pick<Routine, 'enabled' | 'schedule'>, runs: readonly Run[], since: number | null): boolean {
  return routine.enabled && routine.schedule.kind !== 'manual' && failedRunsInARow(runs, since) >= ROUTINE_FAILURES_TO_PAUSE
}

// A precheck that cannot even be run skips every run without a word: after this many in a row the
// routine is paused too, and says so.
export const PRECHECKS_UNAVAILABLE_TO_PAUSE = 10
export const ROUTINE_PAUSED_BY_PRECHECK = 'routine-precheck'
// The latest skips for a precheck kept in a routine's history; counting to a pause takes that many.
export const KEPT_PRECHECK_SKIPS = 10

// A precheck that ran, whatever it said, ends the row, and so does a run; one let pass for another
// reason says nothing of it.
export function pausesForPrecheck(routine: Pick<Routine, 'enabled'>, runs: readonly Run[], since: number | null): boolean {
  let unavailable = 0
  for (const run of runs) {
    if (since !== null && run.createdAt < since) break
    if (run.status === 'cancelled' && !isPrecheckSkip(run)) continue
    if (run.error !== PRECHECK_UNAVAILABLE) break
    unavailable++
  }
  return routine.enabled && unavailable >= PRECHECKS_UNAVAILABLE_TO_PAUSE
}
