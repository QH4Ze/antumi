import { describe, expect, it } from 'vitest'
import { AgentProfile, Conversation, Routine, ScheduledRun, Task } from '@antumi/protocol'
import { agentStatus, agentUpcoming, agentWaiting, agentWorking, type AgentFacts, type AgentStatus } from './agent-status'

const id = '11111111-1111-4111-8111-111111111111'
const other = '99999999-9999-4999-8999-999999999999'
const profile = AgentProfile.parse({ id, name: '助理', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const NOW = new Date(2026, 0, 14, 9, 0).getTime()
const at = (hours: number) => NOW + hours * 3_600_000
let n = 0
const uuid = (kind: number) => `${String(kind).repeat(8)}-2222-4222-8222-${String(++n).padStart(12, '0')}`
const chat = (fields: Record<string, unknown> = {}) => Conversation.parse({
  id: uuid(2), title: 't', titleLocked: false, profile, agent: 'claude', workspacePath: '/p', projectPaths: ['/p'],
  managedWorkspace: false, sessionId: 's', chat: { turn: 'idle' }, createdAt: 1, updatedAt: 1, ...fields
})
const task = (fields: Record<string, unknown> = {}) => Task.parse({ id: 't1', title: '修登录', details: '', status: 'running', repos: [], dependsOn: [], agent: 'claude', profileId: id, createdAt: 0, updatedAt: 0, ...fields })
const routine = (fields: Record<string, unknown> = {}, profileId = id) => Routine.parse({
  id: uuid(3), title: '晨报', enabled: true, schedule: { kind: 'manual' }, target: { kind: 'profile', profileId, into: 'new', projectPaths: [], text: '看看' },
  nextRunAt: null, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 1, updatedAt: 1, ...fields
})
const wake = (conversationId: string, notBefore: number, fields: Record<string, unknown> = {}) => ScheduledRun.parse({
  id: uuid(4), target: { kind: 'conversation', conversationId, text: '看 CI', wake: true }, title: 't', agent: 'claude', notBefore, resetsAt: null, status: 'waiting',
  conversationId, attempts: 0, error: null, createdAt: 1, settledAt: null, ...fields
})
const approval = { kind: 'approval', requestId: 'r', tool: 'Bash', title: 'ls', decisions: ['allow', 'deny'], open: 1 }
const left = (requestId: string, title: string, open = 1) => ({ kind: 'question', requestId, tool: null, title, decisions: [], open, async: true })

type Given = { conversations?: Conversation[]; tasks?: Task[]; routines?: Routine[]; schedules?: ScheduledRun[]; unseen?: Record<string, true>; home?: string }
const facts = ({ conversations = [], tasks = [], routines = [], schedules = [], unseen = {}, home }: Given): AgentFacts => ({
  conversations: Object.fromEntries(conversations.map((each) => [each.id, each])), tasks: Object.fromEntries(tasks.map((each) => [each.id, each])), routines, schedules, unseen, home: home ?? null
})
const read = (given: Given) => agentStatus(id, facts(given), NOW)

const running = chat({ title: '分析 #212', chat: { turn: 'running' } })
const waiting = chat({ chat: { turn: 'awaiting', request: approval } })
const answering = chat({ chat: { turn: 'awaiting', request: { ...approval, kind: 'question', tool: null, title: '哪个分支？' } } })
const asked = chat({ sessionId: null, chat: null, userQuestion: left('ask-user:1', '发到哪个分支？') })
const proposed = chat({ sessionId: null, chat: null, userQuestion: left('ask-user:proposal:1', '要建「晨报」吗？') })
const quiet = chat({ updatedAt: at(-2) })
const to = (conversation: Conversation) => ({ kind: 'conversation', id: conversation.id })
const work = { kind: 'section', section: 'work' }

describe('agentStatus', () => {
  it.each<[string, Given, Partial<Omit<AgentStatus, 'target'>> & { target?: unknown }]>([
    // What waits on the user.
    ['an approval', { conversations: [waiting] }, { state: 'awaiting', text: '等你确认 · ls', target: to(waiting) }],
    ['a question its turn waits on', { conversations: [answering] }, { state: 'awaiting', text: '等你回答 · 哪个分支？', target: to(answering) }],
    ['a question left behind, its agent gone', { conversations: [asked] }, { state: 'awaiting', text: '等你回答 · 发到哪个分支？', target: to(asked) }],
    ['a proposal', { conversations: [proposed] }, { state: 'awaiting', text: '等你确认 · 要建「晨报」吗？', target: to(proposed) }],
    ['a task given to it waiting for a reply', { tasks: [task({ awaitingInput: true })] }, { state: 'awaiting', text: '等你回答 · 修登录', target: { kind: 'task', id: 't1' } }],
    ['that task counted once with its chat', { conversations: [asked], tasks: [task({ awaitingInput: true, conversationId: asked.id })] }, { text: '等你回答 · 发到哪个分支？' }],
    ['what it handed out held up on the user', { conversations: [chat({ title: '主会话', delegation: { open: 1, awaiting: 1, writing: false } })] }, { state: 'awaiting', text: '等你确认 · 主会话' }],
    ['work it handed out back for acceptance', { conversations: [chat({ delegation: { open: 0, awaiting: 0, writing: false, review: 2 } })] }, { state: 'awaiting', text: '2 个任务待验收' }],
    ['several things', { conversations: [waiting, asked] }, { state: 'awaiting', text: '2 件事等你', target: work }],
    ['an approval beside work back for acceptance', { conversations: [waiting, chat({ delegation: { open: 0, awaiting: 0, writing: false, review: 2 } })] }, { text: '3 件事等你', target: work }],
    // It wins over everything else.
    ['waiting over working, booked and used', { conversations: [waiting, running], schedules: [wake(running.id, at(1))], routines: [routine({ nextRunAt: at(1) })] }, { state: 'awaiting', text: '等你确认 · ls' }],
    // At work.
    ['a conversation at work', { conversations: [running] }, { state: 'running', text: '运行中 · 分析 #212', target: to(running) }],
    ['its home at work, which goes by nothing more', { conversations: [running], home: running.id }, { state: 'running', text: '运行中' }],
    ['what it handed out at work', { conversations: [chat({ title: '主会话', delegation: { open: 1, awaiting: 0, writing: false } })] }, { state: 'running', text: '委派工作中 · 主会话' }],
    ['a member asking it, not the user', { conversations: [chat({ title: '主会话', delegation: { open: 1, awaiting: 1, asksCaller: 1, writing: false } })] }, { state: 'running', text: '委派工作中 · 主会话' }],
    ['several at work, the latest named', { conversations: [running, chat({ title: '新的', updatedAt: 9, chat: { turn: 'running' } })] }, { state: 'running', text: '2 处运行中 · 新的', target: work }],
    ['working over booked', { conversations: [running], schedules: [wake(running.id, at(1))], routines: [routine({ nextRunAt: at(1) })] }, { state: 'running' }],
    // Booked.
    ['a wake-up', { conversations: [quiet], schedules: [wake(quiet.id, at(1.5))] }, { state: 'scheduled', text: '10:30 叫醒', target: to(quiet) }],
    ['a patrol', { routines: [routine({ nextRunAt: at(25), patrol: true })] }, { state: 'scheduled', text: '明天 10:00 巡视', target: { kind: 'section', section: 'routines' } }],
    ['a routine, by its name', { routines: [routine({ nextRunAt: at(1) })] }, { state: 'scheduled', text: '10:00 晨报' }],
    ['the sooner of the two', { conversations: [quiet], schedules: [wake(quiet.id, at(3))], routines: [routine({ nextRunAt: at(2) })] }, { text: '11:00 晨报' }],
    ['a wake-up held back by the quota', { conversations: [quiet], schedules: [wake(quiet.id, at(1), { resetsAt: at(4) })] }, { text: '13:00 叫醒' }],
    ['a paused routine, another agent\'s, a wake-up gone and a schedule of the user\'s', {
      conversations: [quiet], routines: [routine({ enabled: false, nextRunAt: at(1) }), routine({ nextRunAt: at(1) }, other)],
      schedules: [wake(quiet.id, at(1), { status: 'cancelled' }), wake(quiet.id, at(1), { target: { kind: 'conversation', conversationId: quiet.id, text: '继续' } })]
    }, { state: 'idle' }],
    // Idle.
    ['used a while ago', { conversations: [quiet] }, { state: 'idle', text: '空闲 · 2 小时前', latest: at(-2), target: null }],
    ['used in a conversation since put away', { conversations: [chat({ updatedAt: at(-2), archivedAt: 5, chat: { turn: 'running' } })] }, { state: 'idle', text: '空闲 · 2 小时前' }],
    ['never used', {}, { state: 'idle', text: '还没用过', latest: null, unread: false, target: null }],
    ['a task given to it back for acceptance, the board\'s to say', { tasks: [task({ status: 'review', awaitingInput: true, updatedAt: at(-2) })] }, { state: 'idle' }],
    ['another agent\'s doings', { conversations: [chat({ profile: { ...profile, id: other }, chat: { turn: 'running' } })], tasks: [task({ awaitingInput: true, profileId: other })] }, { state: 'idle', text: '还没用过' }],
    // Unread goes with any of them.
    ['a turn finished unseen', { conversations: [quiet], unseen: { [quiet.id]: true } }, { state: 'idle', unread: true }],
    ['a routine\'s run unread while it works', { conversations: [running], routines: [routine({ unread: 1 })] }, { state: 'running', unread: true }],
    ['another agent\'s run unread', { routines: [routine({ unread: 1 }, other)] }, { unread: false }]
  ])('%s', (_name, given, expected) => {
    expect(read(given)).toMatchObject(expected)
  })
})

it('lists what waits, what is under way and what is booked, for the page to show', () => {
  const given = facts({ conversations: [running, waiting, quiet], schedules: [wake(quiet.id, at(3))], routines: [routine({ nextRunAt: at(2) })] })
  expect(agentWaiting(id, given)).toMatchObject([{ key: waiting.id, count: 1 }])
  expect(agentWorking(id, given).map((each) => each.id)).toEqual([running.id])
  expect(agentUpcoming(id, given)).toMatchObject([{ kind: 'routine', at: at(2) }, { kind: 'wake', at: at(3), conversationId: quiet.id, note: '看 CI' }])
})
