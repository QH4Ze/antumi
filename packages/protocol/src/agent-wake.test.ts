import { describe, expect, it } from 'vitest'
import { withoutMessageNotes } from './agent-update'
import { conversationRunRule, leftOpen, mayWake, nextWake, wakeTime } from './agent-wake'
import { isTaskOver } from './task'
import { WAKE_NOTE, parseScheduledRun, scheduledRunMessage } from './scheduled-run-note'
import type { AskUserPlace } from './user-question'

const id = '00000000-0000-4000-8000-000000000001'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const now = Date.parse('2026-01-31T08:00:00+08:00')

describe('who may book a wake-up', () => {
  it.each<[string, Partial<AskUserPlace>, Parameters<typeof mayWake>[1], boolean]>([
    ["a chat, an agent's home, a task's, a routine's run or a hub", {}, {}, true],
    ['one whose agent cannot go on unattended', { agent: 'cursor' }, {}, false],
    ['a delegated member', { parentConversationId: id, agentCallId: id }, {}, false],
    ['a handed-out task', {}, { handedOut: true }, false],
    ['a team member', { squadRunId: id }, {}, false],
    ["a team's leader", {}, { squad: true }, false],
    ['a group chat member', { discussionId: id }, {}, false],
    ['a helper', { helperOf: id }, {}, false],
    ['a chat platform conversation', { channel: { channelId: id, platform: 'slack', place: 'general', asker: 'Ann', open: true } as NonNullable<AskUserPlace['channel']> }, {}, false]
  ])('%s', (_name, place, facts, allowed) => {
    expect(mayWake({ agent: 'claude', ...place }, facts)).toBe(allowed)
  })
})

describe('when a wake-up comes', () => {
  it.each([
    ['minutes from now', { after_minutes: 20 }, now + 20 * MINUTE],
    ['the shortest', { after_minutes: 1 }, now + MINUTE],
    ['the longest', { after_minutes: 30 * 24 * 60 }, now + 30 * DAY],
    ['a moment with its zone', { at: '2026-01-31T09:00:00+08:00' }, now + 60 * MINUTE],
    ['a moment in UTC', { at: '2026-01-31T01:00:00Z' }, now + 60 * MINUTE]
  ])('takes %s', (_name, input, at) => {
    expect(wakeTime(input, now)).toEqual({ at })
  })

  it.each([
    ['neither', {}, '给一个'],
    ['both', { after_minutes: 5, at: '2026-01-31T09:00:00+08:00' }, '只给一个'],
    ['less than a minute', { after_minutes: 0.5 }, '1 分钟以后'],
    ['the past', { at: '2026-01-31T07:00:00+08:00' }, '1 分钟以后'],
    ['over thirty days', { after_minutes: 30 * 24 * 60 + 1 }, '30 天以内'],
    ['a moment without a zone', { at: '2026-01-31T09:00:00' }, '带时区'],
    ['no moment at all', { at: '明天' }, '带时区']
  ])('refuses %s, saying what to change', (_name, input, problem) => {
    expect(wakeTime(input, now)).toEqual({ problem: expect.stringContaining(problem) })
  })
})

describe('how many wake-ups may follow one another', () => {
  it.each([
    ['the first, in any other turn', null, 1],
    ['one booked in the first', { nth: 1 }, 2],
    ['the 24th to follow on', { nth: 24 }, 25],
    ['one too many', { nth: 25 }, null],
    ['after the user did something', { nth: 0 }, 1],
    ['one booked before they were counted', {}, 2]
  ] as const)('%s', (_name, from, nth) => {
    expect(nextWake(from)).toBe(nth)
  })
})

it.each([
  [true, false, 'question'], [true, true, 'question'], [false, true, 'wake'], [false, false, null]
] as const)('is not done with a question open (%s) or a wake-up to come (%s): %s', (asks, wakes, left) => {
  expect(leftOpen({ asks, wakes })).toBe(left)
})

it('closes what a task left open once it is accepted or given up, not as it is handed in', () => {
  expect((['pending', 'running', 'review', 'done', 'abandoned'] as const).filter(isTaskOver)).toEqual(['done', 'abandoned'])
})

describe('how a scheduled run goes on in a conversation', () => {
  it.each([
    ['ask', 'ask'], ['acceptEdits', 'acceptEdits'], ['plan', 'plan'], ['readOnly', 'readOnly'], ['auto', 'auto'], ['bypass', 'bypass'], [null, 'ask']
  ] as const)("keeps an agent's wake-up in the mode it finds: %s", (current, permission) => {
    expect(conversationRunRule({ wake: true }, current, 'bypass')).toEqual({ kind: 'kept', permission })
  })

  it.each(['ask', 'plan', 'bypass', null] as const)("runs the user's own unattended whatever the mode: %s", (current) => {
    expect(conversationRunRule({}, current, 'bypass')).toEqual({ kind: 'unattended', mode: 'bypass' })
  })
})

it("reads a wake-up's message as the agent's own, its note apart", () => {
  const message = scheduledRunMessage(WAKE_NOTE, '看 CI 过了没有')
  expect(parseScheduledRun(message)).toEqual({ routine: null, note: WAKE_NOTE, text: '看 CI 过了没有', wake: true })
  expect(withoutMessageNotes(message)).toBe('看 CI 过了没有')
})
