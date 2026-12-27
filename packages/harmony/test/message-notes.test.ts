import { expect, it } from 'vitest'
import { HANDOFF_CASES, NOTE_CASES, PLAIN, RUN_CASES, STACKED } from '../../protocol/src/message-notes.cases'
import { handoffNote, scheduledRunIn, withoutMessageNotes } from '../entry/src/main/ets/model/message-notes'

// The app cannot run protocol's reading of these, so it is held to the same messages, made as core
// makes them. A failure here means protocol has a note, or words one, that model/message-notes.ts
// does not take off yet.

it.each(Object.entries(NOTE_CASES))('takes off what core says ahead of a message: %s', (_kind, cases) => {
  for (const { message, shown } of cases) expect(withoutMessageNotes(message)).toBe(shown)
})

it('takes them all off at once', () => {
  expect(withoutMessageNotes(STACKED.message)).toBe(STACKED.shown)
  expect(scheduledRunIn(STACKED.message)).toEqual({ routine: null, wake: true, text: STACKED.shown })
})

it('tells a run nobody typed, who it is from and what it asked', () => {
  for (const { message, routine, wake, text } of RUN_CASES) {
    expect(scheduledRunIn(message)).toEqual({ routine, wake, text })
    expect(withoutMessageNotes(message)).toBe(text)
  }
})

it('tells a handoff, and what the user added to it', () => {
  for (const { message, note } of HANDOFF_CASES) expect(handoffNote(message)).toBe(note)
})

it('leaves the user’s own words as they are', () => {
  for (const text of PLAIN) expect([withoutMessageNotes(text), scheduledRunIn(text)]).toEqual([text, null])
})
