import { container } from './test-dom'
import { act, createElement, Profiler, type ProfilerOnRenderCallback } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatSettings, TodoList, type ChatItem } from '@antumi/protocol'
import { useChat } from './chat-state'
import { receiveTodos } from './conversation-todos'
import { AgentRequests } from './components/AgentRequests'
import { useChatMentionMenu } from './components/ChatMentionMenu'
import { ConversationChat } from './components/ConversationChat'
import { ConversationList } from './components/ConversationList'
import { HostScope } from './host-scope'
import { coreOf, removeHost } from './hosts'
import { setLanguage, setLocale } from './i18n'
import { usePreferences } from './preferences'
import { byId, chat, connected, fakeCore, HERE, task, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

const counts = vi.hoisted(() => ({ activitySteps: 0, agentIcons: 0, listHeaders: 0 }))

vi.mock('./components/ChatDock', () => ({ ChatDock: () => null }))
vi.mock('./components/ChatMessageList', () => ({ ChatMessageList: () => null }))

vi.mock('./components/ChatActivityStep', async (original) => {
  const mod = await original<typeof import('./components/ChatActivityStep')>()
  return {
    ...mod,
    ChatActivityStep: (props: Parameters<typeof mod.ChatActivityStep>[0]) => {
      counts.activitySteps++
      return mod.ChatActivityStep(props)
    }
  }
})

vi.mock('./components/icons', async (original) => {
  const mod = await original<typeof import('./components/icons')>()
  return {
    ...mod,
    AgentIcon: (props: Parameters<typeof mod.AgentIcon>[0]) => {
      counts.agentIcons++
      return mod.AgentIcon(props)
    }
  }
})

vi.mock('./components/SidebarSearch', async (original) => {
  const mod = await original<typeof import('./components/SidebarSearch')>()
  return {
    ...mod,
    SidebarSearchToggle: (props: Parameters<typeof mod.SidebarSearchToggle>[0]) => {
      counts.listHeaders++
      return mod.SidebarSearchToggle(props)
    }
  }
})

let root: Root

beforeEach(() => {
  setLocale('en')
  counts.activitySteps = 0
  counts.agentIcons = 0
  counts.listHeaders = 0
  useChat.setState({}, true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  root = createRoot(container().element)
})

afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  setLocale('en')
  vi.useRealTimers()
})

describe('render hotspots', () => {
  it('skips TurnHead and the penultimate ActivityBlock while a reply streams', () => {
    const conv = chat(1, 'Streaming chat', { sessionId: 's', chat: { turn: 'running' } })
    connected(HERE, { conversations: byId(conv) })
    const history: ChatItem[] = []
    for (let i = 0; i < 5; i++) {
      history.push(
        { kind: 'user', id: `u:${i}`, stageId: 'st1', revision: 0, at: 1000 + i * 2, text: `Question ${i}`, images: [] },
        { kind: 'assistant', id: `a:${i}`, stageId: 'st1', revision: 0, at: 1001 + i * 2, text: `Answer ${i}`, streaming: false }
      )
    }
    const lastUser: ChatItem = { kind: 'user', id: 'u:live', stageId: 'st1', revision: 0, at: 2000, text: 'Latest question', images: [] }
    const lastReply: ChatItem = { kind: 'assistant', id: 'a:live', stageId: 'st1', revision: 0, at: 2001, text: 'Start', streaming: true }
    useChat.setState({ [conv.id]: { items: [...history, lastUser, lastReply], before: null } }, true)

    act(() => root.render(createElement(HostScope, { host: HERE }, createElement(ConversationChat, { conversation: conv }))))
    counts.activitySteps = 0
    counts.agentIcons = 0

    for (let step = 1; step <= 10; step++) {
      const updated: ChatItem = { ...lastReply, revision: step, text: `${lastReply.text} delta-${step}` }
      act(() => useChat.setState({ [conv.id]: { items: [...history, lastUser, updated], before: null } }, true))
    }

    expect(counts.agentIcons).toBe(0)
    expect(counts.activitySteps).toBe(10)
  })

  it('does not re-render AgentRequests on unrelated conversation updates', () => {
    const target = chat(1, 'Target')
    connected(HERE, { conversations: byId(target) })
    let updates = 0
    const onRender: ProfilerOnRenderCallback = (_id, phase) => { if (phase === 'update') updates++ }

    act(() => root.render(
      createElement(HostScope, { host: HERE },
        createElement(Profiler, { id: 'agent-requests', onRender },
          createElement(AgentRequests, { waiting: [], label: 'Waiting' })
        )
      )
    ))

    for (let i = 2; i <= 21; i++) {
      act(() => coreOf(HERE).setState((s) => ({ conversations: { ...s.conversations, [uuid(i)]: chat(i, `Other ${i}`) } })))
    }
    expect(updates).toBe(0)
  })

  it('skips mention-menu store and timer updates while closed and activates on @', () => {
    vi.useFakeTimers()
    const conv = chat(1, 'Active chat')
    const alpha = chat(2, 'Alpha notes')
    const rpc = fakeCore({}, ['conversation-references', 'agent-profiles', 'squad-calls']).rpc
    connected(HERE, { rpc, conversations: byId(conv, alpha), chatSettings: ChatSettings.parse({ readHistory: true, promptSuggestions: false }) })

    let updates = 0
    const onRender: ProfilerOnRenderCallback = (_id, phase) => { if (phase === 'update') updates++ }
    let menuOpen = false
    function Harness({ text }: { text: string }) {
      const result = useChatMentionMenu({
        conversationId: conv.id,
        agent: 'claude',
        roots: ['/code/app'],
        cwd: '/code/app',
        value: { text, mentions: [] },
        setText: () => {},
        setValue: () => {}
      })
      menuOpen = result.menu !== null
      return null
    }

    const renderHarness = (text: string) => act(() => root.render(
      createElement(HostScope, { host: HERE },
        createElement(Profiler, { id: 'mention-menu', onRender }, createElement(Harness, { text }))
      )
    ))

    renderHarness('plain text')
    expect(menuOpen).toBe(false)
    updates = 0

    for (let i = 10; i < 30; i++) {
      act(() => coreOf(HERE).setState((s) => ({
        conversations: { ...s.conversations, [uuid(i)]: chat(i, `Bg ${i}`) },
        tasks: { ...s.tasks, [uuid(100 + i)]: task(100 + i, `Task ${i}`) }
      })))
    }
    act(() => { vi.advanceTimersByTime(5 * 60_000) })
    expect(updates).toBe(0)

    renderHarness('@Alpha')
    expect(menuOpen).toBe(true)
  })

  it('skips ConversationList renders on unrelated parent updates and refreshes on locale change', async () => {
    const items = Array.from({ length: 40 }, (_, i) => chat(i + 1, `Chat ${i + 1}`))
    connected(HERE, { conversations: byId(...items) })
    function Shell({ tick }: { tick: number }) {
      return createElement('div', { 'data-tick': tick }, createElement(ConversationList))
    }

    act(() => root.render(createElement(Shell, { tick: 0 })))
    expect(counts.listHeaders).toBe(1)
    counts.listHeaders = 0
    for (let i = 1; i <= 20; i++) act(() => root.render(createElement(Shell, { tick: i })))
    expect(counts.listHeaders).toBe(0)

    await act(() => setLanguage('zh-CN'))
    expect(counts.listHeaders).toBe(1)
  })

  it('redraws ConversationList for to-dos only while activity orders it, and only when one opens or closes', () => {
    connected(HERE, { conversations: byId(chat(1, 'Chat 1'), chat(2, 'Chat 2')) })
    const todos = (...done: boolean[]) => act(() => receiveTodos(uuid(1), TodoList.parse([{
      id: 'g', title: 'After', note: null, createdAt: 1, updatedAt: 1,
      items: done.map((each, i) => ({ id: `${i}`, text: `To-do ${i}`, owner: 'user', done: each, createdAt: 1, doneAt: each ? 2 : null }))
    }])))
    act(() => root.render(createElement(ConversationList)))
    counts.listHeaders = 0
    todos(false, false)
    expect(counts.listHeaders).toBe(0)

    act(() => usePreferences.setState({ conversationActivityFirst: true }))
    counts.listHeaders = 0
    todos(true, false)
    expect(counts.listHeaders).toBe(0)
    todos(true, true)
    expect(counts.listHeaders).toBe(1)
  })
})
