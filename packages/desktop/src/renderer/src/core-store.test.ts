import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentProfile, Discussion, DiscussionPreset, Squad, SquadRun, Task, createRpcClient, type Conversation, type RpcConnection } from '@antumi/protocol'
import { actionableItems } from './attention'
import {
  reusableAgentAccount, reusableAgentProfile, openAttentionItem, openOverviewChat, openConversationDraft, selectConversation, selectTask, filesContext,
  receivePlugins, receivePluginsState, refreshAttentionSummaries, setInboxOpen, setTaskStarting, openChatWhileStarting,
  installAgentCli, openConversationTarget, markConversationsRead
} from './core-store'
import { clearInspectorFile, closeConversationDraft, closeSaveDiscussionPreset, conversationDraftKey, leavePluginPage, openDiscussionDraft, openDiscussionDraftPreset, openDiscussionPresets, openGit, openOverview, openPluginPage, openSaveDiscussionPreset, openStats, selectDiscussion, selectSquad, setFilesMaximized, setGitLocation, setGitMaximized, setOverviewFold, setOverviewScroll, setRoutinesOpen, setSchedulesOpen, setSettingsOpen, setWorktreesOpen, showConversationChanges, showInspectorFile, showTaskChanges, switchDraftMode, toggleBrowserPanel, toggleFilesPanel, toggleGitPanel, useWindow } from './window-store'
import { conversationSurface } from './components/chat-surface'
import { PluginInfo } from '@antumi/protocol'
import { PanelContext } from '../../shared/panel-window'
import { panelContext } from './panel-window-context'
import { TEST_HOST, seedTask, testCore } from './test-host'

const task = Task.parse({ id: 'task', title: 'Review me', details: '', status: 'review', conversationId: 'chat', repos: [], dependsOn: [], agent: 'claude', createdAt: 0, updatedAt: 0 })
const chat: Conversation = {
  id: 'chat', title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/project',
  projectPaths: [], managedWorkspace: false, sessionId: 'session', createdAt: 0, updatedAt: 0,
  taskId: task.id, chat: { turn: 'awaiting' }
}

beforeEach(() => { testCore.setState(testCore.getInitialState(), true); useWindow.setState(useWindow.getInitialState(), true) })

it('opens an investigation link in its repair task once ownership changes', () => {
  const id = '00000000-0000-4000-8000-000000000001'
  const repair = { ...task, sourceInvestigationConversationId: id, conversationId: null }
  const investigation = { ...chat, id, taskId: null, autoInvestigationId: id }
  testCore.setState({ tasks: { [task.id]: repair }, conversations: { [id]: investigation } })
  selectConversation(id)
  expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: id })
  testCore.setState({
    tasks: { [task.id]: { ...repair, conversationId: id } },
    conversations: { [id]: { ...investigation, taskId: task.id } }
  })
  selectConversation(id)
  expect(useWindow.getState()).toMatchObject({ section: 'tasks', selectedId: task.id, view: 'chat' })
})

describe('Git panel', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the current content visible and its checkout while navigating', () => {
    testCore.setState({ tasks: { [task.id]: task }, conversations: { chat } })
    useWindow.setState({ worktreesOpen: true })
    openGit(TEST_HOST, '/repo/worktree')
    expect(useWindow.getState()).toMatchObject({ gitPanelOpen: true, gitMaximized: false, worktreesOpen: true, utilityPanelOrder: ['git'], gitLocation: { project: '/repo/worktree', workspace: '/repo/worktree' } })
    setGitLocation(TEST_HOST, '/repo', '/repo/other')
    selectConversation(chat.id)
    expect(useWindow.getState()).toMatchObject({ gitPanelOpen: true, selectedConversationId: chat.id })
    expect(filesContext(useWindow.getState(), testCore.getState()).scope?.conversationId).toBe(chat.id)
    openOverview()
    expect(useWindow.getState()).toMatchObject({ gitPanelOpen: false, overviewOpen: true, utilityPanelOrder: [] })
    openGit(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ gitPanelOpen: true, gitLocation: { project: '/repo', workspace: '/repo/other' } })
  })

  it('shares the dock, stacking limit and maximize controls with other tools', () => {
    toggleFilesPanel()
    setFilesMaximized(true)
    openGit(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['files', 'git'], filesMaximized: false, gitMaximized: false })
    setGitMaximized(true)
    expect(useWindow.getState().gitMaximized).toBe(true)
    toggleBrowserPanel()
    expect(useWindow.getState()).toMatchObject({ utilityPanelOrder: ['git', 'browser'], filesPanelOpen: false, gitMaximized: false })
    setGitMaximized(true)
    toggleGitPanel()
    expect(useWindow.getState()).toMatchObject({ gitPanelOpen: false, gitMaximized: false, browserPanelOpen: true })
  })

  it('focuses the detached window on an exact checkout instead of opening a second panel', () => {
    const focus = vi.fn().mockResolvedValue(undefined)
    const send = vi.fn()
    const close = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { antumi: { focusPanelWindow: focus, sendPanelCommand: send, closePanelWindow: close } })
    useWindow.setState({ panelWindows: ['git'] })
    openGit(TEST_HOST, '/repo/other')
    expect(focus).toHaveBeenCalledWith('git')
    expect(send).toHaveBeenCalledWith('git', { type: 'show-git', location: { project: '/repo/other', workspace: '/repo/other' }, host: TEST_HOST })
    expect(useWindow.getState().gitPanelOpen).toBe(false)
    toggleGitPanel()
    expect(close).toHaveBeenCalledWith('git')
  })
})

describe('side panels while navigating', () => {
  it.each([
    { page: 'overview', navigate: () => openOverview() },
    { page: 'routines', navigate: () => setRoutinesOpen(true) },
    { page: 'schedules', navigate: () => setSchedulesOpen(true) },
    { page: 'settings', navigate: () => setSettingsOpen(true) },
    { page: 'inbox', navigate: () => setInboxOpen(true) },
    { page: 'worktrees', navigate: () => setWorktreesOpen(true) },
    { page: 'agents', navigate: () => selectSquad(null) },
    { page: 'task board', navigate: () => selectTask(null) },
    { page: 'task detail', navigate: () => selectTask(task.id, 'detail') },
    { page: 'empty conversation', navigate: () => selectConversation(null) }
  ])('closes the dock and its maximized state when opening $page', ({ navigate }) => {
    testCore.setState({ tasks: { [task.id]: task }, conversations: { chat } })
    selectConversation(chat.id)
    toggleBrowserPanel()
    toggleFilesPanel()
    setFilesMaximized(true)
    navigate()
    expect(useWindow.getState()).toMatchObject({
      browserPanelOpen: false, terminalPanelOpen: false, portsPanelOpen: false, filesPanelOpen: false, gitPanelOpen: false,
      browserMaximized: false, terminalMaximized: false, portsMaximized: false, filesMaximized: false, gitMaximized: false,
      inspectorOpen: false, conversationInspectorOpen: false, utilityPanelOrder: []
    })
    selectConversation(chat.id)
    expect(useWindow.getState().filesPanelOpen).toBe(false)
  })

  it('closes inspectors too, and closes tools manually opened on a page when leaving it', () => {
    selectConversation(chat.id)
    showConversationChanges()
    setRoutinesOpen(true)
    expect(useWindow.getState().conversationInspectorOpen).toBe(false)
    toggleFilesPanel()
    expect(useWindow.getState().filesPanelOpen).toBe(true)
    openOverview()
    expect(useWindow.getState()).toMatchObject({ filesPanelOpen: false, utilityPanelOrder: [] })
  })

  it('keeps panels open between conversations, task chats, discussions and chat drafts', () => {
    testCore.setState({ tasks: { [task.id]: { ...task, status: 'running' } }, conversations: { chat } })
    selectConversation(chat.id)
    toggleFilesPanel()
    selectConversation('another')
    selectTask(task.id, 'chat')
    selectDiscussion('discussion')
    openConversationDraft(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ filesPanelOpen: true, utilityPanelOrder: ['files'] })
  })
})

describe('CLI installation terminal', () => {
  it('keeps settings open while showing the daemon terminal without duplicating an announced tab', async () => {
    const sent: Array<{ id: number; method: string; params: unknown }> = []
    const client = createRpcClient((frame) => sent.push(JSON.parse(frame)))
    const rpc: RpcConnection = { ...client, features: ['agent-cli-installation'], close: () => {}, closed: new Promise(() => {}) }
    testCore.setState({ rpc })
    useWindow.setState({ settingsOpen: true })
    const opening = installAgentCli(TEST_HOST, 'cursor')
    const terminal = { id: '00000001-0000-4000-8000-000000000000', sessionId: 'install', cwd: '/home', title: '安装 Cursor CLI', createdAt: 0 }
    testCore.setState({ terminals: [terminal] })
    expect(sent[0]).toMatchObject({ method: 'system.installAgentCli', params: { agent: 'cursor' } })
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]?.id, result: terminal }))
    expect(await opening).toEqual(terminal)
    expect(testCore.getState()).toMatchObject({ terminals: [terminal] })
    expect(useWindow.getState()).toMatchObject({ settingsOpen: true, terminalPanelOpen: true, activeTerminalId: terminal.id })
  })
})

describe('inspector file navigation', () => {
  it('opens a conversation file from its chat surface and leaves review on the full list', () => {
    const conversation = { ...chat, taskId: null, workspacePath: '/project/api', projectPaths: ['/project/api', '/project/web'] }
    selectConversation(conversation.id)
    useWindow.setState({ conversationInspectorTab: 'branch' })
    const surface = conversationSurface(conversation)
    const edit = { conversationId: chat.id, fold: 'turn-1', path: '../web/src/app.ts' }
    surface.showFileChange('../web/src/app.ts', edit)
    expect(useWindow.getState()).toMatchObject({
      conversationInspectorOpen: true, conversationInspectorTab: 'changes',
      inspectorFile: { kind: 'conversation', id: chat.id, project: '/project/web', file: '/project/web/src/app.ts', edit }
    })
    expect(surface.inProject('../web/src/app.ts')).toBe(true)
    expect(surface.inProject('/Users/me/.claude/plans/plan.md')).toBe(false)
    const previous = useWindow.getState().inspectorFile?.revision
    surface.showFileChange('../web/src/app.ts', edit)
    expect(useWindow.getState().inspectorFile?.revision).not.toBe(previous)
    surface.showChanges()
    expect(useWindow.getState()).toMatchObject({ conversationInspectorOpen: true, conversationInspectorTab: 'changes', inspectorFile: null })
  })

  it('opens task diffs and clears the selection when returning to the list', () => {
    useWindow.setState({ taskInspectorTab: 'plan', terminalPanelOpen: true })
    showInspectorFile('task', task.id, '/project', '/wt/a.ts')
    expect(useWindow.getState()).toMatchObject({
      inspectorOpen: true, taskInspectorTab: 'changes', terminalPanelOpen: false,
      inspectorFile: { kind: 'task', id: task.id, project: '/project', file: '/wt/a.ts' }
    })
    clearInspectorFile()
    expect(useWindow.getState()).toMatchObject({ inspectorOpen: true, inspectorFile: null })
    showInspectorFile('task', task.id, '/project', 'b.ts')
    showTaskChanges()
    expect(useWindow.getState().inspectorFile).toBeNull()
  })

  it('does not carry file selection to a different owner or chat surface', () => {
    selectTask(task.id)
    showInspectorFile('task', task.id, '/project', 'a.ts')
    selectTask(task.id)
    expect(useWindow.getState().inspectorFile?.file).toBe('a.ts')
    selectTask('another')
    expect(useWindow.getState().inspectorFile).toBeNull()
    selectConversation(chat.id)
    showInspectorFile('conversation', chat.id, '/project', 'b.ts')
    selectConversation('another')
    expect(useWindow.getState().inspectorFile).toBeNull()
    showInspectorFile('conversation', 'another', '/project', 'b.ts')
    selectTask(task.id)
    expect(useWindow.getState().inspectorFile).toBeNull()
    showInspectorFile('conversation', chat.id, '/project', 'b.ts')
    showConversationChanges()
    expect(useWindow.getState().inspectorFile).toBeNull()
  })
})

describe('overview navigation', () => {
  it('opens on every launch and remembers what is unfolded and the scroll while visiting a conversation', () => {
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, overviewFolds: { todos: false } })
    setOverviewFold('todos', true)
    setOverviewScroll(240)
    selectConversation('chat')
    openOverview()
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, overviewFolds: { todos: true }, overviewScroll: 240 })
  })

  it('shows a conversation over the page, and lets go of it however the page is left', () => {
    for (const leave of [() => selectConversation('other'), () => selectTask('task'), () => openStats(), () => setSettingsOpen(true)]) {
      openOverview()
      openOverviewChat('chat')
      expect(useWindow.getState()).toMatchObject({ overviewOpen: true, overviewChat: { id: 'chat' }, selectedConversationId: null })
      leave()
      expect(useWindow.getState().overviewChat).toBeNull()
    }
  })

  it('always lands on the overview itself, whichever of the two pages was left', () => {
    expect(useWindow.getState().overviewView).toBe('now')
    openStats()
    selectTask('task')
    openOverview()
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, overviewView: 'now' })
  })

  it('opens the stats in one step, from any page', () => {
    selectConversation('chat')
    openStats()
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, selectedConversationId: null, overviewView: 'stats', overviewScroll: 0 })
  })

  it('opens reservations as a tab of the routines, and the page on the tab it was left on', () => {
    setSchedulesOpen(true)
    expect(useWindow.getState()).toMatchObject({ routinesOpen: true, routinesTab: 'schedules', overviewOpen: false })
    openOverview()
    setRoutinesOpen(true)
    expect(useWindow.getState()).toMatchObject({ routinesOpen: true, routinesTab: 'schedules' })
    setRoutinesOpen(true, 'routines')
    expect(useWindow.getState().routinesTab).toBe('routines')
    setSchedulesOpen(false)
    expect(useWindow.getState()).toMatchObject({ routinesOpen: false, overviewOpen: true })
  })

  it('closes every other main page when the aggregate opens', () => {
    useWindow.setState({
      selectedId: 'task', selectedConversationId: 'chat', section: 'conversations', conversationDraft: true,
      settingsOpen: true, routinesOpen: true, worktreesOpen: true, inboxOpen: true
    })
    openOverview()
    expect(useWindow.getState()).toMatchObject({
      overviewOpen: true, selectedId: null, selectedConversationId: null, section: 'tasks', conversationDraft: false,
      settingsOpen: false, routinesOpen: false, worktreesOpen: false, inboxOpen: false
    })
  })

  it.each([
    ['task', () => selectTask('task')], ['conversation', () => selectConversation('chat')],
    ['draft', () => openConversationDraft(TEST_HOST)], ['inbox', () => setInboxOpen(true)], ['settings', () => setSettingsOpen(true)],
    ['schedules', () => setSchedulesOpen(true)],
    ['worktrees', () => setWorktreesOpen(true)]
  ])('closes the aggregate when opening %s', (_label, open) => {
    openOverview()
    open()
    expect(useWindow.getState().overviewOpen).toBe(false)
  })

  it.each([
    ['task', () => selectTask('task')], ['conversation', () => selectConversation('chat')],
    ['draft', () => openConversationDraft(TEST_HOST)], ['overview', () => openOverview()],
    ['schedules', () => setSchedulesOpen(true)],
    ['worktrees', () => setWorktreesOpen(true)]
  ])('closes the inbox, a page of its own, when opening %s', (_label, open) => {
    setInboxOpen(true)
    expect(useWindow.getState()).toMatchObject({ inboxOpen: true, overviewOpen: false, selectedId: null, selectedConversationId: null })
    open()
    expect(useWindow.getState().inboxOpen).toBe(false)
  })

  it.each([
    ['inbox', () => setInboxOpen(true), () => setInboxOpen(false)],
    ['routines', () => setRoutinesOpen(true), () => setRoutinesOpen(false)],
    ['schedules', () => setSchedulesOpen(true), () => setSchedulesOpen(false)],
    ['worktrees', () => setWorktreesOpen(true), () => setWorktreesOpen(false)],
    ['conversation draft', () => openConversationDraft(TEST_HOST), closeConversationDraft],
    ['group chat draft', () => openDiscussionDraft(TEST_HOST), closeConversationDraft]
  ])('falls back to the overview when %s closes', (_label, open, close) => {
    selectConversation('chat')
    open()
    close()
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, section: 'tasks', selectedConversationId: null })
  })

  it('only brings checkout options back for the same primary project', () => {
    openConversationDraft(TEST_HOST)
    const draft = { text: 'Topic', projects: ['/p'], agent: null, model: null }
    const checkout = { branch: 'refs/heads/work', worktree: true }
    switchDraftMode('group', { ...draft, checkout })
    switchDraftMode('single', { ...draft, text: 'Updated' })
    expect(useWindow.getState().conversationDraftCarry).toMatchObject({ text: 'Updated', checkout })
    switchDraftMode('group', { ...draft, checkout })
    switchDraftMode('single', { ...draft, projects: ['/other'] })
    expect(useWindow.getState().conversationDraftCarry?.checkout).toBeUndefined()
  })

  it('keeps the projects picked on the page over those it was opened with', () => {
    openConversationDraft(TEST_HOST, ['/opened'])
    switchDraftMode('group', { text: '', projects: ['/opened'], agent: null, model: null })
    switchDraftMode('single', { text: '', projects: ['/picked'], agent: null, model: null })
    expect(useWindow.getState()).toMatchObject({ conversationDraftProjects: null, conversationDraftCarry: { projects: ['/picked'] } })
  })

  it('opens one new page for a conversation or a group chat, switching between them with what was written', () => {
    openDiscussionDraft(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', conversationDraft: true, conversationDraftMode: 'group', discussionDraftFrom: null })
    switchDraftMode('single', { text: '要讨论的', projects: ['/p'], agent: 'codex', model: null })
    expect(useWindow.getState()).toMatchObject({ conversationDraftMode: 'single', conversationDraftCarry: { text: '要讨论的', projects: ['/p'], agent: 'codex' } })
    openConversationDraft(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ conversationDraftMode: 'single', conversationDraftCarry: null })
  })

  it("opens a group chat member's notice on the group chat's page, a delegated agent's in its parent, and any other conversation on its own", () => {
    testCore.setState({
      conversations: { chat, member: { ...chat, id: 'member', discussionId: 'group' } },
      discussions: { group: Discussion.parse({
        id: '00000000-0000-4000-8000-000000000001', title: 'g', topic: 't', projectPaths: [], members: [], chairId: '00000000-0000-4000-8000-000000000002',
        maxRounds: 3, anonymous: false, state: 'done', step: null, round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: 0, updatedAt: 0
      }) }
    })
    openConversationTarget('member')
    expect(useWindow.getState()).toMatchObject({ section: 'discussions', selectedDiscussionId: 'group' })
    openConversationTarget('chat')
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: 'chat' })
    // A delegated agent's request is answered in the conversation that sent it.
    testCore.setState((state) => ({ conversations: { ...state.conversations, child: { ...chat, id: 'child', parentConversationId: 'chat' } } }))
    openConversationTarget('child')
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: 'chat' })
    // A squad member's request opens its task with that member's chat panel focused.
    const squad = Squad.parse({
      id: '00000000-0000-4000-8000-000000000010', name: 'Squad', leaderId: '00000000-0000-4000-8000-000000000011',
      members: [
        { id: '00000000-0000-4000-8000-000000000011', name: 'Leader', agent: 'claude', capability: 'readOnly' },
        { id: '00000000-0000-4000-8000-000000000012', name: 'Worker', agent: 'codex', capability: 'develop' }
      ],
      archivedAt: null, createdAt: 0, updatedAt: 0
    })
    const runId = '00000000-0000-4000-8000-000000000013'
    const leaderId = '00000000-0000-4000-8000-000000000015'
    const memberId = '00000000-0000-4000-8000-000000000016'
    const squadRun = SquadRun.parse({
      id: runId, taskId: task.id, squad, leaderConversationId: leaderId, state: 'running',
      permissionMode: 'ask', allowBypass: false, summary: null, createdAt: 0, updatedAt: 0,
      works: [{ id: '00000000-0000-4000-8000-000000000014', memberId: '00000000-0000-4000-8000-000000000012', conversationId: memberId, instruction: 'do', capability: 'develop', state: 'awaiting', result: null, error: null, delivered: false, createdAt: 0, updatedAt: 0 }]
    })
    testCore.setState((state) => ({
      tasks: { ...state.tasks, [task.id]: { ...task, squadId: squad.id, conversationId: leaderId } },
      squadRuns: { [runId]: squadRun },
      conversations: { ...state.conversations, [memberId]: { ...chat, id: memberId, taskId: null, squadRunId: runId } }
    }))
    openConversationTarget(memberId)
    expect(useWindow.getState()).toMatchObject({ section: 'tasks', selectedId: task.id, view: 'chat', taskMemberConversationId: memberId })
  })

  it('goes back to the task board, not the overview, when a task closes', () => {
    testCore.setState({ tasks: { task }, conversations: { chat } })
    selectTask('task')
    selectTask(null)
    expect(useWindow.getState()).toMatchObject({ overviewOpen: false, section: 'tasks', selectedId: null })
  })

  it('opens the task chat and changes inspector for review, without resolving any reason', () => {
    testCore.setState({ tasks: { task }, conversations: { chat } })
    useWindow.setState({ taskInspectorTab: 'plan' })
    const items = actionableItems(testCore.getState())
    const item = items[0]
    if (!item) throw new Error('expected a review item')
    openOverview()
    openAttentionItem(item)
    expect(useWindow.getState()).toMatchObject({ overviewOpen: false, selectedId: task.id, view: 'chat', inspectorOpen: true, taskInspectorTab: 'changes' })
    expect(actionableItems(testCore.getState())).toEqual(items)
  })

  it('opens a review without chat on its details and an approval in its existing chat', () => {
    const withoutChat = { ...task, conversationId: null }
    testCore.setState({ tasks: { task: withoutChat } })
    const review = actionableItems(testCore.getState())[0]
    if (!review) throw new Error('expected a review item')
    openAttentionItem(review)
    expect(useWindow.getState().view).toBe('detail')
    const free = { ...chat, taskId: null }
    testCore.setState({ tasks: {}, conversations: { chat: free }, unseen: { chat: true } })
    const item = actionableItems(testCore.getState())[0]
    if (!item) throw new Error('expected an approval item')
    openOverview()
    openAttentionItem(item)
    expect(testCore.getState()).toMatchObject({ unseen: {} })
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: 'chat', overviewOpen: false })
    expect(actionableItems(testCore.getState())).toEqual([item])
  })

  it('does not navigate to a task deleted or finished since its row rendered', () => {
    const item = actionableItems({ tasks: { task }, conversations: {} })[0]
    if (!item) throw new Error('expected a review item')
    openOverview()
    openAttentionItem(item)
    expect(useWindow.getState().overviewOpen).toBe(true)
    testCore.setState({ tasks: { task: { ...task, status: 'done' } } })
    openAttentionItem(item)
    expect(useWindow.getState().overviewOpen).toBe(true)
  })
})

describe('attention snapshot retry', () => {
  function connect(features = ['task-conversation-summaries']) {
    const sent: Array<{ id: number; params: unknown }> = []
    const client = createRpcClient((frame) => sent.push(JSON.parse(frame)))
    const rpc: RpcConnection = { ...client, features, close: () => {}, closed: new Promise(() => {}) }
    testCore.setState({ rpc, connection: 'connected', conversations: { chat }, attentionSummaryLoading: false, attentionSummaryError: 'previous failure' })
    return { rpc, sent }
  }

  it('keeps the previous data on failure and replaces it after a successful retry', async () => {
    const { rpc, sent } = connect()
    const loading = refreshAttentionSummaries(TEST_HOST)
    expect(testCore.getState().attentionSummaryLoading).toBe(true)
    await refreshAttentionSummaries(TEST_HOST)
    expect(sent).toHaveLength(1)
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]?.id, error: { code: -32000, message: 'snapshot failed' } }))
    await loading
    expect(testCore.getState()).toMatchObject({ conversations: { chat }, attentionSummaryError: 'snapshot failed', attentionSummaryLoading: false })
    const retry = refreshAttentionSummaries(TEST_HOST)
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[1]?.id, result: [] }))
    await retry
    expect(testCore.getState()).toMatchObject({ conversations: {}, attentionSummaryError: null, attentionSummaryLoading: false, attentionSummaryMode: 'complete' })
  })

  it('does not apply a reply from a connection that has since been replaced', async () => {
    const { rpc, sent } = connect()
    const loading = refreshAttentionSummaries(TEST_HOST)
    testCore.setState({ rpc: null, connection: 'connecting' })
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]?.id, result: [] }))
    await loading
    expect(testCore.getState().conversations).toEqual({ chat })
  })

  it('keeps loaded task chats on a limited core while refreshing independent summaries', async () => {
    const { rpc, sent } = connect([])
    const loading = refreshAttentionSummaries(TEST_HOST)
    expect(sent[0]?.params).toEqual({})
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]?.id, result: [] }))
    await loading
    expect(testCore.getState()).toMatchObject({ conversations: { chat }, attentionSummaryMode: 'limited', attentionSummaryLoading: false })
  })
})

describe('new conversation page', () => {
  const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: 'Reviewer', agent: 'codex', archivedAt: null, createdAt: 1, updatedAt: 1 })
  const from = { key: 'copied', title: 'Source', configuration: { agent: 'codex' as const, profileId: profile.id, projectPaths: ['/code/app'], model: 'gpt-6', effort: 'high', permissionMode: 'plan' } }

  it('keeps a reusable profile from the configuration or explicit selection', () => {
    const other = { ...profile, id: '22222222-2222-4222-8222-222222222222', audience: 'both' as const }
    testCore.setState({ agentProfiles: { [profile.id]: profile, [other.id]: other } })
    openConversationDraft(TEST_HOST, from.configuration.projectPaths, null, from)
    expect(useWindow.getState().draftProfileId).toBe(profile.id)
    openConversationDraft(TEST_HOST, from.configuration.projectPaths, null, from, other.id)
    expect(useWindow.getState().draftProfileId).toBe(other.id)
    openConversationDraft(TEST_HOST, undefined, null, null, profile.id)
    expect(useWindow.getState().draftProfileId).toBe(profile.id)
  })

  it.each(['missing', 'archived', 'channels', 'agent-changed'] as const)('drops a %s profile without discarding copied settings', (change) => {
    const current = { ...profile,
      ...(change === 'archived' ? { archivedAt: 2 } : {}),
      ...(change === 'channels' ? { audience: 'channels' as const } : {}),
      ...(change === 'agent-changed' ? { agent: 'claude' as const } : {})
    }
    testCore.setState({ agentProfiles: change === 'missing' ? {} : { [current.id]: current } })
    useWindow.setState({ draftProfileId: profile.id })
    openConversationDraft(TEST_HOST, from.configuration.projectPaths, null, from)
    expect(useWindow.getState()).toMatchObject({ draftProfileId: null, conversationDraftFrom: from, conversationDraftProjects: { paths: from.configuration.projectPaths } })
    expect(reusableAgentProfile(testCore.getState().agentProfiles, profile.id, 'codex')).toBeNull()
  })

  it('clears a pinned profile when opening an ordinary, project or issue draft', () => {
    testCore.setState({ agentProfiles: { [profile.id]: profile } })
    for (const projects of [undefined, ['/code/app']]) {
      openConversationDraft(TEST_HOST, undefined, null, null, profile.id)
      openConversationDraft(TEST_HOST, projects)
      expect(useWindow.getState().draftProfileId).toBeNull()
    }
    openConversationDraft(TEST_HOST, undefined, null, from)
    openConversationDraft(TEST_HOST, ['/code/issue'], { provider: 'github', instance: 'default', key: '1', title: 'Bug', url: 'https://example.com/1', source: 'GitHub' })
    expect(useWindow.getState()).toMatchObject({ draftProfileId: null, conversationDraftFrom: null })
  })

  it('remounts for every reuse even with the same profile, and when leaving a pinned draft', () => {
    const keys = [conversationDraftKey(profile.id, null), conversationDraftKey(profile.id, from), conversationDraftKey(profile.id, { ...from, key: 'another' })]
    expect(new Set(keys).size).toBe(3)
    expect(conversationDraftKey(null, null)).toBe('blank')
    expect(conversationDraftKey(null, from)).toBe('copied:')
    expect(conversationDraftKey(profile.id, from)).not.toBe(conversationDraftKey(null, from))
  })

  it('reuses accounts only for their own agent and never alongside a provider', () => {
    const account = { id: 'work', agent: 'codex' as const, label: 'Work', email: null, plan: null, signedIn: true, createdAt: 1 }
    const accounts = { accounts: [account], active: {}, autoSwitch: false }
    expect(reusableAgentAccount(accounts, 'codex', 'work', null)).toBe('work')
    expect(reusableAgentAccount(null, 'codex', 'work', null)).toBe('work')
    expect(reusableAgentAccount(accounts, 'claude', 'work', null)).toBeNull()
    expect(reusableAgentAccount(accounts, 'codex', 'removed', null)).toBeNull()
    expect(reusableAgentAccount(accounts, 'codex', 'work', 'provider')).toBeNull()
    expect(reusableAgentAccount(accounts, 'codex', null, null)).toBeNull()
  })

  it('clears copied settings when opening an ordinary draft or an investigation', () => {
    const from = { key: 'copied', title: 'Source', configuration: { agent: 'codex' as const, projectPaths: ['/code/app'], model: 'gpt-6', effort: 'high', permissionMode: 'plan' } }
    openConversationDraft(TEST_HOST, from.configuration.projectPaths, null, from)
    expect(useWindow.getState().conversationDraftFrom).toEqual(from)
    openConversationDraft(TEST_HOST)
    expect(useWindow.getState().conversationDraftFrom).toBeNull()
    openConversationDraft(TEST_HOST, from.configuration.projectPaths, null, from)
    openConversationDraft(TEST_HOST, ['/code/issue'], { provider: 'github', instance: 'default', key: '1', title: 'Bug', url: 'https://example.com/1', source: 'GitHub' })
    expect(useWindow.getState().conversationDraftFrom).toBeNull()
  })

  it('starts with the projects it was opened for, anew each time, and with none otherwise', () => {
    openConversationDraft(TEST_HOST, ['/code/antumi'])
    const first = useWindow.getState().conversationDraftProjects
    expect(useWindow.getState()).toMatchObject({ conversationDraft: true, conversationDraftProjects: { paths: ['/code/antumi'] } })
    openConversationDraft(TEST_HOST, ['/code/antumi'])
    expect(useWindow.getState().conversationDraftProjects).not.toBe(first)
    openConversationDraft(TEST_HOST)
    expect(useWindow.getState().conversationDraftProjects).toBeNull()
  })
})

describe('tasks starting', () => {
  it('marks a task while its start is under way, once however often it is asked', () => {
    seedTask('a')
    seedTask('b')
    setTaskStarting('a', true)
    setTaskStarting('a', true)
    setTaskStarting('b', true)
    expect(testCore.getState().startingTasks).toEqual(['a', 'b'])
    setTaskStarting('a', false)
    expect(testCore.getState().startingTasks).toEqual(['b'])
    setTaskStarting('b', false)
  })
})

describe('opening a task\'s chat while it starts', () => {
  beforeEach(() => { seedTask('task') })

  it('shows the chat at once, marked starting, and stays there once it has started', async () => {
    let finish: (value: unknown) => void = () => {}
    const started = openChatWhileStarting('task', () => new Promise((resolve) => { finish = resolve }))
    expect(testCore.getState()).toMatchObject({ startingTasks: ['task'] })
    expect(useWindow.getState()).toMatchObject({ selectedId: 'task', view: 'chat' })
    finish({ id: 'task' })
    expect(await started).toBe(true)
    expect(testCore.getState()).toMatchObject({ startingTasks: [] })
    expect(useWindow.getState()).toMatchObject({ view: 'chat' })
  })

  it('goes back to the details when the start fails', async () => {
    expect(await openChatWhileStarting('task', async () => null)).toBe(false)
    expect(testCore.getState()).toMatchObject({ startingTasks: [] })
    expect(useWindow.getState()).toMatchObject({ selectedId: 'task', view: 'detail' })
  })

  it('stays on the chat when a start fails for a task with an existing conversation, and returns to detail otherwise', async () => {
    const existing = { ...task, id: 'planned', status: 'pending' as const, conversationId: 'conv-1' }
    testCore.setState({ tasks: { [existing.id]: existing } })
    expect(await openChatWhileStarting(existing.id, async () => null)).toBe(false)
    expect(testCore.getState()).toMatchObject({ startingTasks: [] })
    expect(useWindow.getState()).toMatchObject({ selectedId: existing.id, view: 'chat' })

    const noChat = { ...task, id: 'running-no-chat', status: 'running' as const, conversationId: null }
    testCore.setState({ tasks: { [noChat.id]: noChat } })
    expect(await openChatWhileStarting(noChat.id, async () => null)).toBe(false)
    expect(testCore.getState()).toMatchObject({ startingTasks: [] })
    expect(useWindow.getState()).toMatchObject({ selectedId: noChat.id, view: 'detail' })
  })

  it('clears startingTasks and returns to details when the start callback throws for a task without a chat', async () => {
    await expect(openChatWhileStarting('task', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(testCore.getState()).toMatchObject({ startingTasks: [] })
    expect(useWindow.getState()).toMatchObject({ selectedId: 'task', view: 'detail' })
  })
})

describe('plugin pages', () => {
  const forum = PluginInfo.parse({
    id: 'dev.antumi.forum', version: '1.0.0', enabled: true, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' }, problem: null,
    pages: [{ id: 'forum', label: '论坛', translations: { en: { label: 'Forum' } }, entry: 'page/index.html' }]
  })

  it('opens a page over everything, leaving it on another choice and back to the chat it came from', () => {
    testCore.setState({ conversations: { chat }, plugins: [forum] })
    selectConversation(chat.id)
    toggleFilesPanel()
    useWindow.setState({ routinesOpen: true })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    expect(useWindow.getState()).toMatchObject({ section: 'plugin', pluginPage: { plugin: forum.id, page: 'forum' }, routinesOpen: false, overviewOpen: false, filesPanelOpen: false, selectedConversationId: chat.id })
    expect(filesContext(useWindow.getState(), testCore.getState())).toEqual({ key: 'page', scope: null })
    // Panel windows hear of it as the page it is.
    expect(PanelContext.safeParse(panelContext(useWindow.getState())).success).toBe(true)
    leavePluginPage()
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: chat.id, pluginPage: null })
  })

  it('is left by selecting a conversation, a task or the overview, and kept under settings', () => {
    testCore.setState({ conversations: { chat }, tasks: { [task.id]: task }, plugins: [forum] })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    setSettingsOpen(true)
    setSettingsOpen(false)
    expect(useWindow.getState().section).toBe('plugin')
    selectConversation(chat.id)
    expect(useWindow.getState().section).toBe('conversations')
    openPluginPage(TEST_HOST, forum.id, 'forum')
    selectTask(task.id)
    expect(useWindow.getState().section).toBe('tasks')
    openPluginPage(TEST_HOST, forum.id, 'forum')
    openOverview()
    expect(useWindow.getState()).toMatchObject({ section: 'tasks', overviewOpen: true })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    selectSquad(null)
    expect(useWindow.getState().section).toBe('squads')
  })

  it('closes the page when its plugin is disabled, uninstalled or no longer ships it', () => {
    testCore.setState({ plugins: [forum] })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    receivePlugins(TEST_HOST, [{ ...forum, version: '1.1.0' }])
    expect(testCore.getState()).toMatchObject({ plugins: [{ version: '1.1.0' }] })
    expect(useWindow.getState()).toMatchObject({ section: 'plugin' })
    receivePlugins(TEST_HOST, [{ ...forum, enabled: false }])
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', pluginPage: null })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    receivePlugins(TEST_HOST, [])
    expect(testCore.getState()).toMatchObject({ plugins: [] })
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', pluginPage: null })
    receivePlugins(TEST_HOST, [forum])
    openPluginPage(TEST_HOST, forum.id, 'forum')
    receivePlugins(TEST_HOST, [{ ...forum, pages: [] }])
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', pluginPage: null })
  })

  it('holds no list, rather than an empty one, when core cannot read its plugin records', () => {
    testCore.setState({ plugins: [forum] })
    receivePluginsState(TEST_HOST, {})
    expect(testCore.getState().plugins).toEqual([forum])
    receivePluginsState(TEST_HOST, { unreadable: { file: '/plugins/active.json', cause: 'broken', detail: 'bad' } })
    expect(testCore.getState()).toMatchObject({ plugins: null, pluginsState: { unreadable: { file: '/plugins/active.json' } } })
    testCore.setState({ pluginsState: null })
  })

  it('forgets a page gone while elsewhere without moving the user', () => {
    testCore.setState({ conversations: { chat }, plugins: [forum] })
    openPluginPage(TEST_HOST, forum.id, 'forum')
    selectConversation(chat.id)
    receivePlugins(TEST_HOST, [])
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', selectedConversationId: chat.id, pluginPage: null })
  })
})

describe('group chat presets', () => {
  const preset = DiscussionPreset.parse({
    id: '33333333-3333-4333-8333-333333333333',
    name: '架构评审团',
    description: '多模型评审',
    members: [
      { agent: 'claude', name: 'Security', role: 'Check security' },
      { agent: 'codex', name: 'Architect', role: 'Check design' }
    ],
    chair: 0,
    format: 'review',
    maxRounds: 3,
    anonymous: false,
    requirements: 'Focus on risks',
    createdAt: 1,
    updatedAt: 2
  })

  it('opens the group chat configs tab under Agents and clears competing overlays', () => {
    openOverview()
    setSettingsOpen(true)
    openDiscussionPresets()
    expect(useWindow.getState()).toMatchObject({
      section: 'squads',
      agentProfilesTab: 'discussions',
      overviewOpen: false,
      settingsOpen: false,
      selectedSquadId: null,
      squadDraft: false
    })
  })

  it('opens a fresh group chat draft per preset launch and clears preset state on ordinary/history/switch', () => {
    openDiscussionDraftPreset(TEST_HOST, preset)
    const firstKey = useWindow.getState().discussionDraftPreset?.key
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', conversationDraft: true, conversationDraftMode: 'group', discussionDraftFrom: null, discussionDraftPreset: { key: firstKey, preset } })
    expect(firstKey).toBeTruthy()

    openDiscussionDraftPreset(TEST_HOST, preset)
    expect(useWindow.getState().discussionDraftPreset?.key).not.toBe(firstKey)

    // Opening from Agents -> Group chat configs is a fresh draft and must clear previous draft projects.
    openConversationDraft(TEST_HOST, ['/code/previous'], {
      provider: 'github',
      instance: 'default',
      key: '99',
      title: 'Old issue',
      url: 'https://example.com/99',
      source: 'GitHub'
    })
    expect(useWindow.getState().conversationDraftProjects).toEqual({ paths: ['/code/previous'] })
    openDiscussionDraftPreset(TEST_HOST, preset)
    expect(useWindow.getState()).toMatchObject({ section: 'conversations', conversationDraft: true, conversationDraftMode: 'group', conversationDraftProjects: null, conversationDraftCarry: null, conversationDraftIssue: null, conversationDraftFrom: null, discussionDraftFrom: null, draftProfileId: null, discussionDraftPreset: { preset } })

    openConversationDraft(TEST_HOST, ['/code/previous'])
    openDiscussionDraft(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({
      conversationDraftMode: 'group',
      conversationDraftProjects: null,
      conversationDraftCarry: null,
      discussionDraftPreset: null
    })

    openDiscussionDraftPreset(TEST_HOST, preset)
    switchDraftMode('single', { text: 'Topic', projects: ['/p'], agent: 'claude', model: null })
    expect(useWindow.getState()).toMatchObject({ conversationDraftMode: 'single', discussionDraftPreset: null })

    openDiscussionDraftPreset(TEST_HOST, preset)
    openConversationDraft(TEST_HOST)
    expect(useWindow.getState()).toMatchObject({ conversationDraftMode: 'single', discussionDraftPreset: null })
  })

  it('tracks the target discussion for Save as config and clears it on close', () => {
    const group = Discussion.parse({
      id: '44444444-4444-4444-8444-444444444444',
      title: '评审记录',
      topic: '检查边界情况',
      projectPaths: ['/repo/app'],
      members: [
        { id: '55555555-5555-4555-8555-555555555551', agent: 'claude', model: null, effort: null, conversationId: '66666666-6666-4666-8666-666666666661', name: 'Security', role: 'Check security' },
        { id: '55555555-5555-4555-8555-555555555552', agent: 'codex', model: null, effort: null, conversationId: '66666666-6666-4666-8666-666666666662', name: 'Architect', role: 'Check design' }
      ],
      chairId: '55555555-5555-4555-8555-555555555551',
      format: 'review',
      maxRounds: 3,
      anonymous: false,
      state: 'done',
      step: null,
      round: 1,
      lastRound: 1,
      pinnedAt: null,
      archivedAt: null,
      createdAt: 1,
      updatedAt: 2
    })
    openSaveDiscussionPreset(group)
    expect(useWindow.getState().saveDiscussionPresetTarget).toEqual(group)
    closeSaveDiscussionPreset()
    expect(useWindow.getState().saveDiscussionPresetTarget).toBeNull()
  })

  it('batches marking conversations read into a single store update per host', () => {
    const ids = Array.from({ length: 100 }, (_, index) => `chat-${index}`)
    const conversations = Object.fromEntries([...ids, 'keep-unread'].map((id) => [id, { ...chat, id }]))
    const unseen = Object.fromEntries([...ids, 'keep-unread'].map((id) => [id, true as const]))
    testCore.setState({ conversations, unseen })

    let updates = 0
    const unsubscribe = testCore.subscribe(() => { updates += 1 })
    markConversationsRead(ids)
    unsubscribe()

    expect(updates).toBe(1)
    expect(testCore.getState().unseen).toEqual({ 'keep-unread': true })
  })
})
