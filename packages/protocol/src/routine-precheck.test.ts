import { describe, expect, it } from 'vitest'
import { MOBILE_METHODS } from './mobile-access'
import { Routine, RoutineFields, RoutineSummary } from './routine'
import { isPrecheckSkip, precheckFolder, RoutinePrecheck } from './routine-precheck'
import { ScheduledRun } from './schedule'

describe('RoutinePrecheck', () => {
  it('takes a command, trimmed, and a timeout of up to ten minutes', () => {
    expect(RoutinePrecheck.parse({ command: '  git fetch  ' })).toEqual({ command: 'git fetch' })
    expect(RoutinePrecheck.parse({ command: 'x', timeoutSeconds: 600 })).toEqual({ command: 'x', timeoutSeconds: 600 })
  })

  it.each([
    { command: ' ' }, { command: 'x'.repeat(4001) }, { command: 'x', timeoutSeconds: 0 }, { command: 'x', timeoutSeconds: 601 }, { command: 'x', timeoutSeconds: 1.5 }
  ])('refuses %o', (precheck) => {
    expect(RoutinePrecheck.safeParse(precheck).success).toBe(false)
  })

  it('is a field the user may set, clear or leave out, and no phone sets or is sent', () => {
    const fields = { title: 'x', schedule: { kind: 'manual' }, target: { kind: 'new', agent: 'claude', projectPaths: ['/code/app'], text: 'go' } }
    expect(RoutineFields.parse(fields)).not.toHaveProperty('precheck')
    expect(RoutineFields.parse({ ...fields, precheck: null }).precheck).toBeNull()
    expect(RoutineFields.parse({ ...fields, precheck: { command: 'x' } }).precheck).toEqual({ command: 'x' })
    expect(Object.keys(Routine.shape)).toContain('precheck')
    expect(Object.keys(RoutineSummary.shape)).not.toContain('precheck')
    expect(MOBILE_METHODS).not.toHaveProperty('routines.create')
    expect(MOBILE_METHODS).not.toHaveProperty('routines.update')
  })

  it('runs in the first project, and nowhere without one', () => {
    expect(precheckFolder({ projectPaths: ['/a', '/b'] })).toBe('/a')
    expect(precheckFolder({ projectPaths: [] })).toBeNull()
  })
})

it('reads what a precheck came to, leaving out a problem it does not know', () => {
  const run = {
    id: '00000001-0000-4000-8000-000000000000', target: { kind: 'routine', routineId: '00000002-0000-4000-8000-000000000000' }, title: 'x', agent: 'claude',
    notBefore: null, resetsAt: null, status: 'cancelled', conversationId: null, attempts: 0, error: 'precheck-unavailable', createdAt: 1, settledAt: 1
  }
  const precheck = { exitCode: null, timedOut: false, output: 'gone' }
  expect(ScheduledRun.parse({ ...run, precheck: { ...precheck, problem: 'of-tomorrow' } }).precheck).toEqual({ ...precheck, problem: null })
  expect(isPrecheckSkip(ScheduledRun.parse(run))).toBe(true)
  expect(isPrecheckSkip({ status: 'cancelled', error: 'previous-running' })).toBe(false)
})
