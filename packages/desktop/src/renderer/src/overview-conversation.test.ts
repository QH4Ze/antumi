import { beforeEach, describe, expect, it } from 'vitest'
import { AgentProfile, Conversation, Task, type Routine } from '@antumi/protocol'
import type { OverviewRow } from './overview'
import { openRowConversation, rowConversation } from './overview-conversation'
import { testCore } from './test-host'
import { useWindow } from './window-store'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const task = (patch: object = {}) => Task.parse({ id: 'task', title: '任务', details: '', status: 'pending', repos: [], dependsOn: [], agent: 'codex', createdAt: 1, updatedAt: 1, ...patch })
const chat = (n: number, patch: object = {}) => Conversation.parse({ id: id(n), title: '会话', titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: false, sessionId: 's', createdAt: 1, updatedAt: 1, chat: { turn: 'idle' }, ...patch })
const row = (patch: Partial<OverviewRow>): OverviewRow => ({ key: 'task:task', kind: 'task', title: '行', agent: null, projectPaths: [], reason: '', detail: '', at: 1, waits: 0, ...patch })
const opened = (of: OverviewRow) => {
  useWindow.setState({ overviewOpen: true })
  openRowConversation('local', of)
  const { overviewOpen, section, selectedConversationId, selectedId, view } = useWindow.getState()
  return { overviewOpen, section, selectedConversationId, selectedId, view }
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
})

describe('the conversation of a row coming up', () => {
  it('opens a task by itself where its conversation is not listed', () => {
    testCore.setState({ tasks: { task: task({ conversationId: id(1) }) } })
    expect(rowConversation(row({}), testCore.getState())).toBe(id(1))
    expect(opened(row({}))).toMatchObject({ overviewOpen: false, section: 'tasks', selectedId: 'task', view: 'chat' })
  })

  it.each([true, false])('goes to the analysis a task not started came from (analysis only: %s)', (sourceInvestigationOnly) => {
    testCore.setState({ tasks: { task: task({ sourceInvestigationConversationId: id(1), sourceInvestigationOnly }) }, conversations: { [id(1)]: chat(1) } })
    expect(rowConversation(row({}), testCore.getState())).toBe(id(1))
    expect(opened(row({}))).toMatchObject({ overviewOpen: false, section: 'conversations', selectedConversationId: id(1) })
  })

  it('has none for a task not started, nor for a conversation that is gone', () => {
    testCore.setState({ tasks: { task: task() } })
    expect(rowConversation(row({}), testCore.getState())).toBeNull()
    expect(rowConversation(row({ key: `schedule:${id(2)}`, kind: 'schedule', conversationId: id(9) }), testCore.getState())).toBeNull()
  })

  it('opens a delegated conversation itself, not the one that called it', () => {
    testCore.setState({ conversations: { [id(1)]: chat(1), [id(2)]: chat(2, { parentConversationId: id(1) }) } })
    expect(opened(row({ key: `schedule:${id(3)}`, kind: 'schedule', conversationId: id(2) }))).toMatchObject({ section: 'conversations', selectedConversationId: id(2) })
  })

  it('goes to the home conversation of the agent a routine runs in, else to its last run', () => {
    const profile = AgentProfile.parse({ id: id(5), name: '助手', agent: 'claude', capability: 'develop', createdAt: 1, updatedAt: 1, archivedAt: null, homeConversationId: id(1) })
    const routine: Routine = { id: id(3), title: '例程', enabled: true, schedule: { kind: 'daily', time: '18:00' }, target: { kind: 'profile', profileId: profile.id, into: 'home', projectPaths: [], text: 'x' }, nextRunAt: 2, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 1, updatedAt: 1 }
    const of = row({ key: `routine:${routine.id}`, kind: 'routine', routineId: routine.id, conversationId: id(2) })
    const home = chat(1, { profile })
    testCore.setState({ agentProfiles: { [profile.id]: profile }, routines: [routine], conversations: { [id(1)]: home, [id(2)]: chat(2) } })
    expect(rowConversation(of, testCore.getState())).toBe(id(1))
    testCore.setState({ conversations: { [id(2)]: chat(2) } })
    expect(rowConversation(of, testCore.getState())).toBe(id(2))
  })
})
