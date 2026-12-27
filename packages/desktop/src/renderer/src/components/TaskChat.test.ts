import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { createRpcClient, Squad, SquadRun, Task, type Conversation, type RpcConnection } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { TaskChat } from './TaskChat'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const squad = Squad.parse({ id: id(5), name: 'Delivery', leaderId: id(1), archivedAt: null, createdAt: 0, updatedAt: 0, members: [
  { id: id(1), name: 'Lead', agent: 'claude', capability: 'readOnly' }, { id: id(2), name: 'Build', agent: 'codex', capability: 'develop', role: 'implement and test' }
] })
const run = SquadRun.parse({ id: id(6), taskId: 'task', squad, leaderConversationId: id(7), state: 'running', permissionMode: 'ask', allowBypass: false, summary: null, createdAt: 0, updatedAt: 0, works: [
  { id: id(8), memberId: id(2), conversationId: id(9), instruction: 'Implement export', capability: 'develop', state: 'awaiting', result: null, error: null, delivered: false, createdAt: 0, updatedAt: 0 }
] })
const task = Task.parse({ id: 'task', title: 'Export the report', details: '', status: 'running', agent: 'claude', squadId: squad.id, repos: [], dependsOn: [], conversationId: id(7), createdAt: 0, updatedAt: 0 })
const member: Conversation = { id: id(9), title: 'You are a team member. Your duty:', titleLocked: false, agent: 'codex', workspacePath: '/wt', projectPaths: ['/wt'], managedWorkspace: false, sessionId: 'worker', createdAt: 0, updatedAt: 0, squadRunId: run.id }

const render = () => {
  const html = renderToStaticMarkup(createElement(TaskChat, { taskId: task.id }))
  return html.slice(html.indexOf('<header'), html.indexOf('</header>'))
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  const client = createRpcClient(() => {})
  const rpc: RpcConnection = { ...client, features: ['squads'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, tasks: { [task.id]: task }, squads: { [squad.id]: squad }, squadRuns: { [run.id]: run }, conversations: { [member.id]: member } })
})

describe('a team task header', () => {
  it('names the team among the task facts, without the leader agent or a label for it', () => {
    const header = render()
    expect(header).toContain('title="Export the report"')
    expect(header).toContain('Delivery')
    // Still the picker's accessible name; the word is just not drawn.
    expect(header).not.toContain('>执行者<')
    expect(header).not.toContain('Claude Code')
  })

  it('shows whose chat is open in place of the facts, not that chat’s title', () => {
    useWindow.setState({ taskMemberConversationId: member.id })
    const header = render()
    expect(header).toContain('返回队长')
    expect(header).toContain('<strong>Build</strong>')
    expect(header).toContain('implement and test')
    expect(header).toContain('等你回答')
    expect(header).not.toContain('You are a team member')
    expect(header).not.toContain('task-header-facts')
  })
})
