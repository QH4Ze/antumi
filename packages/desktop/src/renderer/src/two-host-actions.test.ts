import { container, elements, handler, testDocument, type FakeElement } from './test-dom'
import { act, createElement, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatImage, type ChatItem } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { archiveConversations, deleteConversations } from './components/ConversationActions'
import { ConversationView } from './components/ConversationView'
import { DiscussionView } from './components/DiscussionView'
import { OverviewView } from './components/OverviewView'
import { RequestPopup, followRequestPopup } from './components/RequestPopup'
import { SearchPalette } from './components/SearchPalette'
import { TaskBoard } from './components/TaskBoard'
import { useChat } from './chat-state'
import { composerDraft, EMPTY_DRAFT, newConversationSlot, saveComposerDraft } from './composer-drafts'
import { useConfirmDialog } from './confirm-dialog'
import { usePerform } from './core-store'
import { HostScope, ScopeGuard, useHostKey } from './host-scope'
import { coreOf, registerHost, removeHost } from './hosts'
import { setLocale } from './i18n'
import { startBadge } from './notifications'
import { settleNewWorkHost } from './new-work-host'
import { runShortcutChord } from './panel-shortcuts'
import { setPreference, usePreferences } from './preferences'
import { useProjectKeys } from './project-keys'
import { BOX, byId, chat, connected, discussion, fakeCore, HERE, outOfReach, task, uuid } from './test-two-hosts'
import { closeNewTask, useWindow } from './window-store'

const bridge = vi.hoisted((): { wanted: (wanted: boolean) => void; badge: number[]; items: ChatItem[] } => ({ wanted: () => {}, badge: [], items: [] }))
vi.mock('./desktop-bridge', async (original) => ({
  ...await original<typeof import('./desktop-bridge')>(),
  setBadge: (count: number) => { bridge.badge.push(count) },
  onRequestPopupWanted: (listener: (wanted: boolean) => void) => { bridge.wanted = listener; return () => {} }
}))
// CodeMirror needs more of a page than there is here.
vi.mock('./components/ChatMentionField', async (original) => ({ ...await original<typeof import('./components/ChatMentionField')>(), MentionField: () => null }))
vi.mock('./chat-watch', async (original) => ({ ...await original<typeof import('./chat-watch')>(), useWatchedChatOf: () => bridge.items }))

const withClass = (under: FakeElement, name: string) => elements(under, (each) => (each.getAttribute('class') ?? '').split(' ').includes(name))
const texts = (under: FakeElement, name: string) => withClass(under, name).map((each) => each.textContent)

const drawn: (() => void)[] = []
function draw(node: ReturnType<typeof createElement>): FakeElement {
  const made = container()
  const root = createRoot(made.element)
  act(() => root.render(node))
  drawn.push(() => act(() => root.unmount()))
  return made.node
}
const settled = () => act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() })

const FEATURES = ['conversation-archive', 'attention-summaries', 'discussions']
const waiting = (n: number, title: string) => chat(n, title, {
  sessionId: `s-${n}`, chat: { turn: 'awaiting', request: { requestId: `req-${n}`, kind: 'approval', tool: 'Bash', title: 'pnpm test', decisions: ['allow', 'deny'], open: 1 } }
})

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  bridge.badge = []
  bridge.items = []
})
afterEach(() => {
  drawn.splice(0).forEach((end) => end())
  removeHost(HERE)
  removeHost(BOX)
  saveComposerDraft(null, EMPTY_DRAFT)
  vi.restoreAllMocks()
})

describe('several conversations at once, on two computers', () => {
  it('asks once, and one that refuses leaves the other done and is named', async () => {
    const here = fakeCore({ 'conversations.delete': () => new Error('disk is full') }, FEATURES)
    const box = fakeCore({ 'conversations.delete': () => ({ ok: true }) }, FEATURES)
    connected(HERE, { rpc: here.rpc, conversations: byId(chat(1, 'A'), chat(2, 'B')) })
    connected(BOX, { rpc: box.rpc, conversations: byId(chat(3, 'C'), chat(4, 'D')) })
    const asked = vi.fn()
    const off = useConfirmDialog.subscribe(({ asking }) => { if (asking) asked(asking.message) })

    const deleting = deleteConversations([uuid(1), uuid(3), uuid(2), uuid(4)])
    await settled()
    useConfirmDialog.getState().asking?.answer(true)
    await expect(deleting).resolves.toBe(2)
    off()

    expect(asked).toHaveBeenCalledOnce()
    expect(here.params('conversations.delete')).toEqual([{ id: uuid(1) }])
    expect(box.params('conversations.delete')).toEqual([{ id: uuid(3) }, { id: uuid(4) }])
    expect(useWindow.getState().error).toBe('disk is full · This computer')
  })

  it('says of each computer why it could not', async () => {
    connected(HERE, { rpc: fakeCore({ 'conversations.setArchived': () => new Error('still running') }, FEATURES).rpc, conversations: byId(chat(1, 'A')) })
    connected(BOX, { conversations: byId(chat(3, 'C')) })
    outOfReach(BOX)
    const archiving = archiveConversations([uuid(1), uuid(3)])
    useConfirmDialog.getState().asking?.answer(true)
    await expect(archiving).resolves.toBe(0)
    const lines = useWindow.getState().error?.split('\n') ?? []
    expect(lines.toSorted()).toEqual([expect.stringMatching(/ · box$/), 'still running · This computer'].toSorted((a) => (typeof a === 'string' ? 1 : -1)))
  })
})

it('counts on the dock what waits on every computer, less one that leaves', () => {
  connected(HERE)
  connected(BOX)
  const stop = startBadge()
  coreOf(HERE).setState({ conversations: byId(waiting(1, 'A')) })
  coreOf(BOX).setState({ conversations: byId(waiting(2, 'B'), waiting(3, 'C')) })
  expect(bridge.badge).toEqual([1, 3])
  removeHost(BOX)
  expect(bridge.badge).toEqual([1, 3, 1])
  stop()
})

it('answers from the card on the computer that asks', async () => {
  const here = fakeCore({}, FEATURES)
  const box = fakeCore({}, FEATURES)
  connected(HERE, { rpc: here.rpc, conversations: byId(chat(1, 'A')) })
  connected(BOX, { rpc: box.rpc, conversations: byId(waiting(3, 'On the box')) })
  bridge.items = [{ id: 'i', stageId: 's', revision: 1, at: 1, kind: 'approval', requestId: 'req-3', tool: 'Bash', title: 'pnpm test', detail: null, toolItemId: null, decisions: ['allow', 'deny'], resolution: null }]
  followRequestPopup()
  bridge.wanted(true)
  const card = draw(createElement(RequestPopup))
  expect(card.textContent).toContain('On the box')
  const allow = elements(card, (each) => each.nodeName === 'BUTTON').find((each) => (each.getAttribute('class') ?? '').includes('primary'))
  if (!allow) throw new Error('no answer to give')
  act(() => handler(allow, 'onClick')({}))
  await settled()
  expect(box.params('conversations.respond')).toEqual([expect.objectContaining({ id: uuid(3), requestId: 'req-3', decision: 'allow' })])
  expect(here.methods()).not.toContain('conversations.respond')
})

it('calls the core of its own side from each of two panes', async () => {
  const here = fakeCore()
  const box = fakeCore()
  connected(HERE, { rpc: here.rpc })
  connected(BOX, { rpc: box.rpc })
  function Pane() {
    const host = useHostKey()
    const perform = usePerform()
    return createElement('button', { type: 'button', onClick: () => void perform((rpc) => rpc.call('conversations.stop', { id: host === HERE ? uuid(1) : uuid(2) })) })
  }
  const pane = (host: HostKey) => createElement(HostScope, { host, key: host }, createElement(Pane))
  const window = draw(createElement('div', null, pane(HERE), pane(BOX)))
  for (const button of elements(window, (each) => each.nodeName === 'BUTTON')) handler(button, 'onClick')({})
  await settled()
  expect(here.asked).toEqual([{ method: 'conversations.stop', params: { id: uuid(1) } }])
  expect(box.asked).toEqual([{ method: 'conversations.stop', params: { id: uuid(2) } }])
})

describe('tasks and search over two computers', () => {
  beforeEach(() => {
    connected(HERE, { tasks: byId(task(1, 'Fix here')) })
    connected(BOX, { tasks: byId(task(2, 'Fix on the box')) })
  })

  it('puts the tasks of both on one board, only the other computer named', () => {
    const board = draw(createElement(TaskBoard))
    expect(texts(board, 'host-mark')).toEqual(['box'])
    expect(board.textContent).toContain('Fix here')
    expect(texts(board, 'task-card-title').toSorted()).toEqual(['Fix here', 'Fix on the box · box'])
    expect(board.textContent).toContain('Fix on the box')
    act(() => removeHost(BOX))
    expect(board.textContent).not.toContain('Fix on the box')
    expect(texts(board, 'host-mark')).toEqual([])
  })

  it('keeps the tasks of one out of reach on the board, marked, and takes them back', () => {
    const board = draw(createElement(TaskBoard))
    act(() => outOfReach(BOX))
    expect(board.textContent).toContain('Fix on the box')
    expect(texts(board, 'host-mark-state')).toEqual(['Connection lost'])
    act(() => coreOf(BOX).setState({ rpc: fakeCore({}, FEATURES).rpc, connection: 'connected' }))
    expect(texts(board, 'host-mark-state')).toEqual([])
  })

  it('has one lane for a repository both have, and one for each other project', () => {
    act(() => {
      setPreference('taskBoardView', 'swimlanes')
      coreOf(BOX).setState({ tasks: byId(task(2, 'Fix on the box', { repos: [{ path: '/srv/app', worktreePath: null, branch: null, startRef: null, start: null }] }), task(3, 'No project there', { repos: [] })) })
      coreOf(HERE).setState((s) => ({ tasks: { ...s.tasks, ...byId(task(4, 'No project here', { repos: [] })) } }))
    })
    const board = draw(createElement(TaskBoard))
    const lanes = () => elements(board, (each) => each.nodeName === 'TH' && each.getAttribute('scope') === 'row').map((each) => each.textContent)
    expect(lanes()).toEqual(['No project', 'APappbox', 'APapp'])
    act(() => {
      useProjectKeys.of(HERE).setState({ '/code/app': 'github.com/acme/app' })
      useProjectKeys.of(BOX).setState({ '/srv/app': 'github.com/acme/app' })
    })
    expect(lanes()).toEqual(['No project', 'APapp'])
  })

  it('starts a task in the project the board is filtered by, where the computer it starts on has it', () => {
    act(() => {
      coreOf(HERE).setState({ tasks: byId(task(1, 'Fix here'), task(5, 'Latest', { repos: [{ path: '/code/other', worktreePath: null, branch: null, startRef: null, start: null }] })) })
      coreOf(BOX).setState({ tasks: byId(task(2, 'Fix on the box', { repos: [{ path: '/srv/app', worktreePath: null, branch: null, startRef: null, start: null }] }), task(3, 'Only there', { repos: [{ path: '/srv/tool', worktreePath: null, branch: null, startRef: null, start: null }] })) })
      useProjectKeys.of(HERE).setState({ '/code/app': 'github.com/acme/app' })
      useProjectKeys.of(BOX).setState({ '/srv/app': 'github.com/acme/app' })
    })
    vi.stubGlobal('location', { hash: '' })
    let board = draw(createElement(TaskBoard))
    const button = (under: FakeElement, says: (each: FakeElement) => boolean) => {
      const [found] = elements(under, (each) => each.nodeName === 'BUTTON' && says(each))
      if (!found) throw new Error('no such button')
      return found
    }
    const press = (found: FakeElement) => act(() => handler(found, 'onClick')({}))
    const filterBy = (project: string) => {
      press(button(board, (each) => (each.getAttribute('aria-label') ?? '').startsWith('Filter by project')))
      press(button(testDocument.body, (each) => each.getAttribute('role') === 'menuitemradio' && texts(each, 'chat-picker-item-label')[0] === project))
    }
    const written = () => {
      press(button(board, (each) => each.getAttribute('class') === 'task-quick-add-row'))
      const [field] = elements(board, (each) => each.nodeName === 'TEXTAREA')
      if (!field) throw new Error('no title field')
      act(() => handler(field, 'onKeyDown')({ preventDefault() {}, nativeEvent: { key: 'Enter', code: 'Enter', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false } }))
      const { newTaskHost, newTaskDraft } = useWindow.getState()
      return { host: newTaskHost, repos: newTaskDraft?.repos }
    }
    const opened = () => {
      press(button(board, (each) => (each.getAttribute('class') ?? '').includes('task-board-new')))
      const { newTaskHost, newTaskDraft } = useWindow.getState()
      closeNewTask()
      // The key the button names does the same.
      expect(runShortcutChord(HERE, { key: 'n', code: 'KeyN', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true)
      expect(useWindow.getState()).toMatchObject({ newTaskOpen: true, newTaskHost, newTaskDraft })
      return { host: newTaskHost, draft: newTaskDraft }
    }
    expect(written()).toEqual({ host: HERE, repos: ['/code/other'] })
    expect(opened()).toEqual({ host: HERE, draft: null })
    filterBy('app')
    expect(written()).toEqual({ host: HERE, repos: ['/code/app'] })
    // The agent stays the one the dialog picks by itself, not none.
    expect(opened()).toEqual({ host: HERE, draft: { title: '', repos: ['/code/app'], agent: 'claude' } })
    act(() => settleNewWorkHost(BOX))
    expect(written()).toEqual({ host: BOX, repos: ['/srv/app'] })
    expect(opened()).toMatchObject({ host: BOX, draft: { repos: ['/srv/app'] } })
    act(() => settleNewWorkHost(HERE))
    // Not on this computer: it keeps what it had.
    filterBy('tool')
    expect(written()).toEqual({ host: HERE, repos: ['/code/app'] })
    expect(opened()).toEqual({ host: HERE, draft: null })
    filterBy('app')
    drawn.splice(0).forEach((end) => end())
    // Away from the board its filter counts for nothing.
    expect(runShortcutChord(HERE, { key: 'n', code: 'KeyN', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false })).toBe(true)
    expect(useWindow.getState()).toMatchObject({ newTaskHost: HERE, newTaskDraft: null })
    board = draw(createElement(TaskBoard))
    filterBy('All projects')
    act(() => settleNewWorkHost(null))
  })

  it('finds what either has', () => {
    const palette = draw(createElement(HostScope, { host: HERE }, createElement(SearchPalette, { initial: 'all' })))
    expect(palette.textContent).toContain('Fix here')
    expect(palette.textContent).toContain('Fix on the box')
    expect(texts(palette, 'host-mark')).toEqual(['box'])
  })
})

it('shows a conversation out of reach to be read only, and takes it up again', () => {
  connected(HERE)
  connected(BOX, { conversations: byId(chat(3, 'On the box')) })
  const page = draw(createElement(HostScope, { host: BOX }, createElement(ConversationView, { id: uuid(3) })))
  const usable = () => ({ notice: texts(page, 'out-of-reach-notice').length, inert: withClass(page, 'chat-dock').map((each) => each.getAttribute('inert') !== null) })
  expect(usable()).toEqual({ notice: 0, inert: [false] })
  act(() => outOfReach(BOX))
  expect(page.textContent).toContain("box can't be reached")
  expect(usable()).toEqual({ notice: 1, inert: [true] })
  act(() => coreOf(BOX).setState({ rpc: fakeCore({}, FEATURES).rpc, connection: 'connected' }))
  expect(usable()).toEqual({ notice: 0, inert: [false] })
})

it('says of a chat not loaded before its computer went that it shows once that is back, not that this is it', () => {
  connected(HERE)
  connected(BOX, { conversations: byId(chat(3, 'Read'), chat(4, 'Never opened')), discussions: byId(discussion(5, 'Group')) })
  useChat.setState({ [uuid(3)]: { items: [], before: null } })
  const notice = (view: ReactElement) => {
    const page = draw(createElement(HostScope, { host: BOX }, view))
    expect(texts(page, 'out-of-reach-notice')).toEqual([])
    act(() => outOfReach(BOX))
    const [text] = texts(page, 'out-of-reach-notice')
    act(() => coreOf(BOX).setState({ rpc: fakeCore({}, FEATURES).rpc, connection: 'connected' }))
    return text
  }
  expect(notice(createElement(ConversationView, { id: uuid(3) }))).toContain('This is what it last said')
  expect(notice(createElement(ConversationView, { id: uuid(4) }))).toBe("box can't be reached, and what is here had not been loaded yet. It shows once box is back.")
  expect(notice(createElement(DiscussionView, { id: uuid(5) }))).toContain('had not been loaded yet')
  act(() => useChat.setState({}, true))
})

it('does not call the overview out of date for a computer that never answered', () => {
  connected(HERE)
  registerHost(BOX)
  const notices = (under: FakeElement) => withClass(under, 'attention-notice').length
  const page = draw(createElement(OverviewView))
  expect(notices(page)).toBe(0)
  act(() => coreOf(BOX).setState({ attentionSummaryMode: 'complete' }))
  expect(texts(page, 'attention-notice').join()).toContain('box')
})

describe('a part of the window no host was named for', () => {
  const Lost = () => createElement('i', null, useHostKey())

  it('fails where it is being worked on', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => draw(createElement(ScopeGuard, { strict: true }, createElement(Lost)))).toThrow('no HostScope')
  })

  it('is left out where it is used, and told of once', () => {
    const told = vi.spyOn(console, 'error').mockImplementation(() => {})
    ScopeGuard.told = false
    const guarded = () => createElement(ScopeGuard, { strict: false }, createElement(Lost))
    expect(draw(createElement('div', null, guarded(), guarded(), createElement('b', null, 'rest'))).textContent).toBe('rest')
    expect(told.mock.calls.filter(([line]) => String(line).startsWith('[antumi]'))).toHaveLength(1)
  })
})

describe('what is typed for a new conversation', () => {
  const kept = new Map<string, string>()
  beforeEach(() => {
    kept.clear()
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) } })
  })
  const typed = { ...EMPTY_DRAFT, text: 'Look at this', images: [ChatImage.parse({ id: `${'a'.repeat(64)}.png`, width: 1, height: 1 })] }

  it('stays with its computer, whose core has the pictures', () => {
    const here = newConversationSlot(HERE, [HERE, BOX])
    saveComposerDraft(here, typed)
    expect(composerDraft(newConversationSlot(BOX, [HERE, BOX]))).toEqual(EMPTY_DRAFT)
    expect(composerDraft(here).text).toBe('Look at this')
    // Nor does it move once that computer is switched off.
    expect(composerDraft(newConversationSlot(BOX, [BOX]))).toEqual(EMPTY_DRAFT)
  })

  it('goes, from before there were several, to the one computer there is', () => {
    saveComposerDraft(null, typed)
    expect(composerDraft(newConversationSlot(BOX, [BOX])).text).toBe('Look at this')
    expect(composerDraft(null)).toEqual(EMPTY_DRAFT)
  })
})
