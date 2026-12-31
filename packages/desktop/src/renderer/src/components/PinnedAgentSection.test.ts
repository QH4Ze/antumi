import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, ScheduledRun, Task } from '@antumi/protocol'
import { conversationItem, type ListItem } from '../conversation-list-items'
import { useWindow } from '../window-store'
import { usePreferences } from '../preferences'
import { PinnedAgentSection, type HostAgentEntry } from './PinnedAgentSection'
import { testCore, renderToStaticMarkup, TEST_HOST } from '../test-host'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from '../host-preferences'

vi.mock('zustand', async (original) => {
  const zustand = await original<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const id = '11111111-1111-4111-8111-111111111111'
const profile = AgentProfile.parse({ id, name: '代码审查', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: '检查改动', titleLocked: false, profile, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: 'session', chat: { turn: 'running' }, createdAt: 1, updatedAt: 1 })
const home = { ...conversation, id: '33333333-3333-4333-8333-333333333333', title: '代码审查', chat: { turn: 'idle' as const } }

const render = (props: { now?: number; items?: ListItem[]; homes?: Map<string, Conversation>; searching?: boolean; current?: string | null } = {}) => {
  const agents: HostAgentEntry[] = [{ profile, host: TEST_HOST, home: props.homes?.get(id) ?? null, items: props.items ?? [conversationItem(conversation)] }]
  return renderToStaticMarkup(createElement(PinnedAgentSection, {
    agents, searching: props.searching ?? false, current: props.current ?? null, now: props.now ?? 60_000 * 5,
    rows: (entry: HostAgentEntry) => entry.items.map((item) => createElement('li', { key: item.id, 'data-row': item.id }))
  }))
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  useHostPreferences.of(TEST_HOST).setState(DEFAULT_HOST_PREFERENCES, true)
  useHostPreferences.of(TEST_HOST).setState({ pinnedAgentIds: [id] })
  testCore.setState({ agentProfiles: { [id]: profile }, conversations: { [conversation.id]: conversation, [home.id]: home } })
})

it('heads the list with the agents, each with its face, how it stands, and what runs as it', () => {
  const html = render()
  expect(html).toContain('aria-label="智能体"')
  expect(html).toContain('aria-label="新建智能体"')
  expect(html).toContain('代码审查')
  expect(html).toContain('agent-avatar')
  expect(html).toContain('data-glyph="running"')
  expect(html).toContain('运行中 · 检查改动')
  expect(html).toContain('>4m<')
  expect(html).toContain(`data-row="${conversation.id}"`)
  expect(html).toContain('aria-label="「代码审查」的会话"')
  expect(html).not.toContain('data-avatar-motion')
  // Folded as a family is: the arrow after its age, the keyboard's toggle beside the row.
  expect(html).toContain('class="conversation-family-fold" data-expanded="true"')
  expect(html).toContain('class="conversation-family-toggle" aria-expanded="true"')
  expect(render({ items: [] })).not.toContain('conversation-family-fold')
  expect(render({ items: [] })).not.toContain('data-row')
})

it('marks the agent as the one in front while its home is, or a new conversation with it is drafted', () => {
  const homes = new Map([[id, home]])
  expect(render({ homes })).not.toContain('aria-current="true"')
  expect(render({ homes, current: home.id })).toContain('aria-current="true"')
  expect(render({ homes, current: conversation.id })).not.toContain('aria-current="true"')
  useWindow.setState({ section: 'conversations', conversationDraft: true, draftProfileId: id })
  expect(render()).toContain('aria-current="true"')
})

it('folds an agent\'s rows, or the whole section, and a search opens both', () => {
  useHostPreferences.of(TEST_HOST).setState({ foldedPinnedAgents: [id] })
  expect(render()).toContain('aria-expanded="false"')
  expect(render()).not.toContain('data-row')
  expect(render({ searching: true })).toContain('data-row')
  useHostPreferences.of(TEST_HOST).setState({ foldedPinnedAgents: [], foldedConversationGroups: ['pinnedAgents'] })
  expect(render()).not.toContain('代码审查')
  expect(render({ searching: true })).toContain('代码审查')
})

it('rings the agent by all it has going, waiting first, and marks what is unread', () => {
  const idle = { ...conversation, chat: { turn: 'idle' as const } }
  testCore.setState({ conversations: { [idle.id]: idle } })
  expect(render()).toContain('data-glyph="idle"')
  expect(render()).toContain('空闲')
  expect(render()).not.toContain('pinned-agent-unread')
  // A task given to it that waits for a reply, though its last chat is idle.
  testCore.setState({ tasks: { t1: Task.parse({ id: 't1', title: '修登录', details: '', status: 'running', repos: [], dependsOn: [], agent: 'claude', profileId: id, awaitingInput: true, createdAt: 0, updatedAt: 0 }) } })
  expect(render()).toContain('data-glyph="awaiting"')
  expect(render()).toContain('aria-label="等你回答 · 修登录"')
  expect(render()).toContain('等你回答 · 修登录')
  testCore.setState({ unseen: { [idle.id]: true } })
  expect(render()).toContain('pinned-agent-unread')
  expect(render()).toContain('aria-label="等你回答 · 修登录 · 有未读"')
})

it('says what is booked where nothing is going on, with no ring for it', () => {
  const idle = { ...conversation, chat: { turn: 'idle' as const } }
  testCore.setState({ conversations: { [idle.id]: idle }, schedules: [ScheduledRun.parse({
    id: '44444444-4444-4444-8444-444444444444', target: { kind: 'conversation', conversationId: idle.id, text: '看 CI', wake: true }, title: 't', agent: 'claude', notBefore: new Date(2025, 0, 1, 9, 5).getTime(), resetsAt: null,
    status: 'waiting', conversationId: idle.id, attempts: 0, error: null, createdAt: 1, settledAt: null
  })] })
  expect(render({ now: new Date(2025, 0, 1, 8, 5).getTime() })).toMatch(/data-state="scheduled"[^>]*>09:05 叫醒</)
  expect(render()).toContain('data-glyph="idle"')
  expect(render()).not.toContain('agent-status-ring')
})

it('shows nothing without a pinned agent', () => {
  expect(renderToStaticMarkup(createElement(PinnedAgentSection, { agents: [], searching: false, current: null, now: 0, rows: () => null }))).toBe('')
})
