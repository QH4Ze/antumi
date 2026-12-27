import './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation, Discussion, type AgentKind } from '@antumi/protocol'
import { ConversationList } from './components/ConversationList'
import { useConfirmDialog } from './confirm-dialog'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from './host-preferences'
import { setLocale } from './i18n'
import { usePreferences } from './preferences'
import { container, elements, handler, type FakeElement } from './test-dom'
import { TEST_HOST, testCore } from './test-host'
import { fakeCore } from './test-two-hosts'
import { useWindow } from './window-store'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((each) => [each.id, each]))
const FEATURES = ['conversation-archive', 'discussions', 'attention-summaries', 'conversation-move-project']
const chat = (n: number, title: string, patch: Partial<Conversation> = {}) => Conversation.parse({
  id: id(n), title, titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: false,
  sessionId: null, createdAt: n, updatedAt: n, ...patch,
})
const chatAs = (n: number, title: string, agent: AgentKind, patch: Partial<Conversation> = {}) => chat(n, title, { agent, ...patch })
const discussion = (n: number, title: string) => Discussion.parse({
  id: id(n), title, topic: title, projectPaths: [], members: [], chairId: id(99), maxRounds: 3, anonymous: false,
  state: 'done', step: null, round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: n, updatedAt: n,
})

let root: Root
let list: FakeElement
let transfer: { setData: (type: string, value: string) => void; effectAllowed: string; dropEffect: string }
let rpc: ReturnType<typeof fakeCore>

const draw = () => act(() => root.render(createElement(ConversationList)))
const titles = () => elements(list, (each) => (each.getAttribute('class') ?? '').split(' ').includes('task-row-title')).map((each) => each.textContent)
const row = (title: string) => {
  const found = elements(list, (each) => (each.getAttribute('class') ?? '').split(' ').includes('conversation-row') && each.textContent.includes(title))[0]
  if (!found) throw new Error(`no row ${title}`)
  return found
}
const item = (title: string) => {
  let node: FakeElement | null = row(title)
  while (node && node.nodeName !== 'LI') node = node.parentNode as FakeElement | null
  if (!node) throw new Error(`no item ${title}`)
  return node
}
const lift = (title: string) => act(() => handler(row(title), 'onDragStart')({ dataTransfer: transfer }))
const over = (title: string, clientY = 1) => {
  const at = item(title)
  let taken = false
  act(() => handler(at, 'onDragOver')({
    currentTarget: at, clientY, dataTransfer: transfer, preventDefault: () => { taken = true },
  }))
  return taken
}
const drop = async (title: string, clientY = 1) => {
  const at = item(title)
  await act(async () => {
    handler(at, 'onDrop')({ currentTarget: at, clientY, dataTransfer: transfer, preventDefault: () => {} })
  })
}
const key = (element: FakeElement, name: string, init: Record<string, unknown>) => act(() => handler(element, name)({
  ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, preventDefault: () => {}, ...init,
}))

beforeEach(() => {
  setLocale('en')
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const made = container()
  list = made.node
  root = createRoot(made.element)
  transfer = { setData: () => {}, effectAllowed: '', dropEffect: '' }
  rpc = fakeCore({}, FEATURES)
  usePreferences.setState({
    ...usePreferences.getInitialState(), conversationKinds: 'all', conversationGroup: 'none', conversationSort: 'manual',
    showArchivedConversations: false, archivedConversationsOpen: true,
  }, true)
  useHostPreferences.of(TEST_HOST).setState({
    ...DEFAULT_HOST_PREFERENCES, foldedConversationGroups: [], expandedConversationFamilies: [],
    conversationSidebarOrder: { projects: [], rows: {}, children: {} },
  }, true)
  useWindow.setState({ ...useWindow.getInitialState(), section: 'conversations' }, true)
  useConfirmDialog.setState({ asking: null })
  testCore.setState({
    ...testCore.getInitialState(), connection: 'connected', rpc: rpc.rpc, attentionSummaryMode: 'complete', attentionSummaryLoading: false,
    conversations: {}, discussions: {}, tasks: {}, squadRuns: {}, agentProfiles: {},
  }, true)
})

afterEach(() => {
  act(() => root.unmount())
  testCore.setState(testCore.getInitialState(), true)
})

describe('manual order in the conversation list', () => {
  it('reorders the ungrouped list and pinned rows, by drag and from the keyboard', async () => {
    act(() => testCore.setState({
      conversations: byId(
        chat(1, 'One', { updatedAt: 10 }), chat(2, 'Two', { updatedAt: 20 }), chat(3, 'Newest', { updatedAt: 30 }),
        chat(4, 'Pinned one', { updatedAt: 10, pinnedAt: 1 }), chat(5, 'Pinned two', { updatedAt: 20, pinnedAt: 2 }),
      ),
    }))
    act(() => useHostPreferences.of(TEST_HOST).setState({
      conversationSidebarOrder: {
        projects: [], rows: { pinned: [id(4), id(5)], all: [id(2), id(1)] }, children: {},
      },
    }))
    draw()
    expect(titles()).toEqual(['Pinned one', 'Pinned two', 'Newest', 'Two', 'One'])

    lift('Two')
    expect(over('One')).toBe(true)
    await drop('One')
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows)
      .toEqual({ pinned: [id(4), id(5)], all: [id(3), id(1), id(2)] })
    expect(titles()).toEqual(['Pinned one', 'Pinned two', 'Newest', 'One', 'Two'])

    await key(row('Pinned one'), 'onKeyDown', { key: 'ArrowDown', altKey: true })
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows.pinned).toEqual([id(5), id(4)])
    expect(titles()).toEqual(['Pinned two', 'Pinned one', 'Newest', 'One', 'Two'])
  })

  it('orders every agent group separately and reorders the groups themselves', async () => {
    act(() => testCore.setState({
      conversations: byId(
        chatAs(1, 'Claude one', 'claude', { updatedAt: 10 }), chatAs(2, 'Claude two', 'claude', { updatedAt: 20 }),
        chatAs(3, 'Codex one', 'codex', { updatedAt: 30 }),
      ),
      discussions: { [id(4)]: discussion(4, 'Group chat') },
    }))
    act(() => usePreferences.setState({ conversationGroup: 'agent' }))
    act(() => useHostPreferences.of(TEST_HOST).setState({
      conversationSidebarOrder: {
        projects: ['agent:codex', 'agent:claude', 'agent:group-chats'],
        rows: { 'agent:claude': [id(1)], 'agent:group-chats': [id(4)] }, children: {},
      },
    }))
    draw()
    expect(titles()).toEqual(['Codex one', 'Claude two', 'Claude one', 'Group chat'])

    lift('Claude two')
    expect(over('Codex one')).toBe(false)
    expect(item('Codex one').getAttribute('data-drop-refused')).toBe('true')
    await drop('Codex one')
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows)
      .toEqual({ 'agent:claude': [id(1)], 'agent:group-chats': [id(4)] })

    lift('Claude one')
    expect(over('Claude two', -1)).toBe(true)
    await drop('Claude two', -1)
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows['agent:claude']).toEqual([id(1), id(2)])
    expect(titles()).toEqual(['Codex one', 'Claude one', 'Claude two', 'Group chat'])

    const headings = elements(list, (each) => (each.getAttribute('class') ?? '').split(' ').includes('conversation-group-fold') && each.textContent.includes('Codex'))
    if (!headings[0]) throw new Error('no Codex heading')
    await key(headings[0], 'onKeyDown', { key: 'ArrowDown', altKey: true })
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.projects)
      .toEqual(['agent:claude', 'agent:codex', 'agent:group-chats'])
    expect(titles()).toEqual(['Claude one', 'Claude two', 'Codex one', 'Group chat'])
  })

  it('orders rows without a project by hand in the project view', async () => {
    act(() => testCore.setState({
      conversations: byId(chat(1, 'No project one', { updatedAt: 10 }), chat(2, 'No project two', { updatedAt: 20 })),
    }))
    act(() => usePreferences.setState({ conversationGroup: 'project' }))
    act(() => useHostPreferences.of(TEST_HOST).setState({
      conversationSidebarOrder: { projects: [], rows: { projectless: [id(1), id(2)] }, children: {} },
    }))
    draw()
    expect(titles()).toEqual(['No project one', 'No project two'])

    lift('No project two')
    expect(over('No project one', -1)).toBe(true)
    await drop('No project one', -1)
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows.projectless).toEqual([id(2), id(1)])
    expect(titles()).toEqual(['No project two', 'No project one'])
  })

  it('moves a conversation dropped on another project\'s row beside that row', async () => {
    act(() => testCore.setState({
      conversations: byId(
        chat(1, 'Alpha', { projectPaths: ['/code/app'], updatedAt: 10 }),
        chat(2, 'Beta', { projectPaths: ['/code/app'], updatedAt: 20 }),
        chat(3, 'Gamma', { projectPaths: ['/code/web'], updatedAt: 30 }),
      ),
    }))
    const moved = fakeCore({ 'conversations.moveToProject': () => chat(3, 'Gamma', { projectPaths: ['/code/app'] }) }, FEATURES)
    act(() => testCore.setState({ rpc: moved.rpc }))
    act(() => usePreferences.setState({ conversationGroup: 'project' }))
    act(() => useHostPreferences.of(TEST_HOST).setState({
      conversationSidebarOrder: {
        projects: [], rows: { 'project:/code/app': [id(1), id(2)], 'project:/code/web': [id(3)] }, children: {},
      },
    }))
    draw()

    lift('Gamma')
    expect(over('Alpha')).toBe(true)
    expect(item('Alpha').getAttribute('data-sidebar-drop')).toBe('after')
    await drop('Alpha')
    expect(useConfirmDialog.getState().asking).not.toBeNull()
    await act(async () => {
      useConfirmDialog.getState().asking?.answer(true)
      for (let turn = 0; turn < 10; turn++) await Promise.resolve()
    })
    expect(moved.params('conversations.moveToProject')).toEqual([{ id: id(3), projectPath: '/code/app' }])
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows).toEqual({
      'project:/code/app': [id(1), id(3), id(2)],
    })
  })

  it('moves a conversation without a project into a project beside the row it was dropped on', async () => {
    act(() => testCore.setState({
      conversations: byId(
        chat(1, 'Alpha', { projectPaths: ['/code/app'], updatedAt: 10 }),
        chat(2, 'Loose', { updatedAt: 20 }),
      ),
    }))
    const moved = fakeCore({ 'conversations.moveToProject': () => chat(2, 'Loose', { projectPaths: ['/code/app'] }) }, FEATURES)
    act(() => testCore.setState({ rpc: moved.rpc }))
    act(() => usePreferences.setState({ conversationGroup: 'project' }))
    act(() => useHostPreferences.of(TEST_HOST).setState({
      conversationSidebarOrder: {
        projects: [], rows: { 'project:/code/app': [id(1)], projectless: [id(2)] }, children: {},
      },
    }))
    draw()

    lift('Loose')
    expect(over('Alpha')).toBe(true)
    await drop('Alpha')
    await act(async () => {
      useConfirmDialog.getState().asking?.answer(true)
      for (let turn = 0; turn < 10; turn++) await Promise.resolve()
    })
    expect(moved.params('conversations.moveToProject')).toEqual([{ id: id(2), projectPath: '/code/app' }])
    expect(useHostPreferences.of(TEST_HOST).getState().conversationSidebarOrder.rows).toEqual({
      'project:/code/app': [id(1), id(2)],
    })
  })
})
