import { describe, expect, it } from 'vitest'
import { Conversation, type LineageNode } from '@antumi/protocol'
import { conversationItem, type ItemGroup, type ListItem } from './conversation-list-items'
import { applySidebarOrder, moveSidebarItem, moveSidebarRowToProject, orderSidebarGroups, PINNED_PROJECT_ORDER_SCOPE, PROJECT_ORDER_SCOPE, removeSidebarItem, sidebarChildScope, sidebarGroupOrderKey, sidebarGroupRowScope, sidebarKeyboardMove } from './sidebar-order'
import { DEFAULT_HOST_PREFERENCES } from './host-preferences'

const ids = (id: string) => id
const defaults = DEFAULT_HOST_PREFERENCES.conversationSidebarOrder
const group = (key: string, rank: number, families: LineageNode<ListItem>[] = [], project?: string, extra: Partial<ItemGroup> = {}): ItemGroup => ({
  key, rank, families, items: [], label: key, priority: 0, ...(project ? { project } : {}), ...extra,
})
const node = (n: number, children: LineageNode<ListItem>[] = [], patch: Partial<Conversation> = {}): LineageNode<ListItem> => ({
  item: conversationItem(Conversation.parse({
    id: `0000000${n}-0000-4000-8000-000000000000`, title: String(n), titleLocked: false,
    agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: false,
    sessionId: null, createdAt: n, updatedAt: n, ...patch,
  })),
  origin: null,
  children,
})
const active = (n: number, children: LineageNode<ListItem>[] = []) => node(n, children, { sessionId: 's', chat: { turn: 'running' } })
const waiting = (n: number) => node(n, [], { sessionId: 's', chat: { turn: 'awaiting' } })

describe('sidebar manual order', () => {
  it('puts new rows before saved rows and new projects after saved projects', () => {
    const saved = ['second', 'missing', 'first']
    const items = ['new', 'first', 'second', 'more']
    expect(applySidebarOrder(items, saved, ids, 'first')).toEqual(['new', 'more', 'second', 'first'])
    expect(applySidebarOrder(items, saved, ids, 'last')).toEqual(['second', 'first', 'new', 'more'])
  })

  it('keeps untouched new rows at the top after a move', () => {
    const saved = ['a', 'hidden', 'b', 'c']
    const visible = ['n', 'm', 'a', 'b', 'c']
    expect(moveSidebarItem(saved, visible, 'c', 'b', 'before', 'first')).toEqual(['n', 'm', 'a', 'hidden', 'c', 'b'])
    expect(moveSidebarItem(saved, visible, 'n', 'b', 'after', 'first')).toEqual(['m', 'a', 'hidden', 'b', 'n', 'c'])
    expect(moveSidebarItem(saved, visible, 'b', 'n', 'before', 'first')).toEqual(['b', 'n', 'm', 'a', 'hidden', 'c'])
  })

  it('keeps hidden entries and the placement of new projects when moving a project', () => {
    expect(moveSidebarItem(['a', 'hidden', 'b', 'c'], ['a', 'b', 'c', 'new'], 'c', 'b', 'before', 'last'))
      .toEqual(['a', 'hidden', 'c', 'b', 'new'])
  })

  it('ignores drops on the dragged row or outside the active order', () => {
    expect(moveSidebarItem(['a'], ['a'], 'a', 'a', 'after', 'first')).toBeUndefined()
    expect(moveSidebarItem(['a', 'elsewhere'], ['a'], 'a', 'elsewhere', 'before', 'first')).toBeUndefined()
  })

  it('steps one position across a gap in the rendered rows and reveals both positions', () => {
    const order = ['first', 'hidden1', 'hidden2', 'selected']
    expect(sidebarKeyboardMove(order, 'first', 1)).toEqual({ target: 'hidden1', edge: 'after', revealThrough: 1 })
    expect(sidebarKeyboardMove(order, 'selected', -1)).toEqual({ target: 'hidden2', edge: 'before', revealThrough: 3 })
    expect(sidebarKeyboardMove(order, 'first', -1)).toBeUndefined()
    expect(sidebarKeyboardMove(order, 'selected', 1)).toBeUndefined()
    expect(sidebarKeyboardMove(order, 'filtered out', 1)).toBeUndefined()
  })

  it('keeps pinned and projectless groups fixed, and orders families without mutating them', () => {
    const fresh = node(3)
    const saved = node(2)
    const root = node(1, [saved, fresh])
    const other = node(4)
    Object.freeze(root)
    const project = 'C:\\code\\app'
    const key = `project:${project}`
    const projectGroup = Object.freeze(group(key, 0, [root, other], project))
    const groups = [
      group('pinned', -1), projectGroup, group('project:/new', 0, [], '/new'),
      group('project:/first', 0, [], '/first'), group('projectless', 1),
    ]
    const { groups: sorted, scopes } = orderSidebarGroups(groups, {
      ...defaults, projects: ['project:/first', key],
      rows: { [key]: [root.item.id] }, children: { [root.item.id]: [saved.item.id] },
    })
    expect(sorted.map((item) => item.key)).toEqual(['pinned', 'project:/first', key, 'project:/new', 'projectless'])
    expect(scopes.get(key)).toEqual([other.item.id, root.item.id])
    expect(scopes.get(sidebarChildScope(root.item.id))).toEqual([fresh.item.id, saved.item.id])
    expect(projectGroup.families).toEqual([root, other])
    expect(root.children).toEqual([saved, fresh])
  })

  it('keeps pinned projects above unpinned projects in manual order with separate drag scopes', () => {
    const { groups: sorted, scopes } = orderSidebarGroups([
      group('pinned', -1),
      group('project:/a', 0, [], '/a'),
      group('project:/b', 0, [], '/b', { pinned: true }),
      group('project:/c', 0, [], '/c', { pinned: true }),
      group('projectless', 1),
    ], { ...defaults, projects: ['project:/a', 'project:/c', 'project:/b'] })
    expect(sorted.map((item) => item.key)).toEqual(['pinned', 'project:/c', 'project:/b', 'project:/a', 'projectless'])
    expect(scopes.get(PINNED_PROJECT_ORDER_SCOPE)).toEqual(['project:/c', 'project:/b'])
    expect(scopes.get(PROJECT_ORDER_SCOPE)).toEqual(['project:/a'])
  })

  it('takes a row dropped on another project out of the old order and puts it at the target end', () => {
    // The target has a saved order: the row joins its end, and the old order keeps the hidden entries.
    const order = {
      projects: ['project:/app', 'project:/web'],
      rows: { 'project:/app': ['a', 'hidden', 'b'], 'project:/web': ['w', 'archived'] },
      children: {},
    }
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/web', 'b').rows).toEqual({
      'project:/app': ['a', 'hidden'],
      'project:/web': ['w', 'archived', 'b'],
    })
    // The target has no saved order yet: its rows hold only the row just dropped, and other projects
    // keep the order they were saved under.
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/new', 'b').rows).toEqual({
      'project:/app': ['a', 'hidden'],
      'project:/web': ['w', 'archived'],
      'project:/new': ['b'],
    })
  })

  it('drops the old project order once its last row moves away, and leaves a same-project drop alone', () => {
    const order = {
      projects: ['project:/app'],
      rows: { 'project:/app': ['a', 'b'] },
      children: {},
    }
    const moved = moveSidebarRowToProject(order, 'project:/app', 'project:/web', 'a')
    expect(moved.rows['project:/app']).toEqual(['b'])
    expect(moved.rows['project:/web']).toEqual(['a'])

    const emptied = moveSidebarRowToProject(moved, 'project:/app', 'project:/web', 'b')
    expect(emptied.rows['project:/app']).toBeUndefined()

    // Dropping a row on the project it already stands under changes nothing.
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/app', 'a')).toBe(order)
  })

  it('puts a row the saved order never placed at the end of the project it is dropped on', () => {
    const order = { projects: ['project:/app'], rows: { 'project:/app': ['a', 'b'] }, children: {} }
    // Nothing was saved for the project it comes from, so only the target's order grows.
    expect(moveSidebarRowToProject(order, 'project:/new', 'project:/web', 'stranger')).toEqual({
      projects: ['project:/app'],
      rows: { 'project:/app': ['a', 'b'], 'project:/web': ['stranger'] },
      children: {},
    })
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/web', 'a')).toEqual({
      projects: ['project:/app'],
      rows: { 'project:/app': ['b'], 'project:/web': ['a'] },
      children: {},
    })
    // A projectless row had no saved project order; dropping it in adds it at the target's end.
    expect(moveSidebarRowToProject(order, null, 'project:/web', 'loose')).toEqual({
      projects: ['project:/app'],
      rows: { 'project:/app': ['a', 'b'], 'project:/web': ['loose'] },
      children: {},
    })
  })

  it('orders pinned rows and the ungrouped list from their own scopes', () => {
    const p6 = node(6)
    const p5 = node(5)
    const n1 = node(1)
    const n2 = node(2)
    const n3 = node(3)
    const pinnedGroup = group('pinned', -1, [p6, p5])
    const restGroup = group('all', 0, [n1, n2, n3], undefined, { label: null })
    const { groups, scopes } = orderSidebarGroups([restGroup, pinnedGroup], {
      projects: [], rows: { pinned: [p5.item.id, p6.item.id], all: [n2.item.id, n1.item.id] }, children: {},
    }, 'none')
    expect(groups.map((each) => each.key)).toEqual(['pinned', 'all'])
    expect(groups.map((each) => each.families.map((family) => family.item.id))).toEqual([
      [p5.item.id, p6.item.id],
      // Rows never placed come first, as in a project.
      [n3.item.id, n2.item.id, n1.item.id],
    ])
    expect(scopes.get('pinned')).toEqual([p5.item.id, p6.item.id])
    expect(scopes.get('all')).toEqual([n3.item.id, n2.item.id, n1.item.id])
  })

  it('orders every grouping through stable scope keys', () => {
    const c1 = node(1)
    const c2 = node(2)
    const codex = node(3)
    const chat = node(4)
    const pinned = node(5)
    const claudeGroup = group('group:Claude', 0, [c1, c2], undefined, { agent: 'claude' })
    const codexGroup = group('group:Codex', 1, [codex], undefined, { agent: 'codex' })
    const chatGroup = group('group:群聊', 2, [chat], undefined, { discussions: true })
    const pinnedGroup = group('pinned', -1, [pinned])
    const { groups, scopes } = orderSidebarGroups([pinnedGroup, claudeGroup, codexGroup, chatGroup], {
      projects: ['agent:codex', 'agent:claude', 'agent:group-chats'],
      rows: { 'agent:claude': [c2.item.id], 'agent:group-chats': [chat.item.id] }, children: {},
    }, 'agent')
    expect(groups.map((each) => each.key)).toEqual(['pinned', 'group:Codex', 'group:Claude', 'group:群聊'])
    expect(groups.map((each) => each.families.map((family) => family.item.id))).toEqual([
      [pinned.item.id], [codex.item.id], [c1.item.id, c2.item.id], [chat.item.id],
    ])
    expect(scopes.get('agent:claude')).toEqual([c1.item.id, c2.item.id])
    expect(scopes.get('agent:group-chats')).toEqual([chat.item.id])
    expect(scopes.get('projects')).toEqual(['agent:codex', 'agent:claude', 'agent:group-chats'])
  })

  it('puts a month that begins after the months were ordered by hand at the top', () => {
    const months = ['month:2027-01', 'month:2026-12', 'month:2026-11'].map((key, at) => group(key, 24325 - at))
    const { groups } = orderSidebarGroups(months, { projects: ['month:2026-11', 'month:2026-12'], rows: {}, children: {} }, 'month')
    expect(groups.map((each) => each.key)).toEqual(['month:2027-01', 'month:2026-11', 'month:2026-12'])
  })

  it('keeps stable keys when the labels of groups change with the language', () => {
    expect(sidebarGroupOrderKey({ key: 'group:运行中', rank: 0 }, 'status')).toBe('status:running')
    expect(sidebarGroupOrderKey({ key: 'group:已停止', rank: 1 }, 'status')).toBe('status:stopped')
    expect(sidebarGroupOrderKey({ key: 'group:Claude', rank: 0, agent: 'claude' }, 'agent')).toBe('agent:claude')
    expect(sidebarGroupRowScope({ key: 'group:群聊', rank: 2, discussions: true }, 'agent')).toBe('agent:group-chats')
    expect(sidebarGroupOrderKey({ key: 'month:2026-12', rank: 2026 * 12 + 12 }, 'month')).toBe('month:2026-12')
    expect(sidebarGroupRowScope({ key: 'group:无项目', rank: 1 }, 'project')).toBe('projectless')
    expect(sidebarGroupRowScope({ key: 'pinned', rank: -1 }, 'none')).toBe('pinned')
    expect(sidebarGroupRowScope({ key: 'all', rank: 0 }, 'none')).toBe('all')
    expect(sidebarGroupOrderKey({ key: 'host:ssh:dev@box', rank: 0 }, 'host')).toBe('host:ssh:dev@box')
  })

  it('inserts a moved row beside the row it was dropped on', () => {
    const order = { projects: [], rows: { 'project:/app': ['a', 'hidden', 'b'], 'project:/web': ['w1'] }, children: {} }
    // w2 is shown before the saved order (new rows come first), so placing b after w1 keeps w2 first.
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/web', 'b', { target: 'w1', edge: 'after', current: ['w2', 'w1'] }).rows).toEqual({
      'project:/app': ['a', 'hidden'],
      'project:/web': ['w2', 'w1', 'b'],
    })
    expect(moveSidebarRowToProject(order, 'project:/app', 'project:/web', 'b', { target: 'w2', edge: 'before', current: ['w2', 'w1'] }).rows['project:/web'])
      .toEqual(['b', 'w2', 'w1'])
    // A row without a project leaves its own scope once it moves into a project.
    const loose = { projects: [], rows: { projectless: ['loose', 'other'], 'project:/web': ['w1', 'w2'] }, children: {} }
    expect(moveSidebarRowToProject(loose, 'projectless', 'project:/web', 'loose', { target: 'w2', edge: 'before', current: ['w1', 'w2'] }).rows).toEqual({
      projectless: ['other'], 'project:/web': ['w1', 'loose', 'w2'],
    })
  })

  it('forgets confirmed deletions but preserves rows and scopes that are just hidden', () => {
    const key = 'project:C:\\code\\app'
    const order = {
      projects: [key],
      rows: { [key]: ['archived', 'deleted'] },
      children: { deleted: ['survivor'], other: ['deleted', 'pinned'], emptyAfterDelete: ['deleted'] },
    }
    expect(removeSidebarItem(order, 'absent')).toBe(order)
    expect(removeSidebarItem(order, 'deleted')).toEqual({
      projects: [key], rows: { [key]: ['archived'] }, children: { other: ['pinned'] },
    })
  })

  it('keeps hand order even when a row or project has higher activity priority', () => {
    const idle = node(1)
    const wait = waiting(2)
    const work = active(3)
    const project = group('project:/app', 0, [idle, wait, work], '/app', { priority: 2 })
    const other = group('project:/other', 0, [], '/other')
    const pinned = group('pinned', -1)
    const { groups, scopes } = orderSidebarGroups([project, other, pinned], {
      projects: ['project:/other', 'project:/app'],
      rows: { 'project:/app': [idle.item.id, wait.item.id, work.item.id] },
      children: {},
    })
    expect(groups.map((each) => each.key)).toEqual(['pinned', 'project:/other', 'project:/app'])
    expect(groups[2]?.families.map((family) => family.item.id)).toEqual([idle.item.id, wait.item.id, work.item.id])
    expect(scopes.get('project:/app')).toEqual([idle.item.id, wait.item.id, work.item.id])
  })
})
