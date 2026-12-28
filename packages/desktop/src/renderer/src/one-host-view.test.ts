import './test-dom'
import { createElement, type FunctionComponent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, createRpcClient, Task, type RpcConnection } from '@antumi/protocol'
import { App } from './App'
import { ConversationList } from './components/ConversationList'
import { setLocale } from './i18n'
import { useHostPreferences } from './host-preferences'
import { usePreferences } from './preferences'
import { renderToStaticMarkup, seedDiscussion, TEST_HOST, testCore } from './test-host'
import { useWindow } from './window-store'

// A window on one host looks as it did when it could be on no more than one: these were taken then.

vi.hoisted(() => { process.env.TZ = 'UTC' })

// Read the live store instead of Zustand's fixed SSR hydration snapshot.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const NOW = Date.UTC(2026, 11, 23, 4)
const at = (minutes: number) => NOW - minutes * 60_000
const chat = (n: number, title: string, patch: Partial<Conversation> = {}) => Conversation.parse({
  id: id(n), title, titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: ['/code/app'], managedWorkspace: false,
  sessionId: null, createdAt: at(n * 10), updatedAt: at(n), ...patch
})
const task = (n: number, patch: Partial<Task> = {}) => Task.parse({
  id: id(n), title: `Task ${n}`, details: '', status: 'pending', repos: [{ path: '/code/app', baseBranch: 'main', branch: null, worktreePath: null }], dependsOn: [], agent: 'claude', createdAt: at(n * 10), updatedAt: at(n), ...patch
})
const profile = AgentProfile.parse({
  id: id(80), name: 'Reviewer', description: '', instructions: '', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  setLocale('en')
  const rpc: RpcConnection = {
    ...createRpcClient(() => {}), close: () => {}, closed: new Promise(() => {}),
    features: ['conversation-archive', 'discussions', 'attention-summaries', 'agent-profiles', 'squads', 'task-start', 'routines', 'schedules', 'worktrees']
  }
  testCore.setState({
    ...testCore.getInitialState(), connection: 'connected', rpc, attentionSummaryMode: 'complete', attentionSummaryLoading: false,
    agentProfiles: { [profile.id]: profile }, sources: [],
    conversations: Object.fromEntries([
      chat(1, 'Root'), chat(2, 'Delegated', { parentConversationId: id(1) }), chat(3, 'Forked', { forkedFromId: id(1) }),
      chat(4, 'Waiting', { sessionId: 's', chat: { turn: 'awaiting' }, projectPaths: ['/code/other', '/code/app'] }),
      chat(5, 'Pinned', { pinnedAt: 1, agent: 'codex' }), chat(6, 'Archived', { archivedAt: at(1) }), chat(7, 'No project', { projectPaths: [] }),
      chat(8, 'As reviewer', { profile }),
      ...Array.from({ length: 9 }, (_, i) => chat(20 + i, `More ${i}`, { agent: 'codex' })),
      chat(40, 'Its chat', { taskId: id(50), sessionId: 's', chat: { turn: 'running' } })
    ].map((each) => [each.id, each])),
    tasks: Object.fromEntries([task(50, { status: 'running', conversationId: id(40) }), task(51), task(52, { status: 'review' }), task(53, { status: 'done' })].map((each) => [each.id, each])),
    unseen: { [id(3)]: true }
  })
  seedDiscussion(id(60))
  usePreferences.setState({ ...usePreferences.getInitialState(), conversationKinds: 'all', conversationGroup: 'project', conversationSort: 'recent' }, true)
  useHostPreferences.of(TEST_HOST).setState({ pinnedAgentIds: [], foldedConversationGroups: [], expandedConversationFamilies: [id(1)] })
  useWindow.setState({ ...useWindow.getInitialState(), section: 'conversations', selectedConversationId: id(3), overviewOpen: false }, true)
})
afterEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  vi.useRealTimers()
})

// One element a line, so a difference reads as one, with an icon's drawing left out.
const draw = (component: FunctionComponent) => renderToStaticMarkup(createElement(component)).replace(/(<svg[^>]*>).*?<\/svg>/gs, '$1').replaceAll('><', '>\n<')

describe('a window on one host', () => {
  it.each(['none', 'project'] as const)('lists conversations by %s as before', (conversationGroup) => {
    usePreferences.setState({ conversationGroup })
    expect(draw(ConversationList)).toMatchSnapshot()
  })

  it('lists them in the order set by hand, with archived ones and a pinned agent, as before', () => {
    usePreferences.setState({ conversationSort: 'manual', showArchivedConversations: true, archivedConversationsOpen: true })
    useHostPreferences.of(TEST_HOST).setState({
      pinnedAgentIds: [profile.id], foldedConversationGroups: ['project:project:/code/other'],
      conversationSidebarOrder: { projects: ['project:/code/other', 'project:/code/app'], rows: { 'project:/code/app': [id(25), id(1)] }, children: {} }
    })
    expect(draw(ConversationList)).toMatchSnapshot()
  })

  it.each([[0, '任务'], [2, '任务，2 个等你处理']] as const)('names the collapsed task entry on hover with %i waiting tasks', (waiting, label) => {
    setLocale('zh-CN')
    usePreferences.setState({ sidebarMenuCollapsed: true })
    const tasks = Array.from({ length: waiting }, (_, i) => task(60 + i, { status: 'running', awaitingInput: true }))
    testCore.setState({ tasks: Object.fromEntries(tasks.map((each) => [each.id, each])) })
    const entry = draw(App).match(/<nav class="sidebar-tasks".*?<\/nav>/s)?.[0]
    expect(entry?.match(/\btitle="[^"]*"/g)).toEqual([`title="${label}"`])
    expect(entry).toContain(`aria-label="${label}" title="${label}"`)
  })

  it('draws the sidebar as before', () => {
    useWindow.setState({ section: 'tasks', selectedConversationId: null, overviewOpen: true })
    expect(draw(App).match(/<aside id="sidebar".*?<\/aside>/s)?.[0]).toMatchSnapshot()
  })
})
