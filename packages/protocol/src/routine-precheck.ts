import { z } from 'zod'
import { ProjectCommand } from './project-config'

// A command run before a routine's scheduled run (feature routine-precheck): the agent starts only
// where it exits with 0, so a routine with nothing to look at spends nothing. Only the user sets it:
// it runs on their machine, and an agent may have read what others wrote.
export const PRECHECK_TIMEOUT_SECONDS = 60
export const MAX_PRECHECK_TIMEOUT_SECONDS = 600
export const RoutinePrecheck = z.object({
  command: ProjectCommand,
  // PRECHECK_TIMEOUT_SECONDS when left out.
  timeoutSeconds: z.number().int().min(1).max(MAX_PRECHECK_TIMEOUT_SECONDS).optional()
})
export type RoutinePrecheck = z.infer<typeof RoutinePrecheck>

// Why such a run was skipped (ScheduledRun.error): the command said no or ran out of time, or it
// could not be run at all.
export const PRECHECK_NOT_PASSED = 'precheck-not-passed'
export const PRECHECK_UNAVAILABLE = 'precheck-unavailable'

export const MAX_PRECHECK_OUTPUT = 4000
export const PRECHECK_PROBLEMS = ['folder-missing', 'command-not-found', 'not-started'] as const
// What the precheck of a skipped run came to, for the user to read; no agent is told of it.
export const RoutinePrecheckResult = z.object({
  // Null where it was stopped or never ran.
  exitCode: z.number().int().nullable(),
  timedOut: z.boolean(),
  // The end of what it printed, or why it could not be started.
  output: z.string(),
  problem: z.enum(PRECHECK_PROBLEMS).nullable().catch(null).optional()
})
export type RoutinePrecheckResult = z.infer<typeof RoutinePrecheckResult>

// Where the command runs: the routine's first project. Null where it has none, and so can have no precheck.
export function precheckFolder(target: { projectPaths: readonly string[] }): string | null {
  return target.projectPaths[0] ?? null
}

export function isPrecheckSkip(run: { status: string; error: string | null }): boolean {
  return run.status === 'cancelled' && (run.error === PRECHECK_NOT_PASSED || run.error === PRECHECK_UNAVAILABLE)
}
