import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectRpc, Conversation, createRpcClient, Discussion, PluginInfo, Squad, Task, type RpcConnection, type Terminal } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'

vi.mock('@antumi/protocol', async (original) => ({ ...await original<typeof import('@antumi/protocol')>(), connectRpc: vi.fn() }))
vi.mock('./core-endpoint', async (original) => ({
  ...await original<typeof import('./core-endpoint')>(),
  resolveCoreEndpoint: vi.fn(async () => ({ port: 1, token: 'test', pid: 1, protocolVersion: 20 }))
}))

import { authorizePreview } from './agent-preview'
import { openFileInBrowser } from './browser-state'
import { renameConversation } from './components/ConversationActions'
import { moveTask } from './components/TaskActions'
import { setChatPage, useChat } from './chat-state'
import { useConfirmDialog } from './confirm-dialog'
import { closeTerminal, markConversationsRead, perform, receivePlugins, setChatSettings, setInboxOpen, startHostConnection } from './core-store'
import { getAllTodos, receiveTodos } from './conversation-todos'
import { renameDiscussion, useDiscussionPosts } from './discussions'
import { exportFileTabs, hasUnsavedFiles, markedDirty, openedFile, updateFileTabs } from './file-tabs'
import { HostScope, readHosts, useCore, useHostKey } from './host-scope'
import { coreOf, hostInFront, hostKeys, hostOf, perHost, registerHost, removeHost, subscribeHosts } from './hosts'
import { mergedRecords } from './merged-hosts'
import { createPerHostStore } from './per-host-store'
import { usePluginLooks } from './plugin-looks'
import { usePreferences } from './preferences'
import { translate, useTranslations } from './translation'
import { saveTaskText, startUnsavedEditRetries } from './unsaved-edits'
import { openNewTask, openPluginPage, setGitLocation, togglePluginPanel, useWindow } from './window-store'

const HERE: HostKey = 'local'
const SERVER: HostKey = 'ssh:dev@box'
const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`

const conversation = (n: number, title = 'Chat') => Conversation.parse({
  id: uuid(n), title, titleLocked: false, agent: 'claude', workspacePath: '/repo', managedWorkspace: false, sessionId: null, projectPaths: ['/repo'], createdAt: 1, updatedAt: 1
})
const task = (n: number) => Task.parse({ id: uuid(n), title: 'Task', details: '', status: 'pending', repos: [], dependsOn: [], agent: null, createdAt: 1, updatedAt: 1 })
const terminal = (n: number): Terminal => ({ id: uuid(n), sessionId: `shell-${n}`, cwd: '/repo', title: 'zsh', createdAt: 0 })
const squad = (n: number) => Squad.parse({
  id: uuid(n), name: 'Team', leaderId: uuid(91), archivedAt: null, createdAt: 0, updatedAt: 0,
  members: [{ id: uuid(91), name: 'Lead', agent: 'claude', capability: 'readOnly' }, { id: uuid(92), name: 'Dev', agent: 'codex', capability: 'develop' }]
})
const discussion = (n: number) => Discussion.parse({
  id: uuid(n), title: 'Group', topic: 'Topic', projectPaths: [], members: [], chairId: uuid(91), format: 'free', maxRounds: 1, anonymous: false,
  state: 'done', step: null, round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: 0, updatedAt: 0
})

// A core answering with what it lists, and `null` for the rest, keeping what it was asked.
function fakeCore(answers: Record<string, unknown> = {}, features: string[] = []) {
  const asked: { method: string; params: unknown }[] = []
  let end = () => {}
  const client = createRpcClient((frame) => {
    const { id, method, params } = JSON.parse(frame)
    asked.push({ method, params })
    const result = method in answers ? answers[method] : method.endsWith('.list') ? [] : null
    queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id, result })))
  })
  const rpc: RpcConnection = {
    ...client, features,
    closed: new Promise((resolve) => { end = resolve }),
    close: vi.fn(() => { client.failAll(new Error('connection closed')); end() })
  }
  return {
    rpc,
    count: (method: string) => asked.filter((request) => request.method === method).length,
    clear: () => { asked.length = 0 },
    asked,
    say: (method: string, params: unknown) => rpc.receive(JSON.stringify({ jsonrpc: '2.0', method, params }))
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  useWindow.setState(useWindow.getInitialState(), true)
  registerHost(HERE)
  registerHost(SERVER)
})
afterEach(() => {
  for (const host of hostKeys()) removeHost(host)
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('which host an id is on', () => {
  it('finds a conversation, task, team, group chat or terminal on the host that has it', () => {
    coreOf(HERE).setState({ conversations: { [uuid(1)]: conversation(1) }, squads: { [uuid(2)]: squad(2) } })
    coreOf(SERVER).setState({ tasks: { [uuid(3)]: task(3) }, discussions: { [uuid(4)]: discussion(4) }, terminals: [terminal(5)] })
    expect([1, 2, 3, 4, 5].map((n) => hostOf(uuid(n)))).toEqual([HERE, HERE, SERVER, SERVER, SERVER])
  })

  it('knows no host for no id, or for one nothing lists any more', () => {
    coreOf(SERVER).setState({ tasks: { [uuid(3)]: task(3) } })
    expect([hostOf(null), hostOf(undefined), hostOf(''), hostOf(uuid(9))]).toEqual([null, null, null, null])
    coreOf(SERVER).setState({ tasks: {} })
    expect(hostOf(uuid(3))).toBeNull()
  })

  it('forgets a host\'s ids with the host, and leaves the other\'s', () => {
    coreOf(HERE).setState({ conversations: { [uuid(1)]: conversation(1) } })
    coreOf(SERVER).setState({ conversations: { [uuid(2)]: conversation(2) }, terminals: [terminal(5)] })
    removeHost(SERVER)
    expect(hostKeys()).toEqual([HERE])
    expect([1, 2, 5].map((n) => hostOf(uuid(n)))).toEqual([HERE, null, null])
    // One of the same name later starts with nothing of it.
    registerHost(SERVER)
    expect(coreOf(SERVER).getState().conversations).toEqual({})
  })

  it('keeps nothing told to no host', () => {
    coreOf(null).setState({ conversations: { [uuid(1)]: conversation(1) } })
    coreOf('ssh:gone').setState({ conversations: { [uuid(1)]: conversation(1) } })
    expect(coreOf(null).getState().conversations).toEqual({})
    expect(hostOf(uuid(1))).toBeNull()
  })

  it('says what the window has in front by what is selected there', () => {
    coreOf(SERVER).setState({ conversations: { [uuid(1)]: conversation(1) } })
    useWindow.setState({ section: 'conversations', selectedConversationId: uuid(1) })
    expect(hostInFront(useWindow.getState())).toBe(SERVER)
    useWindow.setState({ selectedConversationId: null })
    expect(hostInFront(useWindow.getState())).toBeNull()
    openPluginPage(SERVER, 'a.one', 'page')
    expect(hostInFront(useWindow.getState())).toBe(SERVER)
  })
})

// A chat platform's conversation is kept out of the list, and read in a dialog of its own.
describe('a conversation no host lists', () => {
  it('is translated, and its previews allowed and opened, on the host it is read on', async () => {
    const here = fakeCore()
    const server = fakeCore({
      'conversations.translate': { text: 'hello', model: null },
      'previews.grant': { ok: true },
      'browser.watchAll': [],
      'browser.newTab': { id: uuid(7), conversationId: uuid(6), url: 'file:///repo/a.html', title: '', loading: false, active: true, userDriving: false, agentActing: false, viewport: null, createdAt: 1 }
    })
    coreOf(HERE).setState({ rpc: here.rpc })
    coreOf(SERVER).setState({ rpc: server.rpc })
    expect(hostOf(uuid(6))).toBeNull()

    await translate(SERVER, uuid(6), 'key', 'text', 'en', '')
    expect(useTranslations.getState().results.key).toMatchObject({ state: 'done', text: 'hello' })
    const allowed = authorizePreview(SERVER, { conversationId: uuid(6), path: '/out/a.html' })
    useConfirmDialog.getState().asking?.answer(true)
    await allowed
    await openFileInBrowser(SERVER, '/repo/a.html', uuid(6))

    expect(server.asked.map(({ method }) => method)).toEqual(['conversations.translate', 'previews.grant', 'browser.watchAll', 'browser.newTab'])
    expect(here.asked).toEqual([])
    expect(useWindow.getState().error).toBeNull()
  })
})

describe('two connections', () => {
  async function connect(host: HostKey, core: ReturnType<typeof fakeCore>) {
    vi.mocked(connectRpc).mockResolvedValueOnce(core.rpc)
    const stop = startHostConnection(host)
    await vi.advanceTimersByTimeAsync(0)
    expect(coreOf(host).getState()).toMatchObject({ connection: 'connected', rpc: core.rpc })
    return stop
  }
  beforeEach(() => { vi.mocked(connectRpc).mockReset().mockRejectedValue(new Error('no more cores')) })

  it('puts what each core lists and says into its own store', async () => {
    const here = fakeCore({ 'conversations.list': [conversation(1)] })
    const server = fakeCore({ 'conversations.list': [conversation(2)], 'tasks.list': [task(3)] })
    const stops = [await connect(HERE, here), await connect(SERVER, server)]
    expect(Object.keys(coreOf(HERE).getState().conversations)).toEqual([uuid(1)])
    expect(Object.keys(coreOf(SERVER).getState().conversations)).toEqual([uuid(2)])

    const before = coreOf(HERE).getState()
    server.say('conversations.changed', { conversation: conversation(2, 'Renamed there') })
    server.say('tasks.deleted', { id: uuid(3) })
    server.say('git.changed', {})
    expect(coreOf(SERVER).getState()).toMatchObject({ conversations: { [uuid(2)]: { title: 'Renamed there' } }, tasks: {}, gitRevision: 1 })
    expect(coreOf(HERE).getState()).toBe(before)
    stops.forEach((stop) => stop())
  })

  it('has looked at a turn that ends in the dialog over the overview, and not at one behind it', async () => {
    const running = (n: number) => ({ ...conversation(n), sessionId: `s-${n}`, chat: { turn: 'running' as const } })
    const here = fakeCore({ 'conversations.list': [running(1), running(2)] })
    const stop = await connect(HERE, here)
    useWindow.setState({ overviewOpen: true, overviewView: 'now', overviewChat: { id: uuid(1) } })
    for (const n of [1, 2]) here.say('conversations.changed', { conversation: { ...running(n), chat: { turn: 'idle' } } })
    expect(coreOf(HERE).getState().unseen).toEqual({ [uuid(2)]: true })
    here.say('conversations.deleted', { id: uuid(1) })
    expect(useWindow.getState().overviewChat).toBeNull()
    stop()
  })

  it('sends an action on an id to the host that has it, and to no other', async () => {
    const here = fakeCore({ 'conversations.list': [conversation(1)] })
    const server = fakeCore({ 'conversations.list': [conversation(2)], 'tasks.list': [task(3)] })
    const stops = [await connect(HERE, here), await connect(SERVER, server)]
    coreOf(SERVER).setState({ discussions: { [uuid(4)]: discussion(4) }, terminals: [terminal(5)] })
    here.clear()
    server.clear()

    void renameConversation(uuid(2), 'New name')
    void moveTask(uuid(3), 'done')
    void renameDiscussion(uuid(4), 'New name')
    void closeTerminal(uuid(5))
    await vi.advanceTimersByTimeAsync(0)
    expect(server.asked.map(({ method }) => method)).toEqual(expect.arrayContaining(['conversations.rename', 'tasks.move', 'discussions.rename', 'terminals.close']))
    expect(here.asked).toEqual([])

    server.clear()
    void renameConversation(uuid(1), 'New name')
    void setChatSettings(HERE, { promptSuggestions: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(here.asked.map(({ method }) => method)).toEqual(expect.arrayContaining(['conversations.rename', 'system.setChatSettings']))
    expect(server.asked).toEqual([])
    stops.forEach((stop) => stop())
  })

  it('marks many conversations read in one write a host, and tells each core of its routines\'', async () => {
    const features = ['routines', 'routine-conversation-mode']
    const ofRoutine = (n: number) => ({ ...conversation(n), routineId: uuid(80 + n) })
    const here = fakeCore({ 'conversations.list': [ofRoutine(1), conversation(2), conversation(3)] }, features)
    const server = fakeCore({ 'conversations.list': [ofRoutine(4), conversation(5)] }, features)
    const stops = [await connect(HERE, here), await connect(SERVER, server)]
    coreOf(HERE).setState({ unseen: { [uuid(1)]: true, [uuid(2)]: true, [uuid(3)]: true } })
    coreOf(SERVER).setState({ unseen: { [uuid(4)]: true, [uuid(5)]: true } })
    const writes = { here: 0, server: 0 }
    const unfollow = [coreOf(HERE).subscribe(() => { writes.here++ }), coreOf(SERVER).subscribe(() => { writes.server++ })]

    markConversationsRead([1, 4, 2, 5].map(uuid))
    markConversationsRead([uuid(2)])
    expect(writes).toEqual({ here: 1, server: 1 })
    expect(coreOf(HERE).getState().unseen).toEqual({ [uuid(3)]: true })
    expect(coreOf(SERVER).getState().unseen).toEqual({})
    const seen = (core: typeof here) => core.asked.filter(({ method }) => method === 'routines.markConversationSeen').map(({ params }) => params)
    expect(seen(here)).toEqual([{ id: uuid(1) }])
    expect(seen(server)).toEqual([{ id: uuid(4) }])
    for (const stop of [...unfollow, ...stops]) stop()
  })

  it('asks no core about an id no host has, and says it is not connected', async () => {
    const here = fakeCore()
    const stop = await connect(HERE, here)
    here.clear()
    await expect(renameConversation(uuid(9), 'New name')).resolves.toBeNull()
    expect(here.asked).toEqual([])
    expect(useWindow.getState().error).not.toBeNull()
    stop()
  })

  it('leaves one connected when the other drops or is stopped', async () => {
    const here = fakeCore({ 'conversations.list': [conversation(1)] })
    const server = fakeCore()
    const stopHere = await connect(HERE, here)
    const stopServer = await connect(SERVER, server)

    server.rpc.close()
    await vi.advanceTimersByTimeAsync(0)
    expect(coreOf(SERVER).getState().rpc).toBeNull()
    expect(coreOf(HERE).getState()).toMatchObject({ connection: 'connected', rpc: here.rpc })

    // It comes back by itself, on its own store.
    const again = fakeCore({ 'conversations.list': [conversation(2)] })
    vi.mocked(connectRpc).mockResolvedValueOnce(again.rpc)
    await vi.advanceTimersByTimeAsync(5000)
    expect(coreOf(SERVER).getState()).toMatchObject({ connection: 'connected', rpc: again.rpc })
    expect(hostOf(uuid(2))).toBe(SERVER)

    stopServer()
    removeHost(SERVER)
    await vi.advanceTimersByTimeAsync(5000)
    expect(again.rpc.close).toHaveBeenCalledOnce()
    expect(here.rpc.close).not.toHaveBeenCalled()
    expect(coreOf(HERE).getState()).toMatchObject({ connection: 'connected', rpc: here.rpc })
    await expect(perform(HERE, (rpc) => rpc.call('conversations.list', {}))).resolves.toHaveLength(1)
    stopHere()
    expect(here.rpc.close).toHaveBeenCalledOnce()
  })

  it('leaves the inbox open while another host has what it shows, and closes it once none does', async () => {
    const tracker = { provider: 'demo', instance: 'default', active: true, items: [], dismissed: [], refreshedAt: null, refreshing: false, problem: null }
    const here = fakeCore({ 'sources.inbox': [tracker] })
    const stops = [await connect(HERE, here)]
    setInboxOpen(true)
    stops.push(await connect(SERVER, fakeCore({ 'sources.inbox': [{ ...tracker, active: false }] })))
    expect(useWindow.getState()).toMatchObject({ inboxOpen: true, overviewOpen: false })
    // This computer's core restarts without its tracker: nothing is left to show.
    vi.mocked(connectRpc).mockResolvedValueOnce(fakeCore({ 'sources.inbox': [] }).rpc)
    here.rpc.close()
    await vi.advanceTimersByTimeAsync(5000)
    expect(useWindow.getState()).toMatchObject({ inboxOpen: false, overviewOpen: true })
    stops.forEach((stop) => stop())
  })

  it('leaves a plugin page open when a host other than its own connects without pages', async () => {
    const here = fakeCore({}, ['plugin-pages'])
    const stops = [await connect(HERE, here)]
    openPluginPage(HERE, 'a.one', 'page')
    stops.push(await connect(SERVER, fakeCore()))
    expect(useWindow.getState()).toMatchObject({ section: 'plugin', pluginPage: { host: HERE } })
    vi.mocked(connectRpc).mockResolvedValueOnce(fakeCore().rpc)
    here.rpc.close()
    await vi.advanceTimersByTimeAsync(5000)
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', pluginPage: null })
    stops.forEach((stop) => stop())
  })
})

// As a machine copied from another has: the ids of everything from before the copy.
describe('an id two hosts list', () => {
  const connect = async (host: HostKey, core: ReturnType<typeof fakeCore>) => {
    vi.mocked(connectRpc).mockResolvedValueOnce(core.rpc)
    const stop = startHostConnection(host)
    await vi.advanceTimersByTimeAsync(0)
    return stop
  }
  const titles = (host: HostKey) => Object.values(coreOf(host).getState().conversations).map(({ title }) => title)
  beforeEach(() => { vi.mocked(connectRpc).mockReset().mockRejectedValue(new Error('no more cores')) })

  it.each([['first', [HERE, SERVER]], ['last', [SERVER, HERE]]] as const)('is the first host\'s, that one connecting %s, in every view', async (_name, order) => {
    const here = fakeCore({ 'conversations.list': [conversation(1, 'Here')], 'tasks.list': [task(3)] })
    const server = fakeCore({ 'conversations.list': [conversation(1, 'There'), conversation(2, 'Only there')], 'tasks.list': [task(3)] })
    const stops: (() => void)[] = []
    for (const host of order) stops.push(await connect(host, host === HERE ? here : server))
    expect([hostOf(uuid(1)), hostOf(uuid(2)), hostOf(uuid(3))]).toEqual([HERE, SERVER, HERE])
    expect([titles(HERE), titles(SERVER)]).toEqual([['Here'], ['Only there']])
    expect(coreOf(SERVER).getState().tasks).toEqual({})
    here.clear()
    server.clear()

    void renameConversation(uuid(1), 'New name')
    void moveTask(uuid(3), 'done')
    void perform(hostOf(uuid(1)), (rpc) => rpc.call('conversations.delete', { id: uuid(1) }))
    await vi.advanceTimersByTimeAsync(0)
    expect(here.asked.map(({ method }) => method)).toEqual(expect.arrayContaining(['conversations.rename', 'tasks.move', 'conversations.delete']))
    expect(server.asked).toEqual([])
    stops.forEach((stop) => stop())
  })

  it('is told of by that host alone: what the other says of it changes nothing', async () => {
    const here = fakeCore({ 'conversations.list': [conversation(1, 'Here')], 'tasks.list': [task(3)] })
    const server = fakeCore({ 'conversations.list': [conversation(1, 'There')], 'tasks.list': [task(3)] })
    const stops = [await connect(HERE, here), await connect(SERVER, server)]
    coreOf(HERE).setState({ discussions: { [uuid(4)]: discussion(4) } })
    useDiscussionPosts.setState({ [uuid(4)]: [] })
    receiveTodos(uuid(1), [])
    setChatPage(uuid(1), { items: [], before: null })
    useWindow.setState({ selectedConversationId: uuid(1), selectedId: uuid(3), selectedDiscussionId: uuid(4) })
    const before = [coreOf(HERE).getState(), coreOf(SERVER).getState(), useWindow.getState(), useChat.getState(), useDiscussionPosts.getState(), getAllTodos()]
    vi.mocked(console.warn).mockClear()

    server.say('conversations.changed', { conversation: conversation(1, 'Renamed there') })
    server.say('conversations.chatItems', { conversationId: uuid(1), items: [{ id: 'i', stageId: uuid(8), type: 'user', text: 'from there', at: 1 }] })
    server.say('conversations.chatDelta', { conversationId: uuid(1), stageId: uuid(8), itemId: 'i', append: 'more' })
    server.say('todos.changed', { conversationId: uuid(1), groups: [] })
    server.say('conversations.deleted', { id: uuid(1) })
    server.say('tasks.changed', { task: { ...task(3), title: 'Renamed there' } })
    server.say('tasks.deleted', { id: uuid(3) })
    server.say('discussions.deleted', { id: uuid(4) })
    server.say('discussions.posts', { discussionId: uuid(4), posts: [] })
    // Text that streams in is held back for a moment.
    await vi.advanceTimersByTimeAsync(200)
    expect([coreOf(HERE).getState(), coreOf(SERVER).getState(), useWindow.getState(), useChat.getState(), useDiscussionPosts.getState(), getAllTodos()]).toEqual(before)
    // Said once for each id.
    expect(vi.mocked(console.warn).mock.calls.filter(([text]) => String(text).includes('ignored'))).toHaveLength(3)

    here.say('conversations.deleted', { id: uuid(1) })
    expect(useWindow.getState().selectedConversationId).toBeNull()
    stops.forEach((stop) => stop())
  })

  it('is the other\'s once the first is gone, which lists what it has again', async () => {
    const here = fakeCore({ 'conversations.list': [conversation(1, 'Here')] })
    const server = fakeCore({ 'conversations.list': [conversation(1, 'There')] })
    const stopHere = await connect(HERE, here)
    const stopServer = await connect(SERVER, server)
    expect(titles(SERVER)).toEqual([])
    vi.mocked(connectRpc).mockResolvedValueOnce(fakeCore({ 'conversations.list': [conversation(1, 'There')] }).rpc)
    stopHere()
    removeHost(HERE)
    await vi.advanceTimersByTimeAsync(0)
    expect(server.rpc.close).toHaveBeenCalledOnce()
    expect(titles(SERVER)).toEqual(['There'])
    expect(hostOf(uuid(1))).toBe(SERVER)
    stopServer()
  })

  it('leaves a host that shares none connected when another goes', async () => {
    const stopHere = await connect(HERE, fakeCore({ 'conversations.list': [conversation(1)] }))
    const server = fakeCore({ 'conversations.list': [conversation(2)] })
    const stopServer = await connect(SERVER, server)
    stopHere()
    removeHost(HERE)
    await vi.advanceTimersByTimeAsync(0)
    expect(server.rpc.close).not.toHaveBeenCalled()
    stopServer()
  })

  it('is one record, the first host\'s, where the lists are merged', () => {
    expect(mergedRecords([{ host: HERE, value: { a: 1, b: 2 } }, { host: SERVER, value: { b: 3, c: 4 } }])).toEqual({ a: 1, b: 2, c: 4 })
  })
})

describe('what a component reads', () => {
  function Shown() {
    const host = useHostKey()
    return createElement('i', null, `${host}:${useCore((s) => s.gitRevision)}`)
  }

  it('reads the host of the nearest scope', () => {
    const drawn = renderToStaticMarkup(createElement(HostScope, { host: HERE },
      createElement(Shown), createElement(HostScope, { host: SERVER }, createElement(Shown))))
    expect(drawn).toBe('<i>local:0</i><i>ssh:dev@box:0</i>')
  })

  it('refuses to guess a host outside a scope', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderToStaticMarkup(createElement(Shown))).toThrow('no HostScope')
  })

  it('answers the same list of every host until a value in it differs', () => {
    const select = vi.fn((s: ReturnType<ReturnType<typeof coreOf>['getState']>) => s.conversations)
    const first = readHosts(select, null)
    expect(first.list.map(({ host }) => host)).toEqual([HERE, SERVER])

    coreOf(HERE).setState({ gitRevision: 1 })
    select.mockClear()
    const same = readHosts(select, first)
    expect(same.list).toBe(first.list)
    expect(select).toHaveBeenCalledOnce()

    coreOf(SERVER).setState({ conversations: { [uuid(1)]: conversation(1) } })
    const changed = readHosts(select, same)
    expect(changed.list).not.toBe(first.list)
    expect(changed.list[0]).toBe(first.list[0])
    removeHost(SERVER)
    expect(readHosts(select, changed).list).toEqual([first.list[0]])
  })
})

describe('what is kept beside a core store', () => {
  it('is one for each host, gone with it', () => {
    const useNotes = createPerHostStore<{ text: string }>(() => ({ text: '' }))
    useNotes.of(HERE).setState({ text: 'here' })
    useNotes.of(SERVER).setState({ text: 'there' })
    useNotes.of(null).setState({ text: 'nowhere' })
    expect([HERE, SERVER, null].map((host) => useNotes.of(host).getState().text)).toEqual(['here', 'there', ''])
    removeHost(SERVER)
    registerHost(SERVER)
    expect(useNotes.of(SERVER).getState().text).toBe('')
    expect(useNotes.of(HERE).getState().text).toBe('here')
  })

  it('tells files of the same path on two hosts apart', () => {
    const file = { path: '/repo/a.ts', root: '/repo', relative: 'a.ts', kind: 'file' } as const
    updateFileTabs(SERVER, '/repo', (tabs) => markedDirty(openedFile(tabs, file, null), file.path, true))
    expect(exportFileTabs(HERE).tabs).toEqual({})
    expect(Object.keys(exportFileTabs(SERVER).tabs)).toEqual(['/repo'])
    expect(hasUnsavedFiles()).toBe(true)
  })

  it('sends a task edit only to the host it was typed on, however long that is away', async () => {
    const here = fakeCore()
    const server = fakeCore()
    startUnsavedEditRetries(HERE)
    startUnsavedEditRetries(SERVER)
    coreOf(HERE).setState({ rpc: here.rpc })
    saveTaskText(SERVER, uuid(3), 'title', 'Typed offline')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(here.count('tasks.update')).toBe(0)
    coreOf(SERVER).setState({ rpc: server.rpc })
    await vi.advanceTimersByTimeAsync(0)
    expect(server.count('tasks.update')).toBe(1)
    expect(here.count('tasks.update')).toBe(0)
  })

  const plugin = (id: string, enabled = true) => PluginInfo.parse({
    id, version: '1.0.0', enabled, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' }, problem: null,
    pages: [{ id: 'page', label: 'Page', entry: 'page/index.html' }],
    contributions: [{ kind: 'markdownTheme', name: 'calm.json' }]
  })

  it('closes a plugin\'s page and panel only when the host they are of loses the plugin', () => {
    coreOf(HERE).setState({ plugins: [plugin('a.one')] })
    openPluginPage(HERE, 'a.one', 'page')
    togglePluginPanel(HERE, 'a.one', 'ci')
    receivePlugins(SERVER, [])
    expect(useWindow.getState()).toMatchObject({ section: 'plugin', pluginPage: { host: HERE, plugin: 'a.one' }, utilityPanelOrder: ['plugin:a.one:ci'] })
    receivePlugins(HERE, [])
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', pluginPage: null, utilityPanelOrder: [] })
  })

  it('keeps a look one host still has, and drops the choice once none does', async () => {
    const files = { 'plugins.styleFiles': { themes: [], palettes: [] } }
    coreOf(HERE).setState({ rpc: fakeCore(files, ['plugin-styles']).rpc })
    coreOf(SERVER).setState({ rpc: fakeCore(files, ['plugin-styles']).rpc })
    receivePlugins(SERVER, [plugin('a.look')])
    await vi.advanceTimersByTimeAsync(0)
    expect(usePluginLooks.getState().held).toEqual({ 'a.look': '1.0.0' })

    usePreferences.setState({ markdownTheme: 'plugin:b.look:calm.json' })
    receivePlugins(SERVER, [])
    await vi.advanceTimersByTimeAsync(0)
    // This one has not listed its plugins yet, so nothing says the theme is gone.
    expect(usePreferences.getState().markdownTheme).toBe('plugin:b.look:calm.json')
    receivePlugins(HERE, [])
    await vi.advanceTimersByTimeAsync(0)
    expect(usePreferences.getState().markdownTheme).toBe('default')
  })
})
