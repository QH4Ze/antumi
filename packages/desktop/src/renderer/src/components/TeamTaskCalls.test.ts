import { orbitPattern } from './OrbitTracks'
import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { SquadCall, SquadRun, TaskCall } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { renderToStaticMarkup, testCore } from '../test-host'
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
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  vi.mocked(useTeamCalls).mockReturnValue({ calls: null, error: null })
  vi.mocked(useTaskCalls).mockReturnValue({ calls: null, error: null })
})

describe('TeamCallCard and TaskCallCard state styling and focus', () => {
  it('weights the four tracks by call ID and keeps the pattern on pause', () => {
    const counts = { planet: 0, infinity: 0, stars: 0, helix: 0 }
    for (let i = 0; i < 100; i++) {
      const prefix = Math.floor((i + .5) / 100 * 2 ** 32).toString(16).padStart(8, '0')
      const id = prefix + parentId.slice(8)
      const pattern = orbitPattern(id)
      if (!counts[pattern]) {
        for (const state of ['running', 'paused'] as const) {
          const html = renderToStaticMarkup(createElement(TeamCallCard, { call: teamCall({ id, state }) }))
          expect(html).toContain(`data-pattern="${pattern}"`)
          expect(html).not.toContain('NaN')
        }
      }
      counts[pattern]++
    }
    expect(counts).toEqual({ planet: 35, infinity: 30, stars: 25, helix: 10 })
  })

  it('shows the dispatched badge and flags only members still waiting on the user', () => {
    const call = teamCall({ waiting: [{ memberId: devId, conversationId: parentId }] })
    call.squad.badge = { icon: 'Rocket', color: 'teal' }
    const card = renderToStaticMarkup(createElement(TeamCallCard, { call }))
    expect(card).toContain('var(--project-teal)')
    expect(card).toContain('team-orbit')
    expect(card.match(/data-waiting="true"/g)).toHaveLength(1)
    expect(card).toContain('team-call-waiting')
    const detail = renderToStaticMarkup(createElement(TeamCallCard, { call, detail: true }))
    expect(detail).toContain('var(--project-teal)')
    expect(detail).toContain('team-call-waiting')
    const ended = renderToStaticMarkup(createElement(TeamCallCard, { call: { ...call, state: 'review' } }))
    expect(ended).not.toContain('team-call-waiting')
    expect(ended).not.toContain('data-waiting')
  })

  it('routes signals by the matching run and stops when paused or closed', () => {
    const call = teamCall({ runId: parentId })
    const render = (state: SquadCall['state']) => renderToStaticMarkup(createElement(TeamCallCard, { call: { ...call, state } }))
    expect(render('running')).not.toContain('orbit-signal')
    const work = { id: devId, memberId: devId, conversationId: null, instruction: 'Test', capability: 'develop', state: 'completed', delivered: true, result: 'OK', error: null, createdAt: 1, updatedAt: 2 }
    const run = SquadRun.parse({ id: parentId, taskId: call.taskId, squad: call.squad, leaderConversationId: leaderId, state: 'running', permissionMode: 'ask', allowBypass: false, summary: null, createdAt: 0, updatedAt: 2, works: [work] })
    testCore.setState({ squadRuns: { [run.id]: run } })
    expect(render('running')).toContain('class="orbit-route" data-state="completed"')
    testCore.setState({ squadRuns: { [run.id]: { ...run, works: [...run.works, { ...run.works[0]!, id: leaderId, state: 'running' }] } } })
    expect(render('running')).toContain('class="orbit-route" data-state="running"')
    expect(render('paused')).not.toContain('data-moving')
    expect(render('review')).not.toContain('team-orbit')
  })

  it.each([5, 6, 7, 8])('shows every worker around the leader for %i people', (count) => {
    const call = teamCall()
    for (let i = 2; i < count; i++) call.squad.members.push({ ...call.squad.members[1]!, id: crypto.randomUUID(), name: 'Member ' + i })
    const html = renderToStaticMarkup(createElement(TeamCallCard, { call }))
    expect(html.match(/class="orbit-node"/g)).toHaveLength(count - 1)
    expect(html).toContain('data-radial')
    expect(html).not.toContain('orbit-more')
    expect(html).toContain('打开团队任务')
    expect(html).toContain('取消委派')
  })

  it('keeps a waiting member in the visible orbit even at the end of a large roster', () => {
    const call = teamCall()
    const extra = Array.from({ length: 10 }, (_, i) => ({ ...call.squad.members[1]!, id: crypto.randomUUID(), name: 'Member ' + i }))
    call.squad.members.push(...extra)
    call.waiting = [{ memberId: extra[9]!.id, conversationId: parentId }]
    const html = renderToStaticMarkup(createElement(TeamCallCard, { call }))
    expect(html.match(/class="orbit-node"/g)).toHaveLength(4)
    expect(html).toContain('class="orbit-name">Member 9</span>')
    expect(html.match(/class="orbit-star"/g)).toHaveLength(7)
    expect(html).toContain('>+7</button>')
    expect(html).toContain('aria-label="全部成员"')
    expect(html).toContain('取消委派')
  })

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

  it('tells work waiting for acceptance from work accepted, on cards and in the inspector', () => {
    const tones = (render: (detail: boolean) => string) => [false, true].map((detail) => /class="(?:chat-delegation|delegation-status)"[^>]*? data-state="(\w+)"/.exec(render(detail))?.[1])
    const task = (patch: Partial<TaskCall>) => tones((detail) => renderToStaticMarkup(createElement(TaskCallCard, { call: taskCall(patch), detail })))
    const team = (patch: Partial<SquadCall>) => tones((detail) => renderToStaticMarkup(createElement(TeamCallCard, { call: teamCall(patch), detail })))
    expect(task({ state: 'review' })).toEqual(['review', 'review'])
    expect(task({ state: 'done' })).toEqual(['completed', 'completed'])
    expect(team({ state: 'review' })).toEqual(['review', 'review'])
    expect(team({ state: 'review', completed: true })).toEqual(['completed', 'completed'])
    const failedDetail = renderToStaticMarkup(createElement(TaskCallCard, { call: taskCall({ state: 'failed' }), detail: true }))
    expect(failedDetail).toContain('class="delegation-status" data-state="failed"')
  })

  it('places data-focused on the delegation-item wrapper in TeamCalls and TaskCalls', () => {
    const team = teamCall()
    const task = taskCall()
    vi.mocked(useTeamCalls).mockReturnValue({ calls: [team], error: null })
    vi.mocked(useTaskCalls).mockReturnValue({ calls: [task], error: null })

    useWindow.setState({ agentCallFocus: team.id })
    const teamHtml = renderToStaticMarkup(createElement(TeamCalls, { conversationId: parentId }))
    expect(teamHtml).toContain('<li class="delegation-item" data-focused="true">')
    expect(teamHtml).not.toContain('class="delegation-record" data-focused=')

    useWindow.setState({ agentCallFocus: task.id })
    const taskHtml = renderToStaticMarkup(createElement(TaskCalls, { conversationId: parentId }))
    expect(taskHtml).toContain('<li class="delegation-item" data-focused="true">')
    expect(taskHtml).not.toContain('class="delegation-record" data-focused=')
  })
})
