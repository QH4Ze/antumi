import type {
  AgentAccounts, AgentCliStatus, AgentGroup, AgentKind, AgentProfile, AgentUsage, AutoInvestigationRun, Bookmark, BrowserStatus, ChatSettings, CodingRule, ComputerAwakeStatus, DevicesStatus, Conversation, ConversationRuleSnapshots, Discussion, DiscussionPreset, Environment, LoginNotice, LoginPrompt, McpServer, ModelProvider, PluginInfo, PluginNotification, PluginsState, PullRequestLink, QuotaAlert, Routine, RpcConnection, RpcResult, SavedChatCommand, ScheduledRun, SkillRepo, SourceDescriptor, SourceInbox, SourceProblem, SourceUpdateSummary, SourceWriteback, Squad, SquadRun, Task, Terminal, TerminalCommand, WorkFailureNotice
} from '@antumi/protocol'
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { AttentionSummaryMode } from './attention-summaries'

export type ConnectionState = 'waiting-for-core' | 'connecting' | 'connected'

// A sign-in this window started. The flow lives in core and ends if the connection drops.
export type LoginState = {
  provider: string
  instance: string
  name: string
  flowId: string
  prompt: { promptId: string; prompt: LoginPrompt } | null
  notices: LoginNotice[]
  // Set once core reports the flow finished.
  result: { account: string | null; problem: SourceProblem | null } | null
}

export type AgentMemoryList = RpcResult<'agentMemories.list'>

// What one core says, and what is under way with it. What the window shows is in window-store.
export type CoreState = {
  connection: ConnectionState
  // Why the last attempt to reach core failed; null once connected.
  connectionError: string | null
  rpc: RpcConnection | null
  // The latest of what this core announced (below too): a second core's must not take its place
  // before notifications.ts has told of it.
  quotaAlert: QuotaAlert | null
  // The last system notification a plugin asked for, told once by notifications.ts.
  pluginNotification: PluginNotification | null
  // New API provider quota alerts not yet seen in-app, one per provider and window, newest last
  // (agent quota stays visible in UsageBar). Core tells of each change once, so none may be dropped.
  providerQuotaAlerts: QuotaAlert[]
  workFailure: WorkFailureNotice | null
  // The failed conversation's last turn when workFailure arrived: a different one completing recovers it.
  workFailureAfterTurn: string | null
  // The latest automatic run core stopped because its issue changed, or whose question on the
  // issue went unanswered, to tell the user of.
  sourceRunStopped: AutoInvestigationRun | null
  tasks: Record<string, Task>
  conversations: Record<string, Conversation>
  // Conversations whose turn finished while the user was elsewhere, until they look. Here rather than
  // with the window's: they come and go with the conversations.
  unseen: Readonly<Record<string, true>>
  // Group chats as core keeps them; empty on a core without them.
  agentProfiles: Record<string, AgentProfile>
  agentProfilesUnavailable: boolean
  // The groups the Agents page files saved agents under, by name; empty on a core without them.
  agentGroups: AgentGroup[]
  // What each saved agent remembers, as core last listed it: asked for by whatever shows it (see
  // watchAgentMemories), so an agent nothing has shown yet has no entry here.
  agentMemories: Record<string, AgentMemoryList>
  // How many entries wait for the user in each agent's memory, for those with any; empty on a core
  // that does not count them.
  agentMemoryPending: Record<string, number>
  // Why core's latest listing of an agent's memory failed, for where it is shown to say and to ask
  // again; gone once one is asked for.
  agentMemoryProblems: Record<string, string>
  squads: Record<string, Squad>
  squadRuns: Record<string, SquadRun>
  discussions: Record<string, Discussion>
  discussionPresets: DiscussionPreset[]
  // The plugins core runs, as it last said; null until it does, or on a core without them.
  plugins: PluginInfo[] | null
  // What core says of them all together; null on a core that does not (feature plugin-state).
  pluginsState: PluginsState | null
  gitRevision: number
  // The hosted browser as core last reported it; null until core says, or on a core without one.
  browser: BrowserStatus | null
  awake: ComputerAwakeStatus | null
  // This computer's phone emulators (devices.ts); only the local host's is filled.
  devices: DevicesStatus | null
  // How chats run, as core keeps them; null until core says, or on a core without them.
  chatSettings: ChatSettings | null
  chatSettingsStatus: 'loading' | 'ready' | 'failed' | 'unsupported'
  // What core found of git and the agent CLIs; null until it says, or on a core that does not look.
  agentCli: Partial<Record<AgentKind, AgentCliStatus>>
  environment: Environment | null
  environmentLoadFailed: boolean
  // Tasks whose start this window is waiting on, by core as the tasks are: their chat shows that it is coming.
  startingTasks: readonly string[]
  // The routines as core keeps them, each with how many of its runs the user has yet to look at;
  // empty on a core without them.
  routines: Routine[]
  attentionSummaryMode: AttentionSummaryMode | null
  attentionSummaryLoading: boolean
  attentionSummaryError: string | null
  // What is scheduled to start later, open ones first in the order they go; empty from a core without.
  schedules: ScheduledRun[]
  // null until core answers usage.list; an older core without it leaves it null. Each agent's
  // active account's reading; accountUsage holds every account's.
  usage: Partial<Record<AgentKind, AgentUsage>> | null
  accountUsage: AgentUsage[]
  // The agents' accounts (Settings → 账号), on a core that keeps them.
  accounts: AgentAccounts | null
  // null until core answers sources.list.
  sources: SourceDescriptor[] | null
  sourceUpdates: Record<string, SourceUpdateSummary>
  // Writing back to a task's or conversation's issue, by target, as last loaded or told.
  sourceWriteback: Record<string, SourceWriteback>
  // Each task's pull requests (feature pull-requests), every repo's, as core last told.
  pullRequests: Record<string, PullRequestLink[]>
  inboxes: Record<string, SourceInbox>
  // Shells in the app's terminal panel, oldest first. The panel only hides them; they keep running.
  terminals: Terminal[]
  // Commands kept for the terminal panel, oldest first; empty from a core that keeps none.
  terminalCommands: TerminalCommand[]
  // Pages kept for the built-in browser, oldest first; empty from a core that keeps none.
  bookmarks: Bookmark[]
  // Bumped when core says the browser history changed, so what shows it asks again.
  browserHistoryVersion: number
  // The user's own chat commands, oldest first; empty from a core that keeps none.
  chatCommands: SavedChatCommand[]
  // Unified cross-agent coding rules, ordered by sortOrder; loaded lazily when enabled or opened in Settings.
  codingRules: CodingRule[]
  // Frozen stage rule snapshots & read-only native files per conversation, asked lazily when coding rules are on.
  conversationRuleSnapshots: Record<string, ConversationRuleSnapshots>
  // The skills repositories core installed; empty from a core without a library.
  skillRepos: SkillRepo[]
  // The user's MCP servers (Settings → MCP), on a core that keeps them.
  mcpServers: McpServer[]
  // The user's model providers (Settings → 模型服务商), on a core that keeps them.
  modelProviders: ModelProvider[]
  // Model provider ids currently running an on-demand New API quota refresh.
  refreshingProviderQuotas: string[]
  // Here though it shows as a dialog: the flow lives in core, and is dropped with the connection.
  login: LoginState | null
}

// One backend's store. Which backend it is, the registry knows (hosts.ts).
export type HostStore = UseBoundStore<StoreApi<CoreState>>

export const createHostStore = (): HostStore => create<CoreState>()(() => ({
  connection: 'connecting',
  connectionError: null,
  rpc: null,
  quotaAlert: null,
  pluginNotification: null,
  providerQuotaAlerts: [],
  workFailure: null,
  workFailureAfterTurn: null,
  sourceRunStopped: null,
  tasks: {},
  conversations: {},
  unseen: {},
  agentProfiles: {},
  agentProfilesUnavailable: false,
  agentGroups: [],
  agentMemories: {},
  agentMemoryPending: {},
  agentMemoryProblems: {},
  squads: {},
  squadRuns: {},
  discussions: {},
  discussionPresets: [],
  plugins: null,
  pluginsState: null,
  gitRevision: 0,
  browser: null,
  awake: null,
  devices: null,
  chatSettings: null,
  chatSettingsStatus: 'loading',
  agentCli: {},
  environment: null,
  environmentLoadFailed: false,
  startingTasks: [],
  attentionSummaryMode: null,
  attentionSummaryLoading: true,
  attentionSummaryError: null,
  schedules: [],
  routines: [],
  usage: null,
  accountUsage: [],
  accounts: null,
  sources: null,
  sourceUpdates: {},
  sourceWriteback: {},
  pullRequests: {},
  inboxes: {},
  terminals: [],
  terminalCommands: [],
  bookmarks: [],
  browserHistoryVersion: 0,
  chatCommands: [],
  codingRules: [],
  conversationRuleSnapshots: {},
  skillRepos: [],
  mcpServers: [],
  modelProviders: [],
  refreshingProviderQuotas: [],
  login: null
}))
