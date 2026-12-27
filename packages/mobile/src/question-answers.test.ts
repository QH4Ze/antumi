import { describe, expect, it } from 'vitest'
import {
  EMPTY_QUESTION_DRAFT,
  allowsFreeText,
  collectQuestionAnswers, shownWith,
  isQuestionAnswered,
  toggleQuestionOption,
  typedAnswer,
  writeQuestionAnswer
} from './question-answers'

describe('question answers on mobile', () => {
  it('allows free text unless freeTextField is explicitly false', () => {
    expect(allowsFreeText({ freeTextField: undefined })).toBe(true)
    expect(allowsFreeText({ freeTextField: 'q1_other' })).toBe(true)
    expect(allowsFreeText({ freeTextField: false })).toBe(false)
  })

  it('stores custom text under the question id when freeTextField is omitted', () => {
    const single = { id: 'q1', multiSelect: false, freeTextField: undefined }
    const multi = { id: 'q2', multiSelect: true, freeTextField: undefined }

    let draft = toggleQuestionOption(EMPTY_QUESTION_DRAFT, single, 'Red')
    expect(isQuestionAnswered(draft, single)).toBe(true)
    // Typing into a single-choice question replaces the picked option.
    draft = writeQuestionAnswer(draft, single, '  Green  ')
    expect(typedAnswer(draft, single)).toBe('  Green  ')
    expect(collectQuestionAnswers([single], draft)).toEqual({ q1: ['Green'] })

    // Picking again clears the typed answer.
    draft = toggleQuestionOption(draft, single, 'Blue')
    expect(typedAnswer(draft, single)).toBe('')
    expect(collectQuestionAnswers([single], draft)).toEqual({ q1: ['Blue'] })

    // Multi-select keeps both picked options and the custom answer under the question id.
    let multiDraft = toggleQuestionOption(EMPTY_QUESTION_DRAFT, multi, 'Lint')
    multiDraft = writeQuestionAnswer(multiDraft, multi, 'Build')
    expect(collectQuestionAnswers([multi], multiDraft)).toEqual({ q2: ['Lint', 'Build'] })
  })

  it('routes custom text to the named freeTextField for ACP form questions', () => {
    const single = { id: 'q1', multiSelect: false, freeTextField: 'q1_other' }
    const multi = { id: 'q2', multiSelect: true, freeTextField: 'q2_other' }
    const textOnly = { id: 'q3__other', multiSelect: false, freeTextField: 'q3__other' }

    let draft = toggleQuestionOption(EMPTY_QUESTION_DRAFT, single, '1')
    draft = writeQuestionAnswer(draft, single, 'Custom color')
    draft = toggleQuestionOption(draft, multi, '1')
    draft = writeQuestionAnswer(draft, multi, 'Build')
    draft = writeQuestionAnswer(draft, textOnly, 'Extra note')

    expect(collectQuestionAnswers([single, multi, textOnly], draft)).toEqual({
      q1_other: ['Custom color'],
      q2: ['1'],
      q2_other: ['Build'],
      q3__other: ['Extra note']
    })
  })

  it('ignores typed text when freeTextField is false', () => {
    const fixed = { id: 'q1', multiSelect: false, freeTextField: false as const }
    const draft = writeQuestionAnswer(EMPTY_QUESTION_DRAFT, fixed, 'Anything')
    expect(isQuestionAnswered(draft, fixed)).toBe(false)
    expect(collectQuestionAnswers([fixed], draft)).toEqual({})
  })
})

it('says a proposal was shown in full only where its context was, and nothing of a question', () => {
  expect(shownWith({ requestId: 'ask-user:proposal:1', context: '全部内容' })).toEqual({ shownInFull: true })
  expect(shownWith({ requestId: 'ask-user:proposal:1' })).toEqual({})
  expect(shownWith({ requestId: 'ask-user:1', context: '在准备发布' })).toEqual({})
})
