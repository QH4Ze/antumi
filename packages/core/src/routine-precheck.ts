import { stat } from 'node:fs/promises'
import { MAX_PRECHECK_OUTPUT, PRECHECK_NOT_PASSED, PRECHECK_TIMEOUT_SECONDS, PRECHECK_UNAVAILABLE, type RoutinePrecheck, type RoutinePrecheckResult } from '@antumi/protocol'
import { Rejection } from './rejection'
import type { QuietRun, TerminalService } from './terminal-service'

export type PrecheckOutcome =
  | { kind: 'passed' }
  // Nothing was learned, through no fault of the command's: the daemon was away or busy leaving.
  | { kind: 'again' }
  | { kind: 'skipped'; reason: typeof PRECHECK_NOT_PASSED | typeof PRECHECK_UNAVAILABLE; result: RoutinePrecheckResult }

const PASSING = new Set(['daemon-unavailable', 'daemon-retiring', 'agent-cli-maintenance-running', 'session-not-found'])
// What a shell exits with for a command it does not find or may not run; cmd.exe has its own number.
const NOT_FOUND = new Set([126, 127, 9009])

// Runs a routine's precheck where a project's own commands run: in the daemon, by the user's shell.
export async function runPrecheck(terminals: Pick<TerminalService, 'runQuietly'>, { command, timeoutSeconds }: RoutinePrecheck, folder: string, signal: AbortSignal): Promise<PrecheckOutcome> {
  const unavailable = (problem: RoutinePrecheckResult['problem'], output: string, exitCode: number | null = null): PrecheckOutcome =>
    ({ kind: 'skipped', reason: PRECHECK_UNAVAILABLE, result: { exitCode, timedOut: false, output: output.slice(-MAX_PRECHECK_OUTPUT), problem } })
  if (!(await stat(folder).catch(() => null))?.isDirectory()) return unavailable('folder-missing', folder)
  let run: QuietRun
  try {
    run = await terminals.runQuietly(folder, command, { timeoutMs: (timeoutSeconds ?? PRECHECK_TIMEOUT_SECONDS) * 1000, tail: MAX_PRECHECK_OUTPUT, signal })
  } catch (error) {
    if (error instanceof Rejection && PASSING.has(error.reason)) return { kind: 'again' }
    return unavailable('not-started', error instanceof Error ? error.message : String(error))
  }
  const { exitCode, timedOut, output } = run
  if (timedOut) return { kind: 'skipped', reason: PRECHECK_NOT_PASSED, result: { exitCode: null, timedOut, output } }
  if (exitCode === null) return { kind: 'again' }
  if (exitCode === 0) return { kind: 'passed' }
  // The daemon's word for a process that never came to be.
  if (exitCode === -1) return unavailable('not-started', output)
  if (NOT_FOUND.has(exitCode)) return unavailable('command-not-found', output, exitCode)
  return { kind: 'skipped', reason: PRECHECK_NOT_PASSED, result: { exitCode, timedOut, output } }
}
