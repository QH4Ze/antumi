import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, AgentWork as Work, Conversation, Proposal, Routine, ScheduledRun, createRpcClient, proposalItem, proposalQuestion, userQuestionItem, type RpcConnection } from '@antumi/protocol'
import { receiveTodos } from '../conversation-todos'
import { renderToStaticMarkup, testCore } from '../test-host'
import { AgentWork } from './AgentWork'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (original) => {
  const zustand = await original<typeof import('zustand')>()
  const make = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => (selector ? selector(store.getState()) : store.getState()), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => (initializer ? make(initializer) : make) }
})

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const profile = AgentProfile.parse({ id: id(1), name: '值班', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const chat = (n: number, title: string, fields: Record<string, unknown> = {}) => Conversation.parse({
  id: id(n), title, titleLocked: true, agent: 'claude', profile, workspacePath: '/p', projectPaths: ['/p'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1, ...fields
})
const left = (requestId: string, title: string) => ({ requestId, kind: 'question', tool: null, title, decisions: [], open: 1, async: true })
const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['conversation-todos', 'todo-asks', 'proposals'], close() {}, closed: new Promise(() => {}) }
const work = (fields: object = {}) => Work.parse({ tasks: [], calls: [], runs: [], handedOut: [], asks: [], ...fields })
const render = (given: Work | null = work(), memories = 0) => renderToStaticMarkup(createElement(AgentWork, { profile, work: given, memories }))
// The cards load once there is one to show.
const loaded = async (given: Work, memories = 0) => { render(given, memories); await vi.dynamicImportSettled(); return render(given, memories) }
const headings = (html: string) => [...html.matchAll(/<h4[^>]*>([^<]+)/g)].map(([, title]) => title)

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  testCore.setState({ rpc, agentProfiles: { [profile.id]: profile } })
  receiveTodos(id(4), [])
})

it('says it in a sentence where there is nothing at all, and lists no part with nothing in it', () => {
  expect(render(null)).not.toContain('手上还没有事')
  expect(render()).toContain('手上还没有事')
  expect(headings(render())).toEqual([])
  expect(headings(render(work(), 2))).toEqual(['等你'])
})

it('has everything of the agent in one place, the most pressing first', async () => {
  const asked = userQuestionItem({ id: 'one', stageId: 's', asked: { questions: [{ question: '要不要先回滚？', options: [{ label: '先回滚' }, { label: '等修复' }] }], context: '连接池配置' }, state: 'open', answers: null, askedAt: 1 })
  const patrol = Routine.parse({
    id: id(50), title: '值班 · 巡视', enabled: true, schedule: { kind: 'daily', time: '10:00' }, target: { kind: 'profile', profileId: profile.id, into: 'new', projectPaths: [], text: '看' }, patrol: true,
    nextRunAt: Date.now() + 9e7, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 1, updatedAt: 1
  })
  const wake = ScheduledRun.parse({ id: id(60), target: { kind: 'conversation', conversationId: id(2), text: '看 CI 绿了没', wake: true }, title: 't', agent: 'claude', notBefore: Date.now() + 6e6, resetsAt: null, status: 'waiting', conversationId: id(2), attempts: 0, error: null, createdAt: 1, settledAt: null })
  testCore.setState({
    conversations: Object.fromEntries([chat(2, '排查登录', { userQuestion: left(asked.requestId, '要不要先回滚？') }), chat(3, '写周报', { sessionId: 's', chat: { turn: 'running' } }), chat(4, '巡视', { routineId: id(50) })].map((each) => [each.id, each])),
    routines: [patrol], schedules: [wake]
  })
  receiveTodos(id(4), [{ id: 'g', title: '巡视', note: null, createdAt: 1, updatedAt: 1, items: [{ id: 'i', text: '改等待条件', owner: 'agent', done: false, createdAt: 1, doneAt: null, ask: '改掉', link: 'https://example.com/pull/1' }] }])
  const html = await loaded(work({
    asks: [{ conversationId: id(2), item: asked }],
    runs: [{ id: id(70), routineId: id(50), title: '值班 · 巡视', status: 'started', outcome: 'completed', conversationId: id(4), at: 5, result: '两个检查没过\n详情' }, { id: id(71), routineId: id(50), title: '值班 · 巡视', status: 'started', outcome: 'completed', conversationId: id(4), at: 4, result: 'NO_REPLY', quiet: true }]
  }), 2)
  expect(headings(html)).toEqual(['等你', '在做', '接下来', '建议', '最近完成'])
  expect(html).toContain('2 项待你处理 · 1 项进行中')
  // Answered here, as in its chat.
  for (const text of ['排查登录', '要不要先回滚？', '先回滚', '连接池配置', '2 条记忆待确认']) expect(html).toContain(text)
  expect(html).toContain('写周报')
  for (const text of ['看 CI 绿了没', '的叫醒"', '每天 10:00']) expect(html).toContain(text)
  for (const text of ['改等待条件', '交给它', 'href="https://example.com/pull/1"']) expect(html).toContain(text)
  expect(html).toContain('>两个检查没过</span>')
  expect(html).toContain('没有要告诉你的')
  expect(html).not.toContain('NO_REPLY')
  // Waits for the cards' modules, loaded on demand: over twenty seconds where other runs keep the machine busy.
}, 60_000)

it('makes or declines a proposal there, and leads to the chat where core gives no cards', async () => {
  const proposal = Proposal.parse({ kind: 'agent', reason: '每周都要', fields: { name: '周报助手', agent: 'claude', instructions: '写周报' } })
  const item = proposalItem({ id: 'two', stageId: 's', card: { question: proposalQuestion(proposal, ''), context: '' }, proposal, outcome: null, state: 'open', askedAt: 1 })
  testCore.setState({ conversations: { [id(2)]: chat(2, '聊聊周报', { userQuestion: left(item.requestId, '要建「周报助手」吗？') }) } })
  const html = await loaded(work({ asks: [{ conversationId: id(2), item }] }))
  for (const text of ['聊聊周报', '周报助手', '每周都要', '等你确认']) expect(html).toContain(text)
  expect(html).toMatch(/<button[^>]*class="button primary"[^>]*>创建<\/button>/)
  const { asks: _none, ...older } = work()
  const row = render(older)
  expect(row).toContain('要建「周报助手」吗？')
  expect(row).toContain('来自「聊聊周报」')
  expect(row).not.toContain('chat-request')
})

it('calls its home by what it is, the title being the agent\'s own name', () => {
  const homed = { ...profile, homeConversationId: id(2) }
  testCore.setState({ rpc: { ...rpc, features: [...rpc.features, 'agent-home'] }, conversations: { [id(2)]: chat(2, '值班', { workspaceReadOnly: true, sessionId: 's', chat: { turn: 'running' } }) } })
  expect(renderToStaticMarkup(createElement(AgentWork, { profile: homed, work: work() }))).toContain('<span class="agent-work-title">常驻会话</span>')
})
