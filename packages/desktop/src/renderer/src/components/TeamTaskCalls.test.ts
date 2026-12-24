import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { SquadCall, TaskCall } from '@antumi/protocol'
import { useCore } from '../core-store'
import { useTeamCalls } from '../team-calls'
import { useTaskCalls } from '../task-calls'
import { TeamCallCard, TeamCalls } from './TeamCalls'
import { TaskCallCard, TaskCalls } from './TaskCalls'

vi.mock('../team-calls', async (importOriginal) => ({
  ...await importOriginal<typeof import('../team-calls')>(),
  useTeamCalls: vi.fn(() => ({ calls: null, error: null }))
}))

vi.mock('../task-calls', async (importOriginal) => ({
  ...await importOriginal<typeof import('../task-calls')>(),
  useTaskCalls: vi.fn(() => ({ calls: null, error: null }))
}))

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

const parentId = '11111111-1111-4111-8111-111111111111'

const leaderId = '33333333-3333-4333-8333-333333333331'
const devId = '33333333-3333-4333-8333-333333333332'

const teamCall = (patch: Partial<SquadCall> = {}): SquadCall => SquadCall.parse({
  id: '22222222-2222-4222-8222-222222222222',
  parentId,
  taskId: 'task-team',
  ref: 'team-1',
  squad: {
    id: '33333333-3333-4333-8333-333333333333',
    name: '核心开发团队',
    description: '',
    instructions: '',
    leaderId,
    members: [
      { id: leaderId, name: '队长', agent: 'claude', capability: 'readOnly', role: '' },
      { id: devId, name: '开发', agent: 'codex', capability: 'develop', role: '' }
    ],
    archivedAt: null,
    createdAt: 0,
    updatedAt: 0
  },
  instruction: '实现并验证状态修复',
  sources: [],
  permissionMode: 'auto',
  allowBypass: false,
  runId: null,
  state: 'running',
  result: null,
  error: null,
  version: 0,
  deliveredVersion: 0,
  outcomes: [],
  createdAt: 10,
  updatedAt: 20,
  ...patch
})

const taskCall = (patch: Partial<TaskCall> = {}): TaskCall => TaskCall.parse({
  id: '44444444-4444-4444-8444-444444444444',
  parentId,
  taskId: 'task-board',
  ref: 'task-1',
  title: '补全单元测试',
  brief: '为边界场景增加回归断言',
  profileId: null,
  name: '开发智能体',
  agent: 'codex',
  plan: false,
  planning: false,
  permissionMode: 'auto',
  allowBypass: false,
  state: 'running',
  result: null,
  error: null,
  createdAt: 10,
  updatedAt: 20,
  ...patch
})

beforeEach(() => {
  useCore.setState(useCore.getInitialState(), true)
  vi.mocked(useTeamCalls).mockReturnValue({ calls: null, error: null })
  vi.mocked(useTaskCalls).mockReturnValue({ calls: null, error: null })
})

describe('TeamCallCard and TaskCallCard state styling and focus', () => {
  it('marks active team call cards with data-active and uses chat-delegation-heading', () => {
    for (const state of ['starting', 'running'] as const) {
      const html = renderToStaticMarkup(createElement(TeamCallCard, { call: teamCall({ state }) }))
      expect(html).toContain('data-active="true"')
      expect(html).toContain('class="chat-delegation-heading"')
    }
    for (const state of ['queued', 'awaiting', 'paused', 'review', 'failed', 'cancelled'] as const) {
      const html = renderToStaticMarkup(createElement(TeamCallCard, { call: teamCall({ state }) }))
      expect(html).not.toContain('data-active=')
    }
  })

  it('maps both review and done task calls to completed tone on cards and inspector statuses', () => {
    for (const state of ['review', 'done'] as const) {
      const cardHtml = renderToStaticMarkup(createElement(TaskCallCard, { call: taskCall({ state }) }))
      expect(cardHtml).toContain('data-state="completed"')
      const detailHtml = renderToStaticMarkup(createElement(TaskCallCard, { call: taskCall({ state }), detail: true }))
      expect(detailHtml).toContain('class="delegation-status" data-state="completed"')
    }
    const failedDetail = renderToStaticMarkup(createElement(TaskCallCard, { call: taskCall({ state: 'failed' }), detail: true }))
    expect(failedDetail).toContain('class="delegation-status" data-state="failed"')
  })

  it('places data-focused on the delegation-item wrapper in TeamCalls and TaskCalls', () => {
    const team = teamCall()
    const task = taskCall()
    vi.mocked(useTeamCalls).mockReturnValue({ calls: [team], error: null })
    vi.mocked(useTaskCalls).mockReturnValue({ calls: [task], error: null })

    useCore.setState({ agentCallFocus: team.id })
    const teamHtml = renderToStaticMarkup(createElement(TeamCalls, { conversationId: parentId }))
    expect(teamHtml).toContain('<li class="delegation-item" data-focused="true">')
    expect(teamHtml).not.toContain('class="delegation-record" data-focused=')

    useCore.setState({ agentCallFocus: task.id })
    const taskHtml = renderToStaticMarkup(createElement(TaskCalls, { conversationId: parentId }))
    expect(taskHtml).toContain('<li class="delegation-item" data-focused="true">')
    expect(taskHtml).not.toContain('class="delegation-record" data-focused=')
  })
})
