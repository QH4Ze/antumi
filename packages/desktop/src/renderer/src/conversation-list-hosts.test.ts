import { describe, expect, it } from 'vitest'
import { Conversation } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { arrangePart, listRows, mergedProjectOrder, mergeGroups, type ListPreferences, type ListState } from './conversation-list-hosts'
import { mergeProjects } from './merged-projects'
import { moveSidebarItem, PINNED_PROJECT_ORDER_SCOPE, PROJECT_ORDER_SCOPE, sidebarKeyboardMove } from './sidebar-order'

const HOST_A: HostKey = 'local'
const HOST_B: HostKey = 'ssh:box'

const chat = (id: number, project: string, patch: Partial<Conversation> = {}) => Conversation.parse({
  id: `${String(id).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title: `会话 ${id}`,
  titleLocked: false,
  agent: 'claude',
  workspacePath: project,
  projectPaths: [project],
  managedWorkspace: false,
  sessionId: null,
  createdAt: id,
  updatedAt: id,
  ...patch
})

const stateOf = (conversations: Conversation[]): ListState => ({
  conversations: Object.fromEntries(conversations.map((conversation) => [conversation.id, conversation])),
  discussions: {},
  tasks: {},
  squadRuns: {},
  pullRequests: {},
  agentProfiles: {},
  rpc: null,
  complete: true
})

const prefs = (patch: Partial<ListPreferences> = {}): ListPreferences => ({
  pinnedAgentIds: [],
  pinnedProjects: [],
  conversationSidebarOrder: { projects: [], rows: {}, children: {} },
  projectNames: {},
  ...patch
})

describe('multi-host manual project order', () => {
  it('builds pinned and regular project scopes from merged pinned state', () => {
    const view = { by: 'project' as const, sort: 'manual' as const, kinds: 'all' as const, showArchived: false, query: '', several: true }
    const stateA = stateOf([chat(1, '/a/app'), chat(2, '/a/docs')])
    const stateB = stateOf([chat(3, '/b/app')])
    const partA = arrangePart({ state: stateA, preferences: prefs({ pinnedProjects: ['/a/docs'] }), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, view)
    const partB = arrangePart({ state: stateB, preferences: prefs({ pinnedProjects: ['/b/app'] }), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, view)

    const projects = mergeProjects([
      { host: HOST_A, value: { '/a/app': 'repo:app', '/a/docs': 'repo:docs' } },
      { host: HOST_B, value: { '/b/app': 'repo:app' } }
    ])
    const groups = mergeGroups([partA, partB], view, projects)
    const pinnedScope = mergedProjectOrder(groups, HOST_A, PINNED_PROJECT_ORDER_SCOPE)

    expect(pinnedScope).toEqual(['project:/a/docs', 'project:/a/app'])
    expect(mergedProjectOrder(groups, HOST_A, PROJECT_ORDER_SCOPE)).toEqual([])
    const move = sidebarKeyboardMove(pinnedScope, 'project:/a/app', -1)
    expect(move).toEqual({ target: 'project:/a/docs', edge: 'before', revealThrough: 1 })
    const saved = moveSidebarItem([], pinnedScope, 'project:/a/app', 'project:/a/docs', 'before', 'last')
    expect(saved).toEqual(['project:/a/app', 'project:/a/docs'])

    // After saving the moved order on the lead host, merging respects that order even though
    // /a/app is only pinned on the second host.
    const nextPartA = arrangePart({
      state: stateA,
      preferences: prefs({ pinnedProjects: ['/a/docs'], conversationSidebarOrder: { projects: saved ?? [], rows: {}, children: {} } }),
      rows: listRows(stateA, true),
      current: null,
      hits: null
    }, HOST_A, view)
    const nextGroups = mergeGroups([nextPartA, partB], view, projects)
    expect(mergedProjectOrder(nextGroups, HOST_A, PINNED_PROJECT_ORDER_SCOPE)).toEqual(['project:/a/app', 'project:/a/docs'])
  })

  it('leaves the order set by hand out of a search, as the list of one computer does', () => {
    const view = { by: 'project' as const, sort: 'manual' as const, kinds: 'all' as const, showArchived: false, query: '会话', several: true }
    const stateA = stateOf([chat(1, '/a/app'), chat(2, '/a/docs')])
    const stateB = stateOf([chat(3, '/b/other')])
    const part = (state: ListState, host: HostKey, projects: string[]) =>
      arrangePart({ state, preferences: prefs({ conversationSidebarOrder: { projects, rows: {}, children: {} } }), rows: listRows(state, true), current: null, hits: null }, host, view)
    const partA = part(stateA, HOST_A, ['project:/a/docs', 'project:/a/app'])
    const keys = (parts: ReturnType<typeof part>[]) => mergeGroups(parts, view).filter(({ host }) => host === HOST_A).map(({ key }) => key)
    expect(keys([partA, part(stateB, HOST_B, [])])).toEqual(keys([partA]))
  })
})

describe('multi-host pinned project order', () => {
  const view = { by: 'project' as const, sort: 'recent' as const, kinds: 'all' as const, showArchived: false, query: '', several: true }
  const part = (host: HostKey, projects: string[], pinned: string[], firstId = 1) => {
    const state = stateOf(projects.map((project, index) => chat(firstId + index, project)))
    return arrangePart({ state, preferences: prefs({ pinnedProjects: pinned }), rows: listRows(state, true), current: null, hits: null }, host, view)
  }

  it('keeps the original pinned project order when another empty host is added', () => {
    const stateA = stateOf([chat(1, '/code/alpha'), chat(2, '/code/zeta'), chat(3, '/code/beta')])
    const emptyB = stateOf([])
    const partA = arrangePart({ state: stateA, preferences: prefs({ pinnedProjects: ['/code/zeta', '/code/alpha'] }), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, view)
    const partB = arrangePart({ state: emptyB, preferences: prefs(), rows: listRows(emptyB, true), current: null, hits: null }, HOST_B, view)

    const single = mergeGroups([partA], view).map((group) => group.project)
    const multi = mergeGroups([partA, partB], view).map((group) => group.project)

    expect(single).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
    expect(multi).toEqual(['/code/zeta', '/code/alpha', '/code/beta'])
  })

  it('keeps each host\'s own pin order when several hosts have pinned projects', () => {
    const groups = mergeGroups([
      part(HOST_A, ['/code/alpha', '/code/zeta', '/code/beta'], ['/code/zeta', '/code/alpha']),
      part(HOST_B, ['/srv/able', '/srv/yard'], ['/srv/yard', '/srv/able'], 11)
    ], view).map((group) => group.project)

    expect(groups).toEqual(['/srv/yard', '/code/zeta', '/srv/able', '/code/alpha', '/code/beta'])
  })

  it('places a repository on several hosts by the pin of the host that pinned it', () => {
    const projects = mergeProjects([
      { host: HOST_A, value: { '/code/alpha': 'repo' } },
      { host: HOST_B, value: { '/srv/alpha': 'repo' } }
    ])
    const groups = mergeGroups([
      part(HOST_A, ['/code/alpha', '/code/beta'], []),
      part(HOST_B, ['/srv/alpha', '/srv/zeta'], ['/srv/zeta', '/srv/alpha'], 11)
    ], view, projects)

    expect(groups.map((group) => [group.project, group.pinned])).toEqual([['/srv/zeta', true], ['/code/alpha', true], ['/code/beta', undefined]])
  })
})

describe('activity priority across hosts', () => {
  const view = { by: 'project' as const, sort: 'title' as const, kinds: 'all' as const, showArchived: false, query: '', several: true, activityFirst: true }

  it('ranks a merged project by the activities of all its rows when the option is on', () => {
    const alpha = chat(1, '/a/alpha')
    const zetaA = chat(2, '/z/zeta')
    const zetaB = chat(3, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([alpha, zetaA])
    const stateB = stateOf([zetaB])
    const projects = mergeProjects([
      { host: HOST_A, value: { '/a/alpha': 'repo:alpha', '/z/zeta': 'repo:zeta' } },
      { host: HOST_B, value: { '/z/zeta': 'repo:zeta' } }
    ])
    const run = (options: typeof view) => mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, options),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, options)
    ], options, projects)
    const groups = run(view)
    expect(groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
    expect(groups[0]?.priority).toBe(2)
    expect(run({ ...view, activityFirst: false }).map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])
  })

  it('orders rows by activity inside merged groups without changing the group order', () => {
    const idle = chat(1, '/a/alpha')
    const active = chat(2, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([idle])
    const stateB = stateOf([active])
    const agentView = { ...view, by: 'agent' as const }
    const groups = mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, agentView),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, agentView)
    ], agentView)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.agent).toBe('claude')
    expect(groups[0]?.items.map((item) => item.id)).toEqual([active.id, idle.id])
    expect(groups[0]?.priority).toBe(2)
  })

  it('keeps the pinned group first when grouped by computer and another computer is active', () => {
    const pinned = chat(1, '/a/alpha', { pinnedAt: 1 })
    const active = chat(2, '/z/zeta', { sessionId: 's', chat: { turn: 'running' } })
    const stateA = stateOf([pinned])
    const stateB = stateOf([active])
    const hostView = { ...view, by: 'host' as const }
    const groups = mergeGroups([
      arrangePart({ state: stateA, preferences: prefs(), rows: listRows(stateA, true), current: null, hits: null }, HOST_A, hostView),
      arrangePart({ state: stateB, preferences: prefs(), rows: listRows(stateB, true), current: null, hits: null }, HOST_B, hostView)
    ], hostView)
    expect(groups[0]?.key).toBe('pinned')
    expect(groups[0]?.items.map((item) => item.id)).toEqual([pinned.id])
    expect(groups[1]?.host).toBe(HOST_B)
  })

  it('counts open to-dos only when the option is on and leaves manual order alone', () => {
    const viewOne = { ...view, several: false }
    const alpha = chat(1, '/a/alpha')
    const zeta = chat(2, '/z/zeta')
    const state = stateOf([alpha, zeta])
    const part = (options: typeof viewOne, openTodos?: Readonly<Record<string, true>>) =>
      arrangePart({ state, preferences: prefs(), rows: listRows(state, false), current: null, hits: null, ...(openTodos ? { openTodos } : {}) }, HOST_A, options)
    expect(part(viewOne).groups.map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])
    expect(part(viewOne, { [zeta.id]: true }).groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
    expect(part({ ...viewOne, activityFirst: false }, { [zeta.id]: true }).groups.map((group) => group.project)).toEqual(['/a/alpha', '/z/zeta'])

    const activeAlpha = chat(1, '/a/alpha', { sessionId: 's', chat: { turn: 'running' } })
    const idleZeta = chat(2, '/z/zeta')
    const manualState = stateOf([activeAlpha, idleZeta])
    const manual = { ...viewOne, sort: 'manual' as const, activityFirst: true }
    const order = { projects: ['project:/z/zeta', 'project:/a/alpha'], rows: {}, children: {} }
    const manualPart = arrangePart({ state: manualState, preferences: prefs({ conversationSidebarOrder: order }), rows: listRows(manualState, false), current: null, hits: null }, HOST_A, manual)
    expect(manualPart.groups.map((group) => group.project)).toEqual(['/z/zeta', '/a/alpha'])
  })
})
