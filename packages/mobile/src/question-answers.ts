import { isProposalRequest, type ChatItem, type ChatQuestion } from '@antumi/protocol'

export type QuestionDraft = {
  picked: Record<string, string[]>
  typed: Record<string, string>
}

export const EMPTY_QUESTION_DRAFT: QuestionDraft = { picked: {}, typed: {} }

export function allowsFreeText(question: Pick<ChatQuestion, 'freeTextField'>): boolean {
  return question.freeTextField !== false
}

export function typedAnswer(draft: QuestionDraft, question: Pick<ChatQuestion, 'id' | 'freeTextField'>): string {
  return allowsFreeText(question) ? draft.typed[question.id] ?? '' : ''
}

export function isQuestionAnswered(draft: QuestionDraft, question: Pick<ChatQuestion, 'id' | 'freeTextField'>): boolean {
  return typedAnswer(draft, question).trim() !== '' || (draft.picked[question.id]?.length ?? 0) > 0
}

export function toggleQuestionOption(draft: QuestionDraft, question: Pick<ChatQuestion, 'id' | 'multiSelect'>, value: string): QuestionDraft {
  const now = draft.picked[question.id] ?? []
  const selected = question.multiSelect
    ? (now.includes(value) ? now.filter((each) => each !== value) : [...now, value])
    : [value]
  const picked = { ...draft.picked, [question.id]: selected }
  if (question.multiSelect) return { ...draft, picked }
  const typed = { ...draft.typed }
  delete typed[question.id]
  return { picked, typed }
}

export function writeQuestionAnswer(draft: QuestionDraft, question: Pick<ChatQuestion, 'id' | 'multiSelect' | 'freeTextField'>, text: string): QuestionDraft {
  if (!allowsFreeText(question)) return draft
  const typed = { ...draft.typed }
  if (text) typed[question.id] = text
  else delete typed[question.id]
  if (!text.trim() || question.multiSelect) return { ...draft, typed }
  const picked = { ...draft.picked }
  delete picked[question.id]
  return { picked, typed }
}

// Form questions with a named freeTextField send custom text in that field; all other agents take
// custom answers under the question id alongside any multi-select picks, matching desktop.
export function collectQuestionAnswers(questions: readonly Pick<ChatQuestion, 'id' | 'freeTextField'>[], draft: QuestionDraft): Record<string, string[]> {
  const answers: Record<string, string[]> = {}
  for (const question of questions) {
    const selected = draft.picked[question.id] ?? []
    const text = typedAnswer(draft, question).trim()
    if (typeof question.freeTextField === 'string') {
      if (selected.length > 0 && question.freeTextField !== question.id) answers[question.id] = selected
      if (text) answers[question.freeTextField] = [text]
      continue
    }
    const combined = text ? [...selected, text] : selected
    if (combined.length > 0) answers[question.id] = combined
  }
  return answers
}

// What the card says with its answers of a proposal (antumi_propose): that its context, which holds
// all that would be made, was there to read to the end. Core takes no yes to one without it.
export function shownWith(item: Pick<Extract<ChatItem, { kind: 'question' }>, 'requestId' | 'context'>): { shownInFull?: true } {
  return isProposalRequest(item.requestId) && item.context ? { shownInFull: true } : {}
}
