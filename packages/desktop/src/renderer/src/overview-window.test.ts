import './test-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OverviewWindowEvent } from '../../shared/overview-window'
import { OverviewWindowEvent as Wire } from '../../shared/overview-window'
import { AgentProfile } from '@antumi/protocol'
import { readQuotes } from './chat-quotes'
import { openAgentProfile } from './components/AgentProfiles'
import { keepUnseenHere, openOverviewChat, selectConversation, selectTask } from './core-store'
import { coreOf, removeHost } from './hosts'
import { leaveOverview } from './overview-leave'
import { startOverviewWindowHost } from './overview-window-host'
import { startOverviewWindowPage } from './overview-window-page'
import { byId, chat, connected, HERE, task, uuid } from './test-two-hosts'
import { setSettingsOpen, useWindow } from './window-store'

const bridge = vi.hoisted((): { sent: unknown[]; fed: unknown[]; unseen: (unseen: string[] | null) => void; event: (event: OverviewWindowEvent) => void; window: (open: boolean) => void } => ({ sent: [], fed: [], unseen: () => {}, event: () => {}, window: () => {} }))
vi.mock('./desktop-bridge', async (original) => ({
  ...await original<typeof import('./desktop-bridge')>(),
  canOpenOverviewWindow: () => true,
  sendOverviewEvent: (event: unknown) => { bridge.sent.push(event) },
  tellOverviewUnseen: (unseen: string[]) => { bridge.fed.push(unseen) },
  onOverviewUnseen: (listener: (unseen: string[] | null) => void) => { bridge.unseen = listener; return () => {} },
  onOverviewEvent: (listener: (event: OverviewWindowEvent) => void) => { bridge.event = listener; return () => {} },
  watchOverviewWindow: (listener: (open: boolean) => void) => { bridge.window = listener; return () => {} }
}))

let stop: () => void = () => {}
const turn = () => new Promise((done) => setTimeout(done, 0))
const sent = () => bridge.sent.splice(0)
const unseen = () => Object.keys(coreOf(HERE).getState().unseen)

beforeEach(() => {
  useWindow.setState(useWindow.getInitialState(), true)
  bridge.sent = []
  bridge.fed = []
  connected(HERE, { conversations: byId(chat(1, 'A'), chat(2, 'B')), tasks: byId(task(5, 'T', { conversationId: uuid(2) })), agentProfiles: byId(AgentProfile.parse({ id: uuid(7), name: 'Reviewer', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })) })
})
afterEach(() => {
  stop()
  keepUnseenHere(true)
  removeHost(HERE)
})

it('has the main window say where its overview went, with no chat left open over the page', () => {
  stop = startOverviewWindowHost()
  openOverviewChat(uuid(1))
  bridge.window(true)
  expect(useWindow.getState()).toMatchObject({ overviewAway: true, overviewChat: null })
  bridge.window(false)
  expect(useWindow.getState().overviewAway).toBe(false)
})

describe('the overview in its own window', () => {
  beforeEach(() => { stop = startOverviewWindowPage(); bridge.sent = [] })

  it.each([
    ['a conversation', () => selectConversation(uuid(1)), { to: 'chat', id: uuid(1) }],
    ['a task\'s chat', () => selectTask(uuid(5), 'chat'), { to: 'chat', id: uuid(2) }],
    ['a task', () => selectTask(uuid(5), 'detail'), { to: 'task', id: uuid(5) }],
    ['an agent\'s page', () => openAgentProfile(HERE, uuid(7), 'memory'), { to: 'agent', host: HERE, id: uuid(7), section: 'memory' }],
    ['the settings', () => setSettingsOpen(true, 'skills'), { to: 'settings', host: HERE, section: 'skills' }]
  ])('sends the main window to %s and stays on the overview', async (_name, go, exit) => {
    go()
    await turn()
    expect(sent()).toEqual([{ type: 'leave', exit }])
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, settingsOpen: false, selectedConversationId: null, selectedId: null })
  })

  it('takes a panel opened from the dialog along with its chat', async () => {
    openOverviewChat(uuid(1))
    useWindow.setState({ conversationInspectorOpen: true, conversationInspectorTab: 'delegation', agentCallFocus: 'call' })
    await turn()
    expect(sent()).toEqual([
      { type: 'viewing', id: uuid(1) }, { type: 'viewing', id: null },
      { type: 'leave', exit: { to: 'chat', id: uuid(1), beside: { kind: 'inspector', tab: 'delegation', call: 'call' } } }
    ])
    expect(useWindow.getState()).toMatchObject({ overviewChat: null, conversationInspectorOpen: false })
  })

  it('carries what the page itself leads to as data, a quote with it, and keeps none of it', () => {
    const exit = { to: 'todos' as const, taskId: null, conversationId: uuid(1), quote: { text: 'Add tests', note: 'Please' } }
    leaveOverview(exit)
    const event = { type: 'leave', exit }
    expect(sent()).toEqual([event])
    expect(Wire.parse(event)).toEqual(event)
    expect(readQuotes(uuid(1))).toEqual([])
  })

  it('shows what the main window has unread, and tells it what was looked at here', () => {
    bridge.unseen([uuid(1), uuid(2)])
    expect(unseen()).toEqual([uuid(1), uuid(2)])
    expect(sent()).toEqual([])
    openOverviewChat(uuid(1))
    expect(sent()).toEqual([{ type: 'viewing', id: uuid(1) }, { type: 'read', ids: [uuid(1)] }])
    bridge.unseen([uuid(2)])
    expect(unseen()).toEqual([uuid(2)])
    expect(sent()).toEqual([])
  })

  it('shows one unread as soon as its conversation is listed', () => {
    bridge.unseen([uuid(3)])
    expect(unseen()).toEqual([])
    coreOf(HERE).setState((s) => ({ conversations: { ...s.conversations, [uuid(3)]: chat(3, 'C') } }))
    expect(unseen()).toEqual([uuid(3)])
    expect(sent()).toEqual([])
  })

  it('counts by itself while there is no main window, and hands that on to the next', () => {
    bridge.unseen([uuid(1)])
    bridge.unseen(null)
    expect(unseen()).toEqual([uuid(1)])
    coreOf(HERE).setState({ unseen: { [uuid(1)]: true, [uuid(2)]: true } })
    expect(sent()).toEqual([])
    bridge.unseen([])
    expect(sent()).toEqual([{ type: 'unread', ids: [uuid(1), uuid(2)] }])
  })
})

describe('the main window beside it', () => {
  beforeEach(() => { stop = startOverviewWindowHost() })

  it('tells what is unread, once each time it changes', () => {
    expect(bridge.fed).toEqual([[]])
    coreOf(HERE).setState({ unseen: { [uuid(1)]: true } })
    coreOf(HERE).setState({ usage: null })
    expect(bridge.fed).toEqual([[], [uuid(1)]])
  })

  it('has looked at what was looked at there, and what is open there', () => {
    coreOf(HERE).setState({ unseen: { [uuid(1)]: true, [uuid(2)]: true } })
    bridge.event({ type: 'read', ids: [uuid(1)] })
    expect(unseen()).toEqual([uuid(2)])
    bridge.event({ type: 'viewing', id: uuid(1) })
    expect(useWindow.getState().overviewWindowChat).toBe(uuid(1))
  })

  it('goes where the overview led, with what it carried', () => {
    bridge.event({ type: 'leave', exit: { to: 'todos', taskId: null, conversationId: uuid(1), quote: { text: 'Add tests', note: 'Please' } } })
    expect(useWindow.getState()).toMatchObject({ overviewOpen: false, selectedConversationId: uuid(1), conversationInspectorOpen: true, conversationInspectorTab: 'todos' })
    expect(readQuotes(uuid(1))).toEqual([expect.objectContaining({ text: 'Add tests', note: 'Please' })])
  })

  it('waits for its hosts when it was made for this, then goes to the last place asked for', () => {
    coreOf(HERE).setState({ conversations: {}, attentionSummaryMode: null })
    bridge.event({ type: 'leave', exit: { to: 'chat', id: uuid(1) } })
    bridge.event({ type: 'leave', exit: { to: 'chat', id: uuid(2) } })
    bridge.event({ type: 'unread', ids: [uuid(1)] })
    expect(useWindow.getState().overviewOpen).toBe(true)
    coreOf(HERE).setState({ conversations: byId(chat(1, 'A'), chat(2, 'B')) })
    expect(useWindow.getState().overviewOpen).toBe(true)
    coreOf(HERE).setState({ attentionSummaryMode: 'complete' })
    // The chat is a task's, so it opens there.
    expect(useWindow.getState()).toMatchObject({ overviewOpen: false, selectedId: uuid(5), view: 'chat' })
    expect(unseen()).toEqual([uuid(1)])
  })
})
