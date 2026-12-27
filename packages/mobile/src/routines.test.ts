import { expect, it } from 'vitest'
import type { Conversation } from '@antumi/protocol'
import { groupedUnderRoutine, precheckText, runError, runStatus, runStatusLabel } from './routines'
import { fill, strings, t } from './i18n'

it('keeps routine conversations that need an answer in the main list', () => {
  const conversation: Conversation = {
    id: 'conversation', routineId: 'routine', title: 'Daily report', titleLocked: true, agent: 'codex',
    workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: 'session',
    createdAt: 0, updatedAt: 0, chat: { turn: 'idle' }
  }
  const routineIds = new Set(['routine'])
  expect(groupedUnderRoutine(conversation, routineIds)).toBe(true)
  expect(groupedUnderRoutine({ ...conversation, chat: { turn: 'awaiting' } }, routineIds)).toBe(false)
  expect(groupedUnderRoutine({
    ...conversation,
    chat: { turn: 'idle', request: { requestId: 'question', kind: 'question', title: 'Choose a date', tool: null, decisions: [], open: 1, async: true } }
  }, routineIds)).toBe(false)
})

it('says why a routine run waits on a route in the user\'s words', () => {
  expect(runError({ error: 'provider-route-busy' })).toBe(t('providerRouteBusy'))
  expect(runError({ error: 'chat-busy' })).toBe(t('chatBusy'))
})

it.each([
  [{ status: 'cancelled', error: 'precheck-not-passed' }, 'precheckNotPassed'],
  [{ status: 'cancelled', error: 'precheck-unavailable' }, 'precheckUnavailable'],
  [{ status: 'cancelled', error: 'previous-running' }, 'skipped'],
  [{ status: 'cancelled', error: 'previous-awaiting' }, 'skippedAwaiting'],
  [{ status: 'cancelled', error: 'routine-deleted' }, 'cancelled'],
  [{ status: 'started', error: null, outcome: 'completed' }, 'completed'],
  [{ status: 'started', error: null, outcome: 'completed', quiet: true }, 'quiet'],
  [{ status: 'started', error: null, outcome: 'awaiting' }, 'awaiting']
] as const)('says how a run went: %o', (run, status) => {
  expect(runStatus(run)).toBe(status)
  expect(runStatusLabel(run)).toBe(strings.routineRunStatuses[status])
})

it('says what a precheck came to in words, never by its code', () => {
  const precheck = { exitCode: 3, timedOut: false, output: 'nothing new' }
  expect(runError({ error: 'precheck-not-passed' })).toBeNull()
  expect(runError({ error: null })).toBeNull()
  expect(precheckText({ precheck })).toBe(fill(strings.precheckExit, { code: 3 }))
  expect(precheckText({ precheck: { ...precheck, exitCode: null, timedOut: true } })).toBe(strings.precheckTimedOut)
  expect(precheckText({ precheck: { ...precheck, exitCode: null, problem: 'command-not-found' } })).toBe(strings.precheckCommandGone)
  expect(precheckText({})).toBeNull()
})
