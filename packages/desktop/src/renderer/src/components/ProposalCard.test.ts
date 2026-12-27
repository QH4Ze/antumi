import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, Proposal, Routine, createRpcClient, proposalItem, proposalOf, proposalQuestion, type ProposalOutcome, type RpcConnection, type UserQuestionState } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { TEST_HOST, renderToStaticMarkup, testCore } from '../test-host'
import { AgentsView, editAgentProfile } from './AgentProfiles'
import { PendingRequests } from './ChatDock'
import { ProposalCard, ProposalLine } from './ProposalCard'
import { RoutineEditor } from './RoutineEditor'

const captured = vi.hoisted(() => ({ nodes: [] as { props: Record<string, unknown> }[] }))
vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('react/jsx-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (...args: Parameters<typeof runtime.jsx>) => {
    const props = args[1]
    if (props && typeof props === 'object') captured.nodes.push({ props: Object.fromEntries(Object.entries(props)) })
    return runtime.jsx(...args)
  }
  return { ...runtime, jsx: capture, jsxs: capture }
})
vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return { ...runtime, jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
    const props = args[1]
    if (props && typeof props === 'object') captured.nodes.push({ props: Object.fromEntries(Object.entries(props)) })
    return runtime.jsxDEV(...args)
  } }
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
const LONG = `看一遍失败的检查。\n${'说明'.repeat(300)}\n最后一行`
const duty = AgentProfile.parse({ id: id(1), name: '值班', agent: 'claude', capability: 'develop', permissions: { mode: 'ask' }, archivedAt: null, createdAt: 1, updatedAt: 1 })
const routine = (target: object = { kind: 'profile', profileId: duty.id, into: 'new', projectPaths: ['/work/shop'], text: LONG }, extra: object = {}): Proposal => Proposal.parse({
  kind: 'routine', reason: '你说以后每天看', fields: { title: '看检查', schedule: { kind: 'daily', time: '09:00' }, target, ...extra }
})
const agent = Proposal.parse({ kind: 'agent', reason: '每周都要写', fields: { name: '周报', agent: 'codex', model: 'gpt-5', capability: 'develop', description: '写周报时用', instructions: '先看提交，再写' } })
const itemOf = (proposal: Proposal, state: UserQuestionState = 'open', outcome: ProposalOutcome | null = null) =>
  proposalItem({ id: id(9), stageId: 's', card: { question: proposalQuestion(proposal, ''), context: '' }, proposal, outcome, state, askedAt: 1 })
const conversation = Conversation.parse({ id: id(2), title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/', projectPaths: [], managedWorkspace: false, sessionId: null, createdAt: 0, updatedAt: 0 })

let sent: Array<{ method: string; params: unknown }> = []
const card = (proposal: Proposal, editable = true) => {
  captured.nodes = []
  return renderToStaticMarkup(createElement(ProposalCard, { conversationId: conversation.id, item: itemOf(proposal), proposal, editable }))
}
const line = (...args: Parameters<typeof itemOf>) => {
  const item = itemOf(...args)
  return renderToStaticMarkup(createElement(ProposalLine, { item, proposal: proposalOf(item)! }))
}
const press = (label: string) => {
  const found = captured.nodes.find(({ props }) => typeof props.onClick === 'function' && (Array.isArray(props.children) ? props.children : [props.children]).includes(label))
  if (typeof found?.props.onClick !== 'function') throw new Error(`no button ${label}`)
  found.props.onClick()
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  sent = []
  const client = createRpcClient((frame) => sent.push(JSON.parse(frame)))
  const rpc: RpcConnection = { ...client, features: ['routines', 'routine-profiles', 'agent-profiles', 'agent-permissions', 'proposals'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, connection: 'connected', agentProfiles: { [duty.id]: duty } })
})

describe('a proposal in the dock', () => {
  it('shows all a routine would be, how it runs unattended among it, and its instruction to the end', () => {
    const html = card(routine(undefined, { handoff: { kind: 'agent', agent: 'codex', instruction: '修好它' } }))
    for (const text of ['看检查', '定时任务', '每天 09:00', '值班', '遇到要确认的会停下等你', '/work/shop', '自动开始', '修好它', '最后一行', '你说以后每天看']) expect(html).toContain(text)
    expect(html).not.toMatch(/<details[^>]*open/)
  })
  it('says a run is allowed everything where it is', () => {
    testCore.setState({ agentProfiles: { [duty.id]: { ...duty, permissions: { mode: 'bypass' } } } })
    expect(card(routine())).toContain('全部放行，什么都不问')
    expect(card(routine({ kind: 'new', agent: 'claude', projectPaths: [], text: '短' }))).toContain('全部放行，什么都不问')
  })
  it('shows what an agent is for, runs on and may do, a short instruction open', () => {
    const html = card(agent)
    for (const text of ['周报', '智能体', '写周报时用', 'Codex · gpt-5', '可以改文件、运行命令', '先看提交，再写']) expect(html).toContain(text)
    expect(html).toMatch(/<details[^>]*open/)
  })
  it('answers as a question is, with the option that makes it or a no', () => {
    card(agent)
    press('创建')
    press('不用')
    expect(sent.map(({ method, params }) => [method, params])).toEqual([
      ['conversations.respond', { id: conversation.id, requestId: itemOf(agent).requestId, decision: 'allow', answers: { q1: ['创建'] }, shownInFull: true }],
      ['conversations.respond', { id: conversation.id, requestId: itemOf(agent).requestId, decision: 'deny' }]
    ])
  })
  it('stands in the place of the question it is to older clients, with no form where the window has none', () => {
    const html = renderToStaticMarkup(createElement(PendingRequests, { conversation, pending: [itemOf(agent)], tools: new Map(), modes: [] }))
    expect(html).toContain('chat-proposal')
    expect(html).not.toContain('先改再建')
    expect(card(agent)).toContain('先改再建')
  })
})

describe('a proposal changed before it is made', () => {
  it('fills the routine form, and making it there settles the proposal', () => {
    const proposal = routine({ kind: 'new', agent: 'claude', projectPaths: ['/work/shop'], text: LONG }, { enabled: false })
    if (proposal.kind !== 'routine') throw new Error('a routine')
    captured.nodes = []
    const html = renderToStaticMarkup(createElement(RoutineEditor, { routine: null, seed: proposal.fields, proposal: { conversationId: conversation.id, requestId: 'r' }, onClose: vi.fn() }))
    expect(html).toContain('最后一行')
    const submit = captured.nodes.find(({ props }) => props.className === 'button primary modal-submit')
    if (typeof submit?.props.onClick !== 'function') throw new Error('no submit')
    submit.props.onClick()
    expect(sent).toEqual([expect.objectContaining({ method: 'conversations.acceptProposal', params: { id: conversation.id, requestId: 'r', edited: {
      kind: 'routine', fields: expect.objectContaining({ title: '看检查', enabled: false, schedule: { kind: 'daily', time: '09:00' }, target: expect.objectContaining({ text: LONG, projectPaths: ['/work/shop'] }) })
    } } })])
  })
  it('fills the form of a new agent', () => {
    if (agent.kind !== 'agent') throw new Error('an agent')
    editAgentProfile(TEST_HOST, agent.fields, { conversationId: conversation.id, requestId: 'r' })
    const html = renderToStaticMarkup(createElement(AgentsView))
    for (const text of ['周报', '写周报时用', '先看提交，再写', '执行时要不要问我']) expect(html).toContain(text)
    expect(sent).toEqual([])
  })
})

describe('the form of a proposed agent', () => {
  const open = () => {
    if (agent.kind !== 'agent') throw new Error('an agent')
    testCore.setState({ conversations: { [conversation.id]: conversation } })
    editAgentProfile(TEST_HOST, agent.fields, { conversationId: conversation.id, requestId: 'r' })
    expect(useWindow.getState().selectedConversationId).toBeNull()
    captured.nodes = []
    renderToStaticMarkup(createElement(AgentsView))
    const form = captured.nodes.find(({ props }) => typeof props.onSaved === 'function' && typeof props.onCancel === 'function')
    if (typeof form?.props.onSaved !== 'function' || typeof form.props.onCancel !== 'function') throw new Error('no form')
    return { save: form.props.onSaved, cancel: form.props.onCancel }
  }
  it.each(['save', 'cancel'] as const)('goes back to the chat it was proposed in on %s', (how) => {
    open()[how](duty)
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: conversation.id })
  })
})

describe('a proposal in the conversation', () => {
  it('points at its card, then says in a line how it came out', () => {
    expect(line(agent)).toContain('提议创建「周报」')
    expect(line(agent, 'dismissed')).toContain('没有采纳「周报」')
    expect(line(agent, 'superseded')).toContain('已被新的提议取代')
    expect(line(agent, 'answered', { kind: 'failed', code: 'x', reason: '已有同名智能体' })).toContain('「周报」没建成：已有同名智能体')
    expect(line(agent, 'answered', { kind: 'said', text: '改短点' })).toContain('改短点')
  })
  it('opens what was made while it is there', () => {
    const made: ProposalOutcome = { kind: 'created', id: duty.id, name: '值班' }
    expect(line(agent, 'answered', made)).toMatch(/已创建「值班」.*打开/)
    expect(line(routine(), 'answered', { ...made, id: id(5) })).not.toContain('打开')
    testCore.setState({ routines: [Routine.parse({ ...routine().fields, id: id(5), enabled: true, nextRunAt: null, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 1, updatedAt: 1 })] })
    expect(line(routine(), 'answered', { ...made, id: id(5) })).toContain('打开')
  })
})
