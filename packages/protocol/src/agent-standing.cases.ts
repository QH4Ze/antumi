import type { AgentState } from './agent-standing'

// How a saved agent stands, case by case, in plain records as a client is sent them: run by
// protocol's own reading (agent-standing.test.ts) and by the HarmonyOS app's, which is written
// apart (packages/harmony/test/agents.test.ts).

export const CASE_AGENT = '11111111-1111-4111-8111-111111111111'
const OTHER = '99999999-9999-4999-8999-999999999999'
const profile = { id: CASE_AGENT, name: '助理', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 }
export const CASE_NOW = new Date(2026, 0, 14, 9, 0).getTime()
const at = (hours: number) => CASE_NOW + hours * 3_600_000
let n = 0
const uuid = (kind: number) => `${String(kind).repeat(8)}-2222-4222-8222-${String(++n).padStart(12, '0')}`

type Raw = Record<string, unknown> & { id: string }
const chat = (fields: Record<string, unknown> = {}): Raw => ({
  id: uuid(2), title: 't', titleLocked: false, profile, agent: 'claude', workspacePath: '/p', projectPaths: ['/p'],
  managedWorkspace: false, sessionId: 's', chat: { turn: 'idle' }, createdAt: 1, updatedAt: 1, ...fields
})
const task = (fields: Record<string, unknown> = {}): Raw => ({ id: 't1', title: '修登录', details: '', status: 'running', repos: [], dependsOn: [], agent: 'claude', profileId: CASE_AGENT, createdAt: 0, updatedAt: 0, ...fields })
// As a phone's summary of it (RoutineSummary).
const routine = (fields: Record<string, unknown> = {}): Raw => ({
  id: uuid(3), title: '晨报', enabled: true, schedule: { kind: 'manual' }, nextRunAt: null, conversationId: null, lastRun: null, profileId: CASE_AGENT, ...fields
})
const wake = (conversationId: string, notBefore: number, fields: Record<string, unknown> = {}): Raw => ({
  id: uuid(4), target: { kind: 'conversation', conversationId, text: '看 CI', wake: true }, title: 't', agent: 'claude', notBefore, resetsAt: null, status: 'waiting',
  conversationId, attempts: 0, error: null, createdAt: 1, settledAt: null, ...fields
})
const approval = { kind: 'approval', requestId: 'r', tool: 'Bash', title: 'ls', decisions: ['allow', 'deny'], open: 1 }
const left = (requestId: string, title: string) => ({ kind: 'question', requestId, tool: null, title, decisions: [], open: 1, async: true })

export type StandingCase = {
  name: string
  // schedules: only where the case is about them, which no phone is told of.
  given: { conversations?: Raw[]; tasks?: Raw[]; routines?: Raw[]; schedules?: Raw[]; home?: string }
  // about and asks: while it waits. title: of what it asks, what works or what is booked.
  expected: { state: AgentState; about?: 'one' | 'several' | 'review'; asks?: 'answer' | 'confirm' | 'review'; count?: number; title?: string | null; at?: number; latest?: number | null; target: { kind: string; id?: string; section?: string } | null }
}

const running = chat({ title: '分析 #212', chat: { turn: 'running' } })
const waiting = chat({ chat: { turn: 'awaiting', request: approval } })
const answering = chat({ chat: { turn: 'awaiting', request: { ...approval, kind: 'question', tool: null, title: '哪个分支？' } } })
const asked = chat({ sessionId: null, chat: null, userQuestion: left('ask-user:1', '发到哪个分支？') })
const proposed = chat({ sessionId: null, chat: null, userQuestion: left('ask-user:proposal:1', '要建「晨报」吗？') })
const quiet = chat({ updatedAt: at(-2) })
const out = (delegation: Record<string, unknown>, fields: Record<string, unknown> = {}) => chat({ title: '主会话', delegation: { open: 0, awaiting: 0, writing: false, ...delegation }, ...fields })
const held = out({ open: 1, awaiting: 1 })
const review = out({ review: 2 })
const delegating = out({ open: 1 })
const consulted = out({ open: 1, awaiting: 1, asksCaller: 1 })
const newer = chat({ title: '新的', updatedAt: 9, chat: { turn: 'running' } })
const to = (each: Raw) => ({ kind: 'conversation', id: each.id })
const work = { kind: 'section', section: 'work' }
const routines = { kind: 'section', section: 'routines' }

export const STANDING_CASES: readonly StandingCase[] = [
  { name: 'an approval', given: { conversations: [waiting] }, expected: { state: 'awaiting', about: 'one', asks: 'confirm', count: 1, title: 'ls', target: to(waiting) } },
  { name: 'a question its turn waits on', given: { conversations: [answering] }, expected: { state: 'awaiting', about: 'one', asks: 'answer', count: 1, title: '哪个分支？', target: to(answering) } },
  { name: 'a question left behind, its agent gone', given: { conversations: [asked] }, expected: { state: 'awaiting', about: 'one', asks: 'answer', count: 1, title: '发到哪个分支？', target: to(asked) } },
  { name: 'a proposal', given: { conversations: [proposed] }, expected: { state: 'awaiting', about: 'one', asks: 'confirm', count: 1, title: '要建「晨报」吗？', target: to(proposed) } },
  { name: 'a task given to it waiting for a reply', given: { tasks: [task({ awaitingInput: true })] }, expected: { state: 'awaiting', about: 'one', asks: 'answer', count: 1, title: '修登录', target: { kind: 'task', id: 't1' } } },
  { name: 'that task counted once with its chat', given: { conversations: [asked], tasks: [task({ awaitingInput: true, conversationId: asked.id })] }, expected: { state: 'awaiting', about: 'one', asks: 'answer', count: 1, title: '发到哪个分支？', target: to(asked) } },
  { name: 'what it handed out held up on the user', given: { conversations: [held] }, expected: { state: 'awaiting', about: 'one', asks: 'confirm', count: 1, title: '主会话', target: to(held) } },
  { name: 'work it handed out back for acceptance', given: { conversations: [review] }, expected: { state: 'awaiting', about: 'review', asks: 'review', count: 2, title: '主会话', target: to(review) } },
  { name: 'several things', given: { conversations: [waiting, asked] }, expected: { state: 'awaiting', about: 'several', count: 2, target: work } },
  { name: 'an approval beside work back for acceptance', given: { conversations: [waiting, review] }, expected: { state: 'awaiting', about: 'several', count: 3, target: work } },
  { name: 'waiting over working and booked', given: { conversations: [waiting, running], routines: [routine({ nextRunAt: at(1) })] }, expected: { state: 'awaiting', about: 'one', asks: 'confirm', count: 1, title: 'ls', target: to(waiting) } },
  { name: 'a conversation at work', given: { conversations: [running] }, expected: { state: 'running', count: 1, title: '分析 #212', target: to(running) } },
  { name: 'its home at work, which goes by nothing more', given: { conversations: [running], home: running.id }, expected: { state: 'running', count: 1, title: null, target: to(running) } },
  { name: 'the chat of a task given to it, which goes by the task', given: { conversations: [running], tasks: [task({ conversationId: running.id })] }, expected: { state: 'running', count: 1, title: '修登录', target: to(running) } },
  { name: 'what it handed out at work', given: { conversations: [delegating] }, expected: { state: 'running', count: 1, title: '主会话', target: to(delegating) } },
  { name: 'a member asking it, not the user', given: { conversations: [consulted] }, expected: { state: 'running', count: 1, title: '主会话', target: to(consulted) } },
  { name: 'several at work, the latest named', given: { conversations: [running, newer] }, expected: { state: 'running', count: 2, title: '新的', target: work } },
  { name: 'working over booked', given: { conversations: [running], routines: [routine({ nextRunAt: at(1) })] }, expected: { state: 'running', count: 1, title: '分析 #212', target: to(running) } },
  { name: 'a wake-up', given: { conversations: [quiet], schedules: [wake(quiet.id, at(1.5))] }, expected: { state: 'scheduled', title: null, at: at(1.5), target: to(quiet) } },
  { name: 'a routine', given: { routines: [routine({ nextRunAt: at(1) })] }, expected: { state: 'scheduled', title: '晨报', at: at(1), target: routines } },
  { name: 'the sooner of the two', given: { conversations: [quiet], schedules: [wake(quiet.id, at(3))], routines: [routine({ nextRunAt: at(2) })] }, expected: { state: 'scheduled', title: '晨报', at: at(2), target: routines } },
  { name: 'the sooner of two routines', given: { routines: [routine({ nextRunAt: at(4), title: '晚报' }), routine({ nextRunAt: at(2) })] }, expected: { state: 'scheduled', title: '晨报', at: at(2), target: routines } },
  { name: 'a paused routine and another agent\'s', given: { conversations: [quiet], routines: [routine({ enabled: false, nextRunAt: at(1) }), routine({ nextRunAt: at(1), profileId: OTHER })] }, expected: { state: 'idle', latest: at(-2), target: null } },
  { name: 'used in a conversation since put away', given: { conversations: [chat({ updatedAt: at(-2), archivedAt: 5, chat: { turn: 'running' } })] }, expected: { state: 'idle', latest: at(-2), target: null } },
  { name: 'never used', given: {}, expected: { state: 'idle', latest: null, target: null } },
  { name: 'a task given to it back for acceptance, the board\'s to say', given: { tasks: [task({ status: 'review', awaitingInput: true, updatedAt: at(-2) })] }, expected: { state: 'idle', latest: at(-2), target: null } },
  { name: 'another agent\'s doings', given: { conversations: [chat({ profile: { ...profile, id: OTHER }, chat: { turn: 'running' } })], tasks: [task({ awaitingInput: true, profileId: OTHER })] }, expected: { state: 'idle', latest: null, target: null } }
]
