import type { MovedDiscussion, MovedPicks, MovedTask } from './host-change'
import { create } from 'zustand'
import type { AgentKind, ConversationConfiguration, Discussion, DiscussionFormat, DiscussionPreset, SourceTaskDraft, SourceUpdateTarget, SquadPlanRef, TaskSource } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import type { PanelKind } from '../../shared/panel-window'
import type { InspectorTab } from './components/Inspector'
import { closePanelWindow, focusPanelWindow, sendPanelCommand } from './desktop-bridge'
import type { FileScope } from './file-tabs'
import type { ChatEdit, InspectorFile } from './inspector-file'
import type { PluginPageRef } from './plugin-pages'
import { arrived, NO_AUTO_PANELS, toggledByUser, type Arrival, type AutoPanels } from './plugin-panel-when'
import type { SearchCategory } from './search-palette'
import { exclusivePanels } from './side-panels'
import type { TodoLocateTarget } from './todo-chat-locate'
import { isPluginPanel, openUtilityPanel, pluginPanelKind, visibleUtilityPanelOrder, type PluginPanelKind, type UtilityPanelKind, type UtilityPanelsOpen } from './utility-panel-order'

export type OverviewPane = 'now' | 'stats'
export type OverviewFolds = { todos: boolean }
export type RoutinesTab = 'routines' | 'schedules'

// What the right-hand pane shows for the selected task.
// terminal: a task's agent in a terminal · chat: a task started in the chat view, in its chat
export type TaskView = 'detail' | 'chat'
// plugin: a page a plugin ships (pluginPage), full size in the main pane.
export type Section = 'tasks' | 'conversations' | 'discussions' | 'squads' | 'plugin'

// What this window shows and how it is laid out, one for the window however many cores it talks to.
// What a core says is in core-store: a field belongs there if a second core would bring another one.
// The page the market was opened over (nonChatPage), and the dock and inspectors beside it.
type MarketLeft = { page: string | null; panels: UtilityPanelKind[]; inspectorOpen: boolean; conversationInspectorOpen: boolean }

export type WindowState = {
  section: Section
  selectedConversationId: string | null
  // The page a new conversation starts from while chats are the default (see ConversationDraft).
  conversationDraft: boolean
  agentProfilesTab: 'profiles' | 'squads' | 'discussions'
  selectedSquadId: string | null
  squadDraft: boolean
  selectedDiscussionId: string | null
  // The plugin page the plugin section shows, and the host whose plugin it is.
  pluginPage: (PluginPageRef & { host: HostKey }) | null
  taskMemberConversationId: string | null
  selectedId: string | null
  view: TaskView
  // The inspector beside a task's terminal or chat, kept open from one task to the next, on the
  // tab last shown; a chat task's plan tab shows taskInspectorPlan (an item key; null: the newest).
  inspectorOpen: boolean
  taskInspectorTab: InspectorTab
  // Whose pull request panel is to open (a task's or conversation's id), as from a notification.
  pullRequestWanted: string | null
  taskInspectorPlan: string | null
  // A conversation's, which the user opens, or a plan the agent proposes; on the tab last shown.
  conversationInspectorOpen: boolean
  conversationInspectorTab: InspectorTab
  // The delegation a card's 详情 named, picked out on the inspector's 委派 page; null for none.
  agentCallFocus: string | null
  // The plan its plan tab shows, by item key; null for the newest.
  conversationPlan: string | null
  inspectorFile: InspectorFile | null
  // A turn's edit a chat should bring into view; seq tells a repeat of the same one apart.
  chatReveal: (ChatEdit & { seq: number }) | null
  // A to-do item or group the inspector asked the chat to locate.
  chatTodoReveal: (TodoLocateTarget & { seq: number }) | null
  settingsOpen: boolean
  // Which settings section to show when settings open; null keeps the first.
  settingsSection: string | null
  settingsCodingRulesProject: { host: HostKey; path: string } | null
  // The source inbox takes the right-hand pane instead of a task.
  inboxOpen: boolean
  // The inbox tab last shown, as an inboxKey and the host it is on; the tabs appear once two sources are signed in.
  inboxTab: { host: HostKey; key: string } | null
  // Git keeps its selected checkout while the user navigates.
  gitPanelOpen: boolean
  gitMaximized: boolean
  gitLocation: { host: HostKey; project: string; workspace: string } | null
  // Worktrees open as a page over the current content.
  worktreesOpen: boolean
  // And the page of what runs later: its routines, or its reservations (预约).
  routinesOpen: boolean
  routinesTab: RoutinesTab
  // The host the routines' page was opened from, where a new one is made; null where nothing said.
  routinesHost: HostKey | null
  overviewOpen: boolean
  // The plugin market lies over whatever is open, which stays as it was for when it closes. Its own
  // layout, begun afresh each time: the menu as icons or with names, or nothing of the window but it.
  marketOpen: boolean
  marketMenuWide: boolean
  marketFocused: boolean
  // What was put away as it opened; null while it never has.
  marketLeft: MarketLeft | null
  // The getting-started guide stands in the overview's place until anything else is opened.
  guideOpen: boolean
  terminalPanelOpen: boolean
  terminalMaximized: boolean
  portsPanelOpen: boolean
  portsMaximized: boolean
  filesPanelOpen: boolean
  filesMaximized: boolean
  // This computer's phone emulators.
  devicesPanelOpen: boolean
  devicesMaximized: boolean
  // Folders the user picked in the files panel over what they look at, while they still look at it
  // (the context it was picked in); null to follow it.
  filesFolders: { host: HostKey; scope: FileScope; context: string } | null
  // The browser panel in the shared utility dock.
  browserPanelOpen: boolean
  browserMaximized: boolean
  // Panels showing in a window of their own, so the dock leaves them out.
  panelWindows: PanelKind[]
  // Whose panel each was moved out, kept once its window closed: what it hands back is that host's.
  panelWindowHosts: Partial<Record<PanelKind, HostKey>>
  // Top to bottom among the utility panels that are open; reopening one moves it to the end.
  utilityPanelOrder: UtilityPanelKind[]
  // Whose plugin each plugin panel shows: two hosts may have the same plugin.
  pluginPanelHosts: Partial<Record<PluginPanelKind, HostKey>>
  // The plugin panels Antumi showed by itself, and those the user put away (plugin-panel-when.ts).
  autoPanels: AutoPanels
  // The plugin panel shown alone in the dock, if one is.
  pluginPanelMaximized: PluginPanelKind | null
  activeTerminalId: string | null
  // The host the new-conversation page is to start on.
  conversationDraftHost: HostKey | null
  // Whether the new-conversation page starts one agent or a group chat.
  conversationDraftMode: DraftMode
  // What the page carries over when it switches between one agent and a group: what was written,
  // the projects, and the agent picked. A new object each time, so each switch applies.
  conversationDraftCarry: DraftCarry | null
  // The projects the new-conversation page was last asked to start with; a new object each time, so
  // asking again applies again.
  conversationDraftProjects: { paths: readonly string[] } | null
  // The inbox issue the new conversation is to look into; null for an ordinary one.
  conversationDraftIssue: DraftIssue | null
  // A fresh settings snapshot; its key also keeps this composer's input separate from other drafts.
  conversationDraftFrom: { key: string; title: string; configuration: ConversationConfiguration } | null
  // The saved agent the page starts with; null for none.
  draftProfileId: string | null
  // The group a new group chat copies, if any: a new object each time, so the page starts over.
  discussionDraftFrom: { discussion: Discussion } | null
  // The saved preset a new group chat starts from, if any: a new object each time, so the page starts over.
  discussionDraftPreset: { key: string; preset: DiscussionPreset } | null
  newTaskOpen: boolean
  newTaskHost: HostKey | null
  // What the new task dialog starts from when it opens on a task already begun, as the board's quick add hands over.
  newTaskDraft: NewTaskDraft | null
  taskLaunchId: string | null
  squadLaunch: boolean
  squadPlan: SquadPlanRef | null
  // Which page `overviewOpen` stands for: the overview itself, or the statistics.
  overviewView: OverviewPane
  overviewScroll: number
  // The conversation open in a dialog over the overview; it goes with the page.
  overviewChat: { id: string } | null
  // The one open in the overview's own window, as that window tells the main one; null for none.
  overviewWindowChat: string | null
  // The overview is in that window, and its page here only says so.
  overviewAway: boolean
  // The overview's folded panels the user has open, until the window closes.
  overviewFolds: OverviewFolds
  // The ⌘K search, open on this category; null while closed.
  search: SearchCategory | null
  // The agent whose usage card to open, asked from outside the status bar (a quota notification);
  // the status bar clears it once open.
  usageCardAgent: { host: HostKey; agent: AgentKind } | null
  // The existing group chat currently open in the Save as Config modal; null when closed.
  saveDiscussionPresetTarget: Discussion | null
  // The last failure to tell the user of, from whatever core: the window has one place to say it.
  error: string | null
  // The host last in front, which the bars go on speaking of while nothing is (front-host.ts).
  lastHost: HostKey | null
  // The host whose agents, routines, worktrees and settings the pages of those show.
  configurationHost: HostKey | null
  // The one the user last chose on one of them, over whichever they were opened on.
  configurationChoice: HostKey | null
}

export const useWindow = create<WindowState>()(() => ({
  section: 'tasks',
  selectedConversationId: null,
  conversationDraft: false,
  agentProfilesTab: 'profiles',
  selectedSquadId: null,
  squadDraft: false,
  selectedDiscussionId: null,
  pluginPage: null,
  taskMemberConversationId: null,
  selectedId: null,
  view: 'detail',
  inspectorOpen: false,
  taskInspectorTab: 'changes',
  pullRequestWanted: null,
  taskInspectorPlan: null,
  conversationInspectorOpen: false,
  conversationInspectorTab: 'changes',
  agentCallFocus: null,
  conversationPlan: null,
  inspectorFile: null,
  chatReveal: null,
  chatTodoReveal: null,
  settingsOpen: false,
  settingsSection: null,
  settingsCodingRulesProject: null,
  inboxOpen: false,
  inboxTab: null,
  gitPanelOpen: false,
  gitMaximized: false,
  gitLocation: null,
  worktreesOpen: false,
  routinesOpen: false,
  routinesTab: 'routines',
  routinesHost: null,
  overviewOpen: true,
  marketOpen: false,
  marketMenuWide: false,
  marketFocused: false,
  marketLeft: null,
  guideOpen: false,
  terminalPanelOpen: false,
  terminalMaximized: false,
  portsPanelOpen: false,
  portsMaximized: false,
  filesPanelOpen: false,
  filesMaximized: false,
  devicesPanelOpen: false,
  devicesMaximized: false,
  filesFolders: null,
  browserPanelOpen: false,
  browserMaximized: false,
  panelWindows: [],
  panelWindowHosts: {},
  utilityPanelOrder: [],
  pluginPanelHosts: {},
  autoPanels: NO_AUTO_PANELS,
  pluginPanelMaximized: null,
  activeTerminalId: null,
  conversationDraftHost: null,
  conversationDraftMode: 'single',
  conversationDraftCarry: null,
  conversationDraftProjects: null,
  conversationDraftIssue: null,
  conversationDraftFrom: null,
  draftProfileId: null,
  discussionDraftFrom: null,
  discussionDraftPreset: null,
  newTaskOpen: false,
  newTaskHost: null,
  newTaskDraft: null,
  taskLaunchId: null,
  squadLaunch: false,
  squadPlan: null,
  overviewView: 'now',
  overviewScroll: 0,
  overviewChat: null,
  overviewWindowChat: null,
  overviewAway: false,
  overviewFolds: { todos: false },
  search: null,
  usageCardAgent: null,
  saveDiscussionPresetTarget: null,
  error: null,
  lastHost: null,
  configurationHost: null,
  configurationChoice: null
}))

// --- Pages, and what is selected on them ---

// A page replacing the chat should get the whole workspace. Tools can still be opened there
// explicitly, for example the terminal while installing an agent from settings.
function nonChatPage(s: WindowState): string | null {
  if (s.settingsOpen) return 'settings'
  if (s.marketOpen) return 'market'
  if (s.overviewOpen) return 'overview'
  if (s.inboxOpen) return 'inbox'
  if (s.worktreesOpen) return 'worktrees'
  if (s.routinesOpen) return 'routines'
  if (s.section === 'squads') return 'agents'
  if (s.section === 'plugin') return 'plugin'
  if (s.section === 'discussions') return s.selectedDiscussionId ? null : 'discussions'
  if (s.section === 'conversations') return s.selectedConversationId || s.conversationDraft ? null : 'conversations'
  return s.selectedId && s.view === 'chat' ? null : s.selectedId ? 'task-detail' : 'tasks'
}

// One side of the room beside the content at a time: the terminal, ports or files panel, or an inspector.
useWindow.subscribe((next, previous) => {
  const page = nonChatPage(next)
  const left = previous.marketOpen && !next.marketOpen ? next.marketLeft : null
  if (left && left.page === page) {
    // One moved to a window of its own meanwhile stays there.
    const panels = left.panels.filter((kind) => !next.panelWindows.some((out) => out === kind))
    useWindow.setState({ ...utilityPanels(next, panels, false), inspectorOpen: left.inspectorOpen, conversationInspectorOpen: left.conversationInspectorOpen })
    return
  }
  if (page !== null && page !== nonChatPage(previous)) {
    useWindow.setState({ ...utilityPanels(next, [], false), inspectorOpen: false, conversationInspectorOpen: false, chatTodoReveal: null })
    return
  }
  const patch = exclusivePanels(next, previous)
  if (patch) useWindow.setState(patch)
})

// However the overview was left, no conversation is open over it any more.
useWindow.subscribe((s) => {
  if (s.overviewChat && !(s.overviewOpen && s.overviewView === 'now' && !s.settingsOpen && !s.marketOpen && !s.guideOpen)) closeOverviewChat()
})

export function setSettingsOpen(open: boolean, section: string | null = null, codingRulesProject: WindowState['settingsCodingRulesProject'] = null): void {
  useWindow.setState({ settingsOpen: open, settingsSection: section, settingsCodingRulesProject: codingRulesProject, ...(open && !useWindow.getState().marketOpen ? { overviewOpen: false } : {}) })
}

// The market over what is open now. Nothing selected or drafted is touched, so leaving it for the
// same page finds that as it was, with the panels beside it.
export function openMarket(): void {
  useWindow.setState((s) => s.marketOpen ? { settingsOpen: false } : {
    marketOpen: true, marketMenuWide: false, marketFocused: false, settingsOpen: false,
    marketLeft: {
      page: nonChatPage(s),
      // Those Antumi opened by itself come back by themselves.
      panels: visibleUtilityPanelOrder(s.utilityPanelOrder, openPanels(s)).filter((kind) => !isPluginPanel(kind) || !s.autoPanels.shown.includes(kind)),
      inspectorOpen: s.inspectorOpen, conversationInspectorOpen: s.conversationInspectorOpen
    }
  })
}

// Back to where it was opened from: the plugin settings, or the page under it.
export function closeMarket(): void {
  useWindow.setState((s) => ({ marketOpen: false, ...(s.marketLeft?.page === 'settings' ? { settingsOpen: true, settingsSection: 'plugins' } : {}) }))
}

// Filling the window puts away what stands beside it; a panel opened from there shows beside it again.
export function setMarketFocused(focused: boolean): void {
  useWindow.setState((s) => ({ marketFocused: focused, ...(focused ? utilityPanels(s, [], false) : {}) }))
}

const PAGES_CLOSED = { settingsOpen: false, marketOpen: false, worktreesOpen: false, routinesOpen: false, overviewOpen: false, inboxOpen: false } as const

export function selectSquad(id: string | null, draft = false): void {
  useWindow.setState({ section: 'squads', agentProfilesTab: 'squads', selectedSquadId: id, squadDraft: draft, ...PAGES_CLOSED })
}

export function openDiscussionPresets(): void {
  useWindow.setState({ section: 'squads', agentProfilesTab: 'discussions', selectedSquadId: null, squadDraft: false, ...PAGES_CLOSED })
}

// A plugin's page, full size in the main pane. Whatever else is selected stays so, for leaving it.
export function openPluginPage(host: HostKey, plugin: string, page: string): void {
  useWindow.setState({ section: 'plugin', pluginPage: { host, plugin, page }, ...PAGES_CLOSED })
}

// Back to the conversations, as they were before the page opened.
export function leavePluginPage(): void {
  useWindow.setState((s) => s.section === 'plugin' ? { section: 'conversations', pluginPage: null } : { pluginPage: null })
}

export function selectDiscussion(id: string | null): void {
  useWindow.setState({ selectedDiscussionId: id, section: 'discussions', conversationDraft: false, ...PAGES_CLOSED })
}

// The new page set to a group chat on `text`, with the members and projects of `from`, in `format`
// where one is asked for: going on from what a group chat produced.
export function openDiscussionDraftWith(host: HostKey, from: Discussion, text: string, format?: DiscussionFormat): void {
  openDiscussionDraft(host, from)
  useWindow.setState({ conversationDraftCarry: { text, projects: [...from.projectPaths], agent: null, model: null, ...(format ? { format } : {}) } })
}

// The new page, set to a group chat. from: a group whose members, projects and options it starts with.
export function openDiscussionDraft(host: HostKey, from?: Discussion): void {
  useWindow.setState({ selectedConversationId: null, selectedDiscussionId: null, section: 'conversations', conversationDraft: true, conversationDraftHost: host, conversationDraftMode: 'group', conversationDraftCarry: null, conversationDraftProjects: null, conversationDraftIssue: null, conversationDraftFrom: null, discussionDraftFrom: from ? { discussion: from } : null, discussionDraftPreset: null, draftProfileId: null, ...PAGES_CLOSED })
}

// Opens a fresh group chat draft prefilled from a saved config. Topic and projects stay per-session.
export function openDiscussionDraftPreset(host: HostKey, preset: DiscussionPreset): void {
  useWindow.setState({ selectedConversationId: null, selectedDiscussionId: null, section: 'conversations', conversationDraft: true, conversationDraftHost: host, conversationDraftMode: 'group', conversationDraftCarry: null, conversationDraftProjects: null, conversationDraftIssue: null, conversationDraftFrom: null, discussionDraftFrom: null, discussionDraftPreset: { key: crypto.randomUUID(), preset }, draftProfileId: null, ...PAGES_CLOSED })
}

export function setInboxTab(host: HostKey, key: string): void {
  useWindow.setState({ inboxTab: { host, key } })
}

export function setWorktreesOpen(open: boolean): void {
  useWindow.setState(open ? { worktreesOpen: true, routinesOpen: false, overviewOpen: false, inboxOpen: false, marketOpen: false, settingsOpen: false } : OVERVIEW)
}

// The reservations are a tab of the routines' page: what runs once, beside what runs again.
export function setSchedulesOpen(open: boolean, host?: HostKey): void {
  setRoutinesOpen(open, 'schedules', host)
}

// Without a tab, the page opens on the one it was left on. `host`: whose routines it is opened for.
export function setRoutinesOpen(open: boolean, tab?: RoutinesTab, host?: HostKey): void {
  if (!open) return openOverview()
  useWindow.setState((w) => ({ routinesOpen: true, routinesHost: host ?? (w.routinesOpen ? w.routinesHost : null), ...(tab ? { routinesTab: tab } : {}), worktreesOpen: false, overviewOpen: false, inboxOpen: false, marketOpen: false, settingsOpen: false }))
}

export function useSchedulesOpen(): boolean {
  return useWindow((s) => s.routinesOpen && !s.marketOpen && s.routinesTab === 'schedules')
}

export function closeConversationDraft(): void {
  openOverview()
}

// The overview has no close of its own: it is what every other page leaves behind when it closes,
// but a task, which goes back to the task board.
const OVERVIEW = {
  overviewOpen: true, overviewView: 'now', guideOpen: false, section: 'tasks', selectedId: null, selectedConversationId: null, conversationDraft: false,
  squadDraft: false, inboxOpen: false, worktreesOpen: false, routinesOpen: false, marketOpen: false, settingsOpen: false
} as const

export function openOverview(): void {
  useWindow.setState(OVERVIEW)
}

// The draft goes without its page having been asked to close: what lies over it stays in front, with
// the overview left behind where nothing else would be.
export function dropConversationDraft(): void {
  useWindow.setState((s) => s.section !== 'conversations' ? { conversationDraft: false } : {
    ...OVERVIEW,
    settingsOpen: s.settingsOpen,
    marketOpen: s.marketOpen,
    inboxOpen: s.inboxOpen,
    worktreesOpen: s.worktreesOpen,
    routinesOpen: s.routinesOpen,
    overviewOpen: !s.inboxOpen && !s.worktreesOpen && !s.routinesOpen
  })
}

export function openGuide(): void {
  useWindow.setState({ ...OVERVIEW, guideOpen: true })
}

// The statistics are a page of their own, kept as a view of the overview so every list of pages
// covers them.
export function openStats(): void {
  useWindow.setState({ ...OVERVIEW, overviewView: 'stats', overviewScroll: 0 })
}

export function useStatsOpen(): boolean {
  return useWindow((s) => s.overviewOpen && !s.marketOpen && !s.guideOpen && s.overviewView === 'stats')
}

// The task board stands where a task would: the tasks section with none open and no page over it.
export function useTaskBoardOpen(): boolean {
  return useWindow((s) => s.section === 'tasks' && s.selectedId === null && !s.inboxOpen && !s.worktreesOpen
    && !s.routinesOpen && !s.overviewOpen && !s.marketOpen && !s.settingsOpen)
}

// --- Inspectors ---

export function setTaskInspectorTab(tab: InspectorTab): void {
  useWindow.setState({ taskInspectorTab: tab })
}

export function showTaskChanges(): void {
  useWindow.setState({ inspectorOpen: true, taskInspectorTab: 'changes', inspectorFile: null })
}

export function showInspectorFile(kind: InspectorFile['kind'], id: string, project: string, file: string, edit: ChatEdit | null = null): void {
  useWindow.setState((s) => ({
    inspectorFile: { kind, id, project, file, revision: (s.inspectorFile?.revision ?? 0) + 1, edit },
    ...(kind === 'task'
      ? { inspectorOpen: true, taskInspectorTab: 'changes' as const }
      : { conversationInspectorOpen: true, conversationInspectorTab: 'changes' as const })
  }))
}

export function revealChatEdit(edit: ChatEdit): void {
  useWindow.setState((s) => ({ chatReveal: { ...edit, seq: (s.chatReveal?.seq ?? 0) + 1 } }))
}

export function clearChatTodoReveal(seq: number): void {
  useWindow.setState((s) => (s.chatTodoReveal?.seq === seq ? { chatTodoReveal: null } : {}))
}

export function clearInspectorFile(): void {
  useWindow.setState({ inspectorFile: null })
}

// One of a chat task's plans by item key, or null for its newest.
export function showTaskPlan(key: string | null): void {
  useWindow.setState({ inspectorOpen: true, taskInspectorTab: 'plan', taskInspectorPlan: key })
}

export function setInspectorOpen(open: boolean): void {
  useWindow.setState({ inspectorOpen: open })
}

export function setConversationInspectorOpen(open: boolean): void {
  useWindow.setState({ conversationInspectorOpen: open })
}

export function setConversationInspectorTab(tab: InspectorTab): void {
  useWindow.setState({ conversationInspectorTab: tab })
}

export function showConversationChanges(): void {
  useWindow.setState({ conversationInspectorOpen: true, conversationInspectorTab: 'changes', inspectorFile: null })
}

// One of the conversation's plans by item key, or null for its newest.
export function showConversationPlan(key: string | null): void {
  useWindow.setState({ conversationInspectorOpen: true, conversationInspectorTab: 'plan', conversationPlan: key })
}

export function showConversationRules(): void {
  useWindow.setState({ conversationInspectorOpen: true, conversationInspectorTab: 'rules' })
}

export function showTaskRules(): void {
  useWindow.setState({ inspectorOpen: true, taskInspectorTab: 'rules' })
}

export function showSourceUpdates(target: SourceUpdateTarget): void {
  useWindow.setState(target.kind === 'task'
    ? { inspectorOpen: true, taskInspectorTab: 'source' }
    : { conversationInspectorOpen: true, conversationInspectorTab: 'source' })
}

// --- The dock's panels ---

type UtilityPanelState = Pick<WindowState, 'utilityPanelOrder' | 'pluginPanelMaximized' | 'browserPanelOpen' | 'terminalPanelOpen' | 'portsPanelOpen' | 'filesPanelOpen' | 'browserMaximized' | 'terminalMaximized' | 'portsMaximized' | 'filesMaximized' | 'gitPanelOpen' | 'gitMaximized' | 'devicesPanelOpen' | 'devicesMaximized'>

// The browser, terminal and ports panels as the dock's order says, which is what decides: those in
// it are open, and a maximized one stays so only while it is, and only if asked to.
export function utilityPanels(s: WindowState, order: UtilityPanelKind[], keepMaximized: boolean): UtilityPanelState {
  const open = (panel: UtilityPanelKind) => order.includes(panel)
  return {
    utilityPanelOrder: order,
    pluginPanelMaximized: keepMaximized && s.pluginPanelMaximized !== null && open(s.pluginPanelMaximized) ? s.pluginPanelMaximized : null,
    browserPanelOpen: open('browser'),
    terminalPanelOpen: open('terminal'),
    portsPanelOpen: open('ports'),
    filesPanelOpen: open('files'),
    gitPanelOpen: open('git'),
    devicesPanelOpen: open('devices'),
    browserMaximized: keepMaximized && s.browserMaximized && open('browser'),
    terminalMaximized: keepMaximized && s.terminalMaximized && open('terminal'),
    portsMaximized: keepMaximized && s.portsMaximized && open('ports'),
    filesMaximized: keepMaximized && s.filesMaximized && open('files'),
    gitMaximized: keepMaximized && s.gitMaximized && open('git'),
    devicesMaximized: keepMaximized && s.devicesMaximized && open('devices')
  }
}

function openPanels(s: WindowState): UtilityPanelsOpen {
  return { browser: s.browserPanelOpen, terminal: s.terminalPanelOpen, ports: s.portsPanelOpen, files: s.filesPanelOpen, git: s.gitPanelOpen, devices: s.devicesPanelOpen }
}

export function maximizedUtilityPanel(s: WindowState): UtilityPanelKind | undefined {
  return s.pluginPanelMaximized && s.utilityPanelOrder.includes(s.pluginPanelMaximized)
    ? s.pluginPanelMaximized
    : s.browserPanelOpen && s.browserMaximized
    ? 'browser'
    : s.terminalPanelOpen && s.terminalMaximized
      ? 'terminal'
      : s.portsPanelOpen && s.portsMaximized
        ? 'ports'
        : s.filesPanelOpen && s.filesMaximized
          ? 'files'
          : s.gitPanelOpen && s.gitMaximized
            ? 'git'
            : s.devicesPanelOpen && s.devicesMaximized
              ? 'devices'
              : undefined
}

// One panel brought up: below what is open, the top one going past two, and no other left
// maximized over it. Nothing changes for one already up.
export function shownUtilityPanel(s: WindowState, panel: UtilityPanelKind): Partial<UtilityPanelState> {
  if (isPluginPanel(panel) ? s.utilityPanelOrder.includes(panel) : openPanels(s)[panel]) return {}
  return utilityPanels(s, openUtilityPanel(s.utilityPanelOrder, openPanels(s), panel), false)
}

export function hiddenUtilityPanel(s: WindowState, panel: UtilityPanelKind): UtilityPanelState {
  return utilityPanels(s, visibleUtilityPanelOrder(s.utilityPanelOrder, openPanels(s)).filter((each) => each !== panel), true)
}

export function panelIsOut(kind: PanelKind): boolean {
  return useWindow.getState().panelWindows.includes(kind)
}

// Opens the browser panel on a conversation's tab: the one it has, or the one about to appear.
export function showBrowserPanel(conversationId: string | null): void {
  if (panelIsOut('browser')) {
    focusPanelWindow('browser')
    if (conversationId) sendPanelCommand('browser', { type: 'focus-conversation', conversationId })
    return
  }
  useWindow.setState((s) => shownUtilityPanel(s, 'browser'))
}

export function selectTerminal(id: string): void {
  useWindow.setState({ activeTerminalId: id })
}

// Brings up the panel on one terminal, as an agent's tool card does for the command it started.
export function showTerminal(id: string): void {
  if (panelIsOut('terminal')) {
    focusPanelWindow('terminal')
    sendPanelCommand('terminal', { type: 'select-terminal', id })
    return
  }
  useWindow.setState((s) => ({ activeTerminalId: id, ...shownUtilityPanel(s, 'terminal') }))
}

function pluginPanelOpen(s: WindowState, host: HostKey, kind: PluginPanelKind): boolean {
  return s.utilityPanelOrder.includes(kind) && s.pluginPanelHosts[kind] === host
}

// A plugin's panel (a view with slot 'panel'): open or put away, as a built-in one is.
export function togglePluginPanel(host: HostKey, plugin: string, view: string): void {
  const kind = pluginPanelKind(plugin, view)
  useWindow.setState((s) => pluginPanelOpen(s, host, kind)
    ? { ...hiddenUtilityPanel(s, kind), autoPanels: toggledByUser(s.autoPanels, kind, false) }
    : { ...shownUtilityPanel(s, kind), pluginPanelHosts: { ...s.pluginPanelHosts, [kind]: host }, autoPanels: toggledByUser(s.autoPanels, kind, true) })
}

// The user came to a task or conversation, or left one: the panels that show by themselves follow.
export function arrivePluginPanels(host: HostKey | null, arrival: Arrival): void {
  useWindow.setState((s) => {
    const order = visibleUtilityPanelOrder(s.utilityPanelOrder, openPanels(s))
    const { autoPanels, open, close } = arrived(s.autoPanels, arrival, { order, maximized: maximizedUtilityPanel(s), inspectorOpen: s.section === 'tasks' ? s.inspectorOpen : s.conversationInspectorOpen })
    // One left open from another host's task shows this host's plugin from here on.
    const pluginPanelHosts = { ...s.pluginPanelHosts }
    if (host !== null) for (const kind of autoPanels.shown) pluginPanelHosts[kind] = host
    return {
      autoPanels, pluginPanelHosts,
      ...(open.length + close.length > 0 ? utilityPanels(s, [...order.filter((kind) => !isPluginPanel(kind) || !close.includes(kind)), ...open], true) : {})
    }
  })
}

export function setPluginPanelMaximized(kind: PluginPanelKind, maximized: boolean): void {
  useWindow.setState((s) => (maximized && s.utilityPanelOrder.includes(kind) ? { pluginPanelMaximized: kind } : s.pluginPanelMaximized === kind ? { pluginPanelMaximized: null } : {}))
}

export function togglePortsPanel(): void {
  useWindow.setState((s) => (s.portsPanelOpen ? hiddenUtilityPanel(s, 'ports') : shownUtilityPanel(s, 'ports')))
}

export function setPortsMaximized(maximized: boolean): void {
  useWindow.setState({ portsMaximized: maximized, ...(maximized ? { gitMaximized: false, terminalMaximized: false, browserMaximized: false, filesMaximized: false, devicesMaximized: false } : {}) })
}

export function setTerminalMaximized(maximized: boolean): void {
  useWindow.setState({ terminalMaximized: maximized, ...(maximized ? { gitMaximized: false, browserMaximized: false, portsMaximized: false, filesMaximized: false, devicesMaximized: false } : {}) })
}

export function toggleBrowserPanel(): void {
  if (panelIsOut('browser')) {
    closePanelWindow('browser')
    return
  }
  useWindow.setState((s) => (s.browserPanelOpen ? hiddenUtilityPanel(s, 'browser') : shownUtilityPanel(s, 'browser')))
}

export function setBrowserMaximized(maximized: boolean): void {
  useWindow.setState({ browserMaximized: maximized, ...(maximized ? { gitMaximized: false, terminalMaximized: false, portsMaximized: false, filesMaximized: false, devicesMaximized: false } : {}) })
}

export function setFilesMaximized(maximized: boolean): void {
  useWindow.setState({ filesMaximized: maximized, ...(maximized ? { gitMaximized: false, terminalMaximized: false, portsMaximized: false, browserMaximized: false } : {}) })
}

export function toggleFilesPanel(): void {
  if (panelIsOut('files')) {
    closePanelWindow('files')
    return
  }
  useWindow.setState((s) => (s.filesPanelOpen ? hiddenUtilityPanel(s, 'files') : shownUtilityPanel(s, 'files')))
}

export function openGit(host: HostKey, workspace?: string): void {
  if (workspace) setGitLocation(host, workspace, workspace)
  if (panelIsOut('git')) {
    if (workspace) sendPanelCommand('git', { type: 'show-git', location: { project: workspace, workspace }, host })
    focusPanelWindow('git')
    return
  }
  useWindow.setState((s) => shownUtilityPanel(s, 'git'))
}

export function toggleGitPanel(): void {
  if (panelIsOut('git')) {
    closePanelWindow('git')
    return
  }
  useWindow.setState((s) => s.gitPanelOpen ? hiddenUtilityPanel(s, 'git') : shownUtilityPanel(s, 'git'))
}

export function setGitMaximized(maximized: boolean): void {
  useWindow.setState({ gitMaximized: maximized, ...(maximized ? { terminalMaximized: false, portsMaximized: false, browserMaximized: false, filesMaximized: false, devicesMaximized: false } : {}) })
}

export function toggleDevicesPanel(): void {
  useWindow.setState((s) => (s.devicesPanelOpen ? hiddenUtilityPanel(s, 'devices') : shownUtilityPanel(s, 'devices')))
}

export function setDevicesMaximized(maximized: boolean): void {
  useWindow.setState({ devicesMaximized: maximized, ...(maximized ? { gitMaximized: false, terminalMaximized: false, portsMaximized: false, browserMaximized: false, filesMaximized: false } : {}) })
}

export function setGitLocation(host: HostKey, project: string, workspace: string): void {
  useWindow.setState({ gitLocation: { host, project, workspace } })
}

// --- The new-conversation page ---

// An issue as the new-conversation page shows it: which inbox it is in, and what to call it.
export type DraftIssue = { provider: string; instance: string; key: string; title: string; url: string; source: string }

export type DraftMode = 'single' | 'group'
// format: the group chat format the page is to start set to, where one is asked for.
export type DraftCarry = { text: string; projects: readonly string[]; agent: AgentKind | null; modelProvider?: string | null; model: string | null; format?: DiscussionFormat; productHelp?: true; checkout?: { branch: string | null; worktree: boolean }; moved?: MovedPicks; movedGroup?: MovedDiscussion }

// The new page switching between one agent and a group chat, taking along what was written.
export function switchDraftMode(mode: DraftMode, carry: DraftCarry): void {
  const previous = useWindow.getState().conversationDraftCarry
  const checkout = mode === 'group' ? carry.checkout
    : previous?.projects[0] && previous.projects[0] === carry.projects[0] ? previous.checkout : undefined
  useWindow.setState({
    conversationDraftMode: mode,
    conversationDraftCarry: { ...carry, projects: [...carry.projects], ...(checkout ? { checkout } : {}) },
    conversationDraftProjects: null, discussionDraftFrom: null, discussionDraftPreset: null
  })
}

export function conversationDraftKey(draftProfileId: string | null, from: WindowState['conversationDraftFrom']): string {
  return from ? `${from.key}:${draftProfileId ?? ''}` : draftProfileId ?? 'blank'
}

// --- Dialogs, search, the overview and messages ---

export type NewTaskDraft = { title: string; details?: string; repos: readonly string[]; agent: AgentKind | null; squadId?: string | null; profileId?: string | null; sourceDraft?: { conversationId: string; source: TaskSource; draft: SourceTaskDraft }; moved?: MovedTask }

export function openNewTask(host: HostKey | null, draft: NewTaskDraft | null = null): void {
  useWindow.setState({ newTaskOpen: true, newTaskHost: host, newTaskDraft: draft })
}

export function closeNewTask(): void {
  useWindow.setState({ newTaskOpen: false, newTaskHost: null, newTaskDraft: null })
}

export function openSearch(category: SearchCategory = 'all'): void {
  useWindow.setState({ search: category })
}

export function closeSearch(): void {
  useWindow.setState({ search: null })
}

export function setOverviewFold(fold: keyof OverviewFolds, open: boolean): void {
  useWindow.setState((s) => s.overviewFolds[fold] === open ? s : { overviewFolds: { ...s.overviewFolds, [fold]: open } })
}

export function closeOverviewChat(): void {
  useWindow.setState({ overviewChat: null })
}

export function setOverviewScroll(scroll: number): void {
  useWindow.setState({ overviewScroll: scroll })
}

export function openSaveDiscussionPreset(discussion: Discussion): void {
  useWindow.setState({ saveDiscussionPresetTarget: discussion })
}

export function closeSaveDiscussionPreset(): void {
  useWindow.setState({ saveDiscussionPresetTarget: null })
}

export function openUsageCard(host: HostKey, agent: AgentKind): void {
  useWindow.setState({ usageCardAgent: { host, agent } })
}

export function usageCardOpened(): void {
  useWindow.setState({ usageCardAgent: null })
}

export function showError(message: string): void {
  useWindow.setState({ error: message })
}

export function dismissError(): void {
  useWindow.setState({ error: null })
}
