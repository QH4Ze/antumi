import { expect, it } from 'vitest'
import { scheduledRunIn, withoutMessageNotes } from './agent-update'
import { parseHandoffMessage } from './handoff'
import { HANDOFF_CASES, NOTE_CASES, PLAIN, RUN_CASES, STACKED } from './message-notes.cases'

it.each(Object.entries(NOTE_CASES))('takes off what core says ahead of a message: %s', (_kind, cases) => {
  expect(cases.length).toBeGreaterThan(0)
  for (const { message, shown } of cases) expect(withoutMessageNotes(message)).toBe(shown)
})

it('takes them all off at once', () => {
  expect(withoutMessageNotes(STACKED.message)).toBe(STACKED.shown)
  expect(scheduledRunIn(STACKED.message)).toMatchObject({ wake: true, text: STACKED.shown })
})

it('tells a run nobody typed, who it is from and what it asked', () => {
  for (const { message, routine, wake, text } of RUN_CASES) {
    expect(scheduledRunIn(message)).toMatchObject({ routine, text, ...(wake ? { wake } : {}) })
    expect(withoutMessageNotes(message)).toBe(text)
  }
})

it('tells a handoff, and what the user added to it', () => {
  for (const { message, note } of HANDOFF_CASES) expect(parseHandoffMessage(message)?.note ?? null).toBe(note)
})

it('leaves the user’s own words as they are', () => {
  for (const text of PLAIN) expect([withoutMessageNotes(text), scheduledRunIn(text)]).toEqual([text, null])
})
