import { describe, expect, it } from 'vitest'
import { withoutMessageNotes } from './agent-update'
import { conversationAlert, conversationAsking, openRequestOf } from './conversation-alerts'
import { Conversation } from './conversation'
import { workNoteMessage } from './handed-out-work'
import { UserQuestionsInput, dismissedQuestionNote, mayAskUser, splitUserQuestionNote, userAnswerMessage, userQuestionCard, userQuestionItem, type AskUserPlace } from './user-question'

const id = '00000000-0000-4000-8000-000000000001'
const channel = (open: boolean): AskUserPlace['channel'] => ({ channelId: id, platform: 'slack', place: 'general', asker: 'Ann', open } as NonNullable<AskUserPlace['channel']>)

describe('who may leave the user questions', () => {
  it.each<[string, Partial<AskUserPlace>, Parameters<typeof mayAskUser>[1], boolean]>([
    ["a chat, an agent's home, a task's, a routine's run or a hub", {}, {}, true],
    ['a delegated member', { parentConversationId: id, agentCallId: id }, {}, false],
    ['a handed-out task', {}, { handedOut: true }, false],
    ['a team member', { squadRunId: id }, {}, false],
    ["a team's leader", {}, { squad: true }, false],
    ['a group chat member', { discussionId: id }, {}, false],
    ['a helper', { helperOf: id }, {}, false],
    ['a locked platform conversation', { channel: channel(false) }, {}, false],
    ['an open platform conversation', { channel: channel(true) }, {}, false]
  ])('%s', (_name, place, facts, allowed) => {
    expect(mayAskUser({ agent: 'claude', ...place }, facts)).toBe(allowed)
  })
})

const asked = UserQuestionsInput.parse({
  context: '在准备发布', questions: [
    { question: '发到哪个分支？', options: [{ label: 'main' }, { label: 'beta', description: '先试' }], recommended: 'beta' },
    { question: '叫什么版本？' }
  ]
})

describe('a question for the user', () => {
  it.each([
    ['no question', { questions: [] }],
    ['five questions', { questions: Array.from({ length: 5 }, () => ({ question: 'a' })) }],
    ['seven options', { questions: [{ question: 'a', options: Array.from({ length: 7 }, (_, index) => ({ label: String(index) })) }] }],
    ['too long a question', { questions: [{ question: 'a'.repeat(4001) }] }],
    ['two options alike', { questions: [{ question: 'a', options: [{ label: 'x' }, { label: 'x ' }] }] }],
    ['a recommendation that is no option', { questions: [{ question: 'a', options: [{ label: 'x' }], recommended: 'y' }] }]
  ])('is refused whole with %s', (_name, input) => {
    expect(UserQuestionsInput.safeParse(input).success).toBe(false)
  })

  it('is a question in passing on the card, cancelled when it ends unanswered', () => {
    const row = { id, stageId: 'stage', asked, answers: null, askedAt: 5 }
    expect(userQuestionItem({ ...row, state: 'open' })).toMatchObject({ kind: 'question', async: true, resolution: null, context: '在准备发布', at: 5 })
    expect(userQuestionItem({ ...row, state: 'dismissed' })).toMatchObject({ resolution: 'cancelled', closed: 'dismissed' })
    expect(userQuestionItem({ ...row, state: 'passed' })).not.toHaveProperty('closed')
    expect(userQuestionCard(asked)[0]?.options.map((option) => option.label)).toEqual(['main', 'beta (Recommended)'])
  })

  it('sends the answers with a note clients leave out', () => {
    const sent = userAnswerMessage(asked, { q1: ['beta (Recommended)', '周五再发'], q2: [] })
    const shown = '发到哪个分支？\n→ beta；周五再发\n\n叫什么版本？\n→ （没有回答）'
    expect(sent.endsWith(shown)).toBe(true)
    expect(withoutMessageNotes(sent)).toBe(shown)
    expect(withoutMessageNotes(dismissedQuestionNote([asked]) + workNoteMessage('- 任务 A', sent))).toBe(shown)
  })

  it('tells of the questions put aside ahead of a message, which splits off again', () => {
    const note = dismissedQuestionNote([asked])
    expect(note).toContain('- 发到哪个分支？\n- 叫什么版本？')
    expect(splitUserQuestionNote(`${note}继续`)).toEqual({ note, text: '继续' })
    expect(splitUserQuestionNote('继续')).toEqual({ note: '', text: '继续' })
  })
})

describe('a conversation with a question left for the user', () => {
  const request = { requestId: 'ask-user:1', kind: 'question' as const, tool: null, title: '哪个？', decisions: [], open: 1, async: true }
  const chat = (fields: Partial<Conversation>) => Conversation.parse({ id, title: '', titleLocked: false, agent: 'claude', workspacePath: '/', projectPaths: [], managedWorkspace: false, sessionId: 's', createdAt: 0, updatedAt: 0, ...fields })
  it('asks whether or not its agent still runs, but not while a turn does', () => {
    expect(conversationAsking(chat({ sessionId: null, chat: null, userQuestion: request }))).toBe(true)
    expect(conversationAsking(chat({ chat: { turn: 'idle', request }, userQuestion: request }))).toBe(true)
    expect(conversationAsking(chat({ chat: { turn: 'running', request }, userQuestion: request }))).toBe(false)
    expect(openRequestOf(chat({ sessionId: null, userQuestion: request }))).toEqual(request)
  })
  it('is told of once, as its turn ends', () => {
    const running = chat({ chat: { turn: 'running', request }, userQuestion: request, lastTurn: null })
    const ended = chat({ chat: { turn: 'idle', request }, userQuestion: request, lastTurn: { stageId: 'a', id: 't', state: 'completed' } })
    const gone = chat({ sessionId: null, chat: null, userQuestion: request, lastTurn: null })
    expect(conversationAlert(running, ended, () => false)).toBe('finishedAsking')
    expect(conversationAlert(ended, gone, () => false)).toBeNull()
  })
})
