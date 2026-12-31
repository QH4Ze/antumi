import type { AgentProfile, AutoInvestigationInfo, WorkbuddyPlugin } from '@antumi/protocol'
import { mergeCliStatuses } from './agent-cli-state'
import { getLanguage, t } from './i18n'
import { chatImageLimit, accountsSupported, activeAccount, agentDescriptor, forChannels, isHelper, sourceRunStop, usageAccount, type AccountCheckin, type AccountCheckinClaim, type AccountCredits, type AccountKey, type AgentAccount, type AgentAccounts } from '@antumi/protocol'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { HostKey } from '../../shared/backend-location'
import { shallow } from 'zustand/shallow'
import { onHost } from './host-links'
import { hostPlace } from './host-place'
import { inOrder } from './merged-hosts'
import { subscribeCores, useCore, useHostKey, useHosts, useWindowAndCore, useWorkedOut } from './host-scope'
import { coreOf, hostKeys, hostOf, isOthers, onIdsFreed } from './hosts'
import type { AgentMemoryList, CoreState, LoginState } from './host-store'
import {
  RpcError,
  RPC_ERROR,
  conversationFinished,
  USAGE_WINDOW_KINDS,
  connectRpc,
  CoreEndpoint,
  PLUGIN_BADGES_READ,
  PLUGIN_CHECKINS_READ,
  PLUGIN_PAGE_BADGES_READ,
  PLUGIN_QUOTAS_READ,
  PLUGIN_CHAT_CARDS_READ,
  PLUGIN_NOTIFICATIONS_READ,
  PLUGIN_PAGE_EVENTS_READ,
  PLUGIN_VIEWS_READ,
  type PluginBadgesChange,
  type PluginPageBadgesChange,
  type AgentKind,
  type AgentProxyStatus,
  type AgentProxyTestResult,
  type AgentUsage,
  type QuotaAlert,
  type ResetCreditOutcome,
  type RpcConnection,
  type Routine,
  type RpcParams,
  type RpcResult,
  type SourceDescriptor,
  type SourceUpdateSummary,
  type Task,
  type Terminal,
  type TerminalCommand,
  type BookmarkFields,
  type BookmarkImport,
  type CodingRule,
  type CodingRulesPreview,
  type ConversationRuleSnapshots,
  type SavedChatCommand,
  type ModelProvider,
  type Conversation,
  type ComputerAwakeStatus,
  type ChatSettings,
  type Environment,
  type ScheduledRun,
  type Discussion,
  type DiscussionPreset,
  type AgentGroup,
  type Squad,
  type SquadRun,
  type PullRequestLink,
  type PluginInfo,
  type PluginsState,
  CONFIG_TRANSFER_LEGACY_FILE_BYTES,
  type ConfigTransferBundle,
  type ConfigTransferCategory,
  type ConfigTransferImportRequest,
  type ConfigTransferImportResult,
  type ConfigTransferPathMapping,
  type ConfigTransferPreview
} from '@antumi/protocol'
import { findPluginPage } from './plugin-pages'
import { forgetBadges, receiveBadges, receiveBadgesChange } from './plugin-badges'
import { PLUGIN_PAGE_BADGES_FEATURE, forgetPageBadges, receivePageBadges, receivePageBadgesChange } from './plugin-page-badges'
import { PLUGIN_CHECKINS_FEATURE, receivePluginCheckins } from './plugin-checkins'
import { PLUGIN_QUOTAS_FEATURE, receivePluginQuotas } from './plugin-quotas'
import { emitPluginPageEvents } from './plugin-page-event-bus'
import { emitPluginViewChanged } from './plugin-view-events'
import { followPluginLanguage } from './plugin-language'
import { withoutGonePluginPanels } from './plugin-view-surfaces'
import { isPluginPanel } from './utility-panel-order'
import { forgetPluginPageFiles } from './plugin-page-files'
import { followPluginPalette, syncPluginLooks } from './plugin-looks'
import { receiveChatDelta, receiveChatItems } from './chat-state'
import { forgetDiffCommentDrafts } from './diff-comment-drafts'
import { EMPTY_DISCUSSION_DRAFT, saveDiscussionComposerDraft } from './discussion-composer-drafts'
import { forgetDiscussionPosts, receiveDiscussionPosts } from './discussions'
import { fileScopeKey, forgetFileTabs, type FileScope } from './file-tabs'
import { learnHostId, placeHost, setHostPreference, useHostPreferences } from './host-preferences'
import { usePreferences } from './preferences'
import { removeSidebarItem } from './sidebar-order'
import { closePane, panesAfterSelect, panesBeside, restorePanes, shownPanes, splitPanesOf, type SplitPanes } from './conversation-split'
import { activeInboxes, inboxKey } from './source-inboxes'
import { expiredQuestion } from './source-run-stop'
import { reworkNotice } from './source-automation'
import { focusBrowserTab, receiveBrowserTabs } from './browser-state'
import { followsDevices, receiveDevices } from './devices'
import type { TodoLocateTarget } from './todo-chat-locate'
import { resolveCoreEndpoint, rpcTarget } from './core-endpoint'
import { connectionFailure } from './connection-failure'
import { agentLabel, reasonText } from './labels'
import { accountName } from './agent-accounts'
import { askProjectTrust } from './project-trust'
import { receiveTodos } from './conversation-todos'
import { asOffered, closePanelWindow, focusPanelWindow, sendPanelCommand } from './desktop-bridge'
import { byUrgency, actionableItems, type ActionableItem } from './attention'
import { mergeOverviews, overview, type HostRow, type Overview } from './overview'
import { attentionSummaryMode, fetchAttentionSummaries, fetchMemberSummaries, keepMembers, membersComeLater, replaceMembers, replaySummaryChanges } from './attention-summaries'
import { lastTurnKey, workFailureRecovered } from './pet-dismissed-failures'
import {
  closeOverviewChat, closeSaveDiscussionPreset, hiddenUtilityPanel, leavePluginPage, openOverview, panelIsOut, selectDiscussion, showError, showTaskChanges,
  showTerminal, shownUtilityPanel, useWindow, utilityPanels, type DraftCarry, type DraftIssue, type TaskView, type WindowState
} from './window-store'

export { useCore, useHostKey, useWindowAndCore } from './host-scope'
export type { AgentMemoryList, CoreState } from './host-store'

// --- Calling core ---

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = record
  return rest
}

// Runs an RPC action on a host and turns a rejection into a visible, localized message. No host (an
// id none has: hostOf) is one that is not connected.
export async function perform<T>(host: HostKey | null, action: (rpc: RpcConnection) => Promise<T>, onError = (message: string) => showError(onHost(host, message))): Promise<T | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) {
    onError(t('coreStore.notConnectedToAntumiCore'))
    return null
  }
  try {
    return await withProjectTrust(host, rpc, action)
  } catch (error) {
    if (error === DECLINED) return null
    const message =
      error instanceof RpcError && error.reason
        ? reasonText(error.reason, error.message)
        : error instanceof Error
          ? error.message
          : String(error)
    onError(message)
    return null
  }
}

export type Perform = <T>(action: (rpc: RpcConnection) => Promise<T>, onError?: (message: string) => void) => Promise<T | null>

// perform on the host the component belongs to.
export function usePerform(): Perform {
  const host = useHostKey()
  return useCallback((action, onError) => perform(host, action, onError), [host])
}

export const DECLINED = Symbol('declined')

// A start or submit refused until the user allows a project's setup and check is asked about and
// tried again; each project is asked at most once. Declining ends it without an error (DECLINED).
export async function withProjectTrust<T>(host: HostKey | null, rpc: RpcConnection, action: (rpc: RpcConnection) => Promise<T>, skip?: () => Promise<T>): Promise<T> {
  const asked = new Set<string>()
  for (;;) {
    try {
      return await action(rpc)
    } catch (error) {
      if (!(error instanceof RpcError) || error.reason !== 'project-config-untrusted' || asked.has(error.message)) throw error
      asked.add(error.message)
      const info = await rpc.call('projects.config', { path: error.message })
      if (!info) throw error
      if (!info.trusted) {
        const answer = await askProjectTrust(host, info, Boolean(skip))
        if (answer === 'skip' && skip) return skip()
        if (answer !== true) throw DECLINED
        await rpc.call('projects.trustConfig', { path: info.path, hash: info.hash })
      }
    }
  }
}

// --- What core can do, and what components read of it ---

// A new terminal starts in the folder of whatever the user is looking at: a task's worktree, a
// conversation's project. Core falls back to home.
function contextFolder(w: WindowState, s: CoreState): string | undefined {
  if (w.section === 'plugin') return undefined
  if (w.section === 'discussions') return (w.selectedDiscussionId ? s.discussions[w.selectedDiscussionId] : undefined)?.projectPaths[0]
  if (w.section === 'conversations') {
    const conversation = w.selectedConversationId ? s.conversations[w.selectedConversationId] : undefined
    return conversation && !conversation.managedWorkspace ? conversation.workspacePath : undefined
  }
  const repo = (w.selectedId ? s.tasks[w.selectedId] : undefined)?.repos[0]
  return repo ? repo.worktreePath ?? repo.path : undefined
}

// What the user is looking at, which the files panel follows: a key that changes when they look
// elsewhere, and the folders it has, null where it has none (a page, or nothing selected).
export function filesContext(w: WindowState, s: Pick<CoreState, 'tasks' | 'conversations' | 'discussions'>): { key: string; scope: FileScope | null } {
  if (w.settingsOpen || w.marketOpen || w.overviewOpen || w.inboxOpen || w.worktreesOpen || w.routinesOpen || w.section === 'plugin') return { key: 'page', scope: null }
  if (w.section === 'discussions') {
    const discussion = w.selectedDiscussionId ? s.discussions[w.selectedDiscussionId] : undefined
    return { key: `discussion:${w.selectedDiscussionId ?? ''}`, scope: discussion?.projectPaths.length ? { conversationId: null, roots: discussion.projectPaths } : null }
  }
  if (w.section === 'conversations') {
    const conversation = w.selectedConversationId ? s.conversations[w.selectedConversationId] : undefined
    return { key: `conversation:${w.selectedConversationId ?? ''}`, scope: conversation ? { conversationId: conversation.id, roots: conversation.projectPaths } : null }
  }
  const task = w.selectedId ? s.tasks[w.selectedId] : undefined
  const conversation = task?.conversationId ? s.conversations[task.conversationId] : undefined
  const scope: FileScope | null = conversation ? { conversationId: conversation.id, roots: conversation.projectPaths }
    : task?.repos.length ? { conversationId: null, roots: task.repos.map((repo) => repo.worktreePath ?? repo.path) } : null
  return { key: `task:${w.selectedId ?? ''}`, scope }
}

// The folders the files panel shows: the ones the user picked while they look at the same thing,
// else those of what they look at.
export function filesScope(w: WindowState, s: Pick<CoreState, 'tasks' | 'conversations' | 'discussions'>, host: HostKey): FileScope | null {
  const context = filesContext(w, s)
  return w.filesFolders?.host === host && w.filesFolders.context === context.key ? w.filesFolders.scope : context.scope
}

// A scope as two plain values, so components re-render only when it changes.
function useScope(select: (w: WindowState, s: CoreState) => FileScope | null): FileScope | null {
  const conversationId = useWindowAndCore((w, s) => select(w, s)?.conversationId ?? null)
  const roots = useWindowAndCore((w, s) => select(w, s)?.roots.join('\0') ?? null)
  return useMemo(() => roots === null ? null : { conversationId, roots: roots ? roots.split('\0') : [] }, [conversationId, roots])
}

export function useFilesScope(): FileScope | null {
  const host = useHostKey()
  return useScope((w, s) => filesScope(w, s, host))
}

export function useFilesContextScope(): FileScope | null {
  return useScope((w, s) => filesContext(w, s).scope)
}

function savedPanes(): SplitPanes | null {
  return splitPanesOf(usePreferences.getState().splitPanes)
}

function setSplitPanes(panes: SplitPanes | null): void {
  const saved = usePreferences.getState().splitPanes
  if (panes ? saved[0] !== panes[0] || saved[1] !== panes[1] : saved.length > 0) usePreferences.setState({ splitPanes: panes ? [...panes] : [] })
}

// The two conversations side by side while one of them is in front; otherwise null.
export function useSplitPanes(): SplitPanes | null {
  const saved = usePreferences((p) => p.splitPanes)
  const current = useWindow((w) => (w.section === 'conversations' ? w.selectedConversationId : null))
  const listed = useCallback(() => saved.every((id) => coreOf(hostOf(id)).getState().conversations[id]), [saved])
  const exists = useSyncExternalStore(subscribeCores, listed, listed)
  const panes = useMemo(() => splitPanesOf(saved), [saved, getLanguage()])
  return exists ? shownPanes(panes, current) : null
}

function visiblePanes(w: WindowState): SplitPanes | null {
  return w.section === 'conversations' ? shownPanes(savedPanes(), w.selectedConversationId) : null
}

// Conversations currently open in front of the user inside the main window (including split panes
// and an active task's chat or inspected squad member chat). Empty while a full-pane view covers them.
export function visibleConversationIds(
  w: Pick<
    WindowState,
    | 'section'
    | 'selectedConversationId'
    | 'selectedId'
    | 'view'
    | 'taskMemberConversationId'
    | 'settingsOpen'
    | 'marketOpen'
    | 'worktreesOpen'
    | 'routinesOpen'
    | 'overviewOpen'
    | 'inboxOpen'
    | 'conversationDraft'
  >,
  s: Pick<CoreState, 'tasks' | 'conversations'>,
  splitPanes?: readonly string[]
): ReadonlySet<string> {
  const ids = new Set<string>()
  if (w.settingsOpen || w.marketOpen || w.worktreesOpen || w.routinesOpen || w.overviewOpen || w.inboxOpen) return ids
  if (w.section === 'conversations') {
    if (w.conversationDraft) return ids
    if (w.selectedConversationId) ids.add(w.selectedConversationId)
    const panes = shownPanes(splitPanes !== undefined ? splitPanesOf(splitPanes) : savedPanes(), w.selectedConversationId)
    if (panes) {
      for (const id of panes) if (s.conversations[id]) ids.add(id)
    }
  } else if (w.section === 'tasks' && w.view === 'chat' && w.selectedId !== null) {
    const task = s.tasks[w.selectedId]
    if (w.taskMemberConversationId) {
      if (s.conversations[w.taskMemberConversationId]) ids.add(w.taskMemberConversationId)
    } else if (task?.conversationId) {
      ids.add(task.conversationId)
    } else {
      const owned = Object.values(s.conversations).find((c) => c.taskId === w.selectedId && !isHelper(c))
      if (owned) ids.add(owned.id)
    }
  }
  return ids
}

export function reusableAgentProfile(profiles: Readonly<Record<string, AgentProfile>>, profileId: string | null | undefined, agent?: AgentKind): AgentProfile | null {
  const profile = profileId ? profiles[profileId] : null
  return profile && profile.archivedAt === null && !forChannels(profile) && (!agent || profile.agent === agent) ? profile : null
}

export function reusableAgentAccount(accounts: AgentAccounts | null, agent: AgentKind, account: string | null | undefined, modelProvider: string | null | undefined): string | null {
  if (!account || modelProvider) return null
  if (accounts && !accounts.accounts.some((each) => each.agent === agent && each.id === account)) return null
  return account
}

export function useSourceInvestigateSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('source-investigate') ?? false)
}

export function usePluginPagesSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('plugin-pages') ?? false)
}

export function useSquadsSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('squads') ?? false)
}

// Whether core runs group chats (discussions.*).
export function useDiscussionsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussions') ?? false)
}

// A core that keeps what was done to an agent's memory and undoes it (agentMemories.history).
export function useAgentMemoryHistorySupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-memory-history') ?? false)
}

// Whether core files saved agents under groups (agentGroups.*).
export function useAgentGroupsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-groups') ?? false)
}

// Whether core saves and lists reusable group chat configs (discussionPresets.*).
export function useDiscussionPresetsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-presets') ?? false)
}

// Whether core runs group chats as other than a round table: a review (Discussion.format).
export function useDiscussionFormatsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-formats') ?? false)
}

// Whether core runs a free group chat (Discussion.format free).
export function useDiscussionFreeSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-free') ?? false)
}

// A core that lets members join and leave a group chat midway, and one that changes its projects.
export function useDiscussionMembersSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-members') ?? false)
}

export function useDiscussionProjectsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-projects') ?? false)
}

// A core that lets a group chat begun without projects bind its first ones.
export function useDiscussionProjectBindSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-project-bind') ?? false)
}

export function useDiscussionRequirementsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-requirements') ?? false)
}

export function useDiscussionModelProvidersSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-model-providers') ?? false)
}

// Whether each member's permission mode is picked with it (DiscussionMemberFields.permissionMode).
export function useDiscussionProfilesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-profiles') ?? false)
}

export function useDiscussionMemberModesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-member-modes') ?? false)
}

// Whether each develop member of a team has its own permission mode (SquadMember.permissionMode);
// an older core drops it on save and starts the team in one mode its developers share.
export function useSquadMemberModesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('squad-member-modes') ?? false)
}

// Whether core writes a commit message with the target's agent (git.commitMessage).
export function useCommitMessageSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('commit-message') ?? false)
}

// Whether core translates a reply with the conversation's agent (conversations.translate).
export function useTranslateSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('translate') ?? false)
}

// Whether core generates batched danmaku commentary with a small model (danmaku.generate).
export function useDanmakuSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('danmaku') ?? false)
}

// Whether core puts conversations and group chats away (conversations.setArchived, discussions.setArchived).
export function useConversationArchiveSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('conversation-archive') ?? false)
}

export function useDiscussionArchiveSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-archive') ?? false)
}

// Whether core cancels and reopens tasks (tasks.cancel, tasks.reopen).
export function useTaskCancelSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-cancel') ?? false)
}

// Whether a redo keeps the task, starting it over in place, rather than making a new one.
export function useTaskRedoInPlace(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-redo-in-place') ?? false)
}

// Whether core moves a group chat on to a new topic (discussions.newTopic).
export function useDiscussionTopicsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('discussion-topics') ?? false)
}

// What a host's part of these is worked out from.
const attentionInput = ({ tasks, conversations, unseen, routines, schedules, squadRuns, attentionSummaryMode }: CoreState) =>
  ({ tasks, conversations, unseen, routines, schedules, squadRuns, includeTaskSummaries: attentionSummaryMode === 'complete' })

// What waits on the user on every host, each gone over only when something of its own changed.
export function useActionableItems(): readonly ActionableItem[] {
  const inputs = useHosts(attentionInput, shallow)
  const each = useWorkedOut(inputs, [getLanguage()], (input) => actionableItems(input, input.includeTaskSummaries))
  return useMemo(() => inOrder(each.map(({ value }) => value), byUrgency), [each])
}

export function useOverview(): Overview<HostRow> {
  const inputs = useHosts(attentionInput, shallow)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  const each = useWorkedOut(inputs, [now, getLanguage()], (input) => overview({ ...input, now }))
  return useMemo(() => mergeOverviews(each), [each])
}

// Whether core says the address an account's sign-in printed (accounts.signInLink).
export function useSignInLinkSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-sign-in-link') ?? false)
}

export function useWorkbuddyPluginsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('workbuddy-plugins') ?? false)
}

// The editions of an agent whose accounts core signs in in the browser: WorkBuddy's since account-browser-sign-in, those of any
// agent's descriptor since account-browser-sign-in-agents. None where core does not.
export function useAccountBrowserSignInEditions(agent: AgentKind): readonly string[] {
  const offered = useCore((s) => {
    const features = s.rpc?.features ?? []
    return features.includes('account-browser-sign-in') && (Boolean(agentDescriptor(agent).accountCredits) || features.includes('account-browser-sign-in-agents'))
  })
  return offered ? agentDescriptor(agent).accountBrowserSignIn?.editions ?? [] : []
}

export function useAccountCheckinStatusSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-checkin-status') ?? false)
}

// Whether core reads and claims the check-in of an account with its own sign-in (descriptor accountCheckin: TRAE's).
export function useAccountOwnCheckinSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-own-checkin') ?? false)
}

// Whether core reads today's check-in of a single-account agent without claiming it (accounts.nativeCheckinStatus).
export function useAccountNativeCheckinSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-native-checkin-status') ?? false)
}

// Whether core reads an account's credits with a token the user gives it (accounts.setCredits).
export function useAccountCreditsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-credits') ?? false)
}

// Whether core adds accounts that sign in with an API key (accounts.add's key).
export function useAccountKeysSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-keys') ?? false)
}

export function useAccountSignOutSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('account-sign-out') ?? false)
}

// Whether the core this window talks to can switch a chat stage's permission mode, model and effort.
export function useChatOptionsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('chat-options') ?? false)
}

// Whether a chat message can carry images.
export function useChatImagesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('chat-images') ?? false)
}

// How many images a message to the agent can carry.
export function useChatImageLimit(agent: AgentKind | null): number {
  return useCore((s) => chatImageLimit(agent, s.rpc?.features ?? []))
}

// Whether core can look a file up by name in the projects (projects.findFile).
export function useFindFileSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('find-file') ?? false)
}

// Whether core can search the projects for the composer's @ menu (projects.searchFiles).
// A core that sends a scheduled message's pictures with it.
export function useScheduleImagesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('schedule-images') ?? false)
}

// A core that carries a plan out in any permission mode the stage offers, not only ask or edits.
export function usePlanModesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('plan-modes') ?? false)
}

// A core that lets a developing profile name the mode it works in when delegated to.
export function useProfileDelegationModeSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-profile-delegation-mode') ?? false)
}

export function useAgentPermissionsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-permissions') ?? false)
}

// A core that lets a saved agent only coordinate (AgentProfileFields.coordinator).
// A core that holds an agent that only reads to reading by its instructions, not by a mode.
export function readsByInstruction(features: readonly string[] | undefined): boolean {
  return features?.includes('read-only-by-instruction') ?? false
}

export function useReadsByInstruction(): boolean {
  return useCore((s) => readsByInstruction(s.rpc?.features))
}

export function useAgentCoordinatorSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-coordinator') ?? false)
}

// A core that keeps the face the user rerolled for an agent (AgentProfileFields.avatar); an older
// one drops the field on save.
export function useAgentAvatarSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-avatar') ?? false)
}

// A core that keeps a memory for each saved agent (agentMemories.*).
export function useAgentMemorySupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-memory') ?? false)
}

// A core that keeps the mode, model and effort a task starts in (Task.launch).
export function useTaskLaunchSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-launch') ?? false)
}

export function useFileMentionsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('file-mentions') ?? false)
}

// A core that keeps a long paste as a file the conversation's agent reads (attachments.commitText).
export function usePastedTextSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('pasted-text') ?? false)
}

// Whether a task's chat can go to another agent (tasks.handoff).
export function useTaskHandoffSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-handoff') ?? false)
}

// Whether a new conversation can work in worktrees of its projects rather than in them.
export function useConversationWorktreesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('conversation-worktrees') ?? false)
}

export function useStartBranchSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('conversation-start-branch') ?? false)
}

// Whether core keeps conversations pinned to the top of the list.
export function useConversationPinSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('conversation-pin') ?? false)
}

// A core that pins a task's chat and searches it: what its row in the list needs beyond the summary.
export function useTaskRowsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-conversation-rows') ?? false)
}

export function useWorktreesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('worktrees') ?? false)
}

// An older core keeps no starts, and would drop a picked one without a word.
// Whether core hosts a browser for chat agents.
// Core can record the raw traffic with chat agents (settings → 调试) and serves it to the inspector.
export function useWireLogSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('wire-log') ?? false)
}

// Whether the inspectors offer 原始数据: core keeps a wire log and the user has it on.
export function useWireLogShown(): boolean {
  const supported = useWireLogSupported()
  return useCore((s) => supported && (s.chatSettings?.wireLog ?? false))
}

export function useBrowserSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('browser') ?? false)
}

export function useKnowledgeBaseSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('knowledge-base') ?? false)
}

export function useProjectConfigEditSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('project-config-edit') ?? false)
}

export function useProjectWorktreeRootsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('project-worktree-roots') ?? false)
}

export function useSkillsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('skills-library') ?? false)
}

export function useAccountsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-accounts') ?? false)
}

export function useAgentProxySupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-proxy') ?? false)
}

export function useModelProvidersSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('model-providers') ?? false)
}

export function useConfigTransferSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('config-transfer') ?? false)
}

export function useWorkbenchImportSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('workbench-import') ?? false)
}

export function useSessionImportSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('session-import') ?? false)
}

export function useMcpServersSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('mcp-servers') ?? false)
}

export function useUsageLimitSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('usage-limit') ?? false)
}

export const keepsStats = (s: CoreState): boolean => s.rpc?.features.includes('dashboard') ?? false

export function useProductHelpEnabled(): boolean {
  return useCore((s) => Boolean(s.rpc?.features.includes('product-help-skill') && s.chatSettings?.productHelpEnabled !== false))
}

export function useEnvironmentSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('environment') ?? false)
}

export function useAwakeSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('keep-awake') ?? false)
}

// Only this computer is kept awake. A server's backend cannot say so itself: it takes the request,
// reports it as held, and the assertion ends right after (awake-service.ts).
export const keepsAwake = (host: HostKey): boolean => host === 'local'

export function useBookmarksSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('bookmarks') ?? false)
}

export function useBrowserHistorySupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('browser-history') ?? false)
}

export function useTerminalCommandsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('terminal-commands') ?? false)
}

export function useChatCommandsSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('chat-commands') ?? false)
}

export function useCodingRulesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('coding-rules') ?? false)
}

export function useCodingRulesEnabled(): boolean {
  const supported = useCodingRulesSupported()
  return useCore((s) => supported && (s.chatSettings?.codingRulesEnabled ?? false))
}

// Zero-overhead when unified coding rules are disabled: returns null and issues no RPCs.
export function useConversationRuleSnapshots(conversationId: string | null): ConversationRuleSnapshots | null {
  const host = useHostKey()
  const enabled = useCodingRulesEnabled()
  const rpc = useCore((s) => s.rpc)
  const snapshots = useCore((s) => (enabled && conversationId ? s.conversationRuleSnapshots[conversationId] ?? null : null))
  useEffect(() => {
    if (!enabled || !rpc || !conversationId || !rpc.features.includes('coding-rules')) return
    if (!ruleSnapshotListings.get(rpc)?.has(conversationId)) void loadConversationRuleSnapshots(host, rpc, conversationId)
  }, [enabled, rpc, conversationId, host])
  return snapshots
}

// Whether core starts tasks and conversations later on their own (schedules.*).
export function useSchedulesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('schedules') ?? false)
}

// Whether core runs routines, rules that open a conversation on a schedule (routines.*).
export function useRoutinesSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('routines') ?? false)
}

export function useTaskStartSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('task-start') ?? false)
}

// --- Actions on a given conversation, task, squad or discussion ---
// Its id says which core it is on.

// A started task opens on its chat until it is closed: that is where the work happens. One under
// review opens with the inspector showing what the agent changed.
export function selectTask(id: string | null, view?: TaskView): void {
  const host = hostOf(id)
  const { tasks, conversations } = coreOf(host).getState()
  const task = id ? tasks[id] : undefined
  const origin = task?.sourceInvestigationConversationId
  if (view !== 'detail' && task?.sourceInvestigationOnly && origin && !conversations[origin]?.taskId) {
    selectConversation(origin)
    return
  }
  const review = task?.status === 'review'
  const chat = view ? view === 'chat' && Boolean(task?.conversationId) : task?.conversationId && task.status !== 'done' && task.status !== 'abandoned'
  useWindow.setState((w) => ({
    selectedId: id,
    taskMemberConversationId: null,
    inspectorFile: w.section === 'tasks' && w.selectedId === id ? w.inspectorFile : null,
    chatTodoReveal: w.section === 'tasks' && w.selectedId === id ? w.chatTodoReveal : null,
    section: 'tasks',
    inboxOpen: false,
    worktreesOpen: false,
    routinesOpen: false,
    overviewOpen: false,
    settingsOpen: false,
    marketOpen: false,
    view: chat ? 'chat' : 'detail',
    inspectorOpen: review || w.inspectorOpen
  }))
  // Opening its chat is looking at the reply its row marked as new.
  if (chat && task?.conversationId) clearUnseen(task.conversationId)
}

export function revealChatTodo(target: TodoLocateTarget): void {
  const { tasks } = coreOf(hostOf(useWindow.getState().selectedId)).getState()
  useWindow.setState((w) => ({
    chatTodoReveal: { ...target, seq: (w.chatTodoReveal?.seq ?? 0) + 1 },
    // In a task's squad member view, return to the leader chat that owns the inspector's to-dos.
    ...(w.section === 'tasks' && w.selectedId && tasks[w.selectedId]?.conversationId === target.conversationId && w.taskMemberConversationId
      ? { taskMemberConversationId: null } : {})
  }))
}

// Older cores list only free conversations, so a task's view may still need its summary.
export async function loadConversation(host: HostKey, id: string): Promise<void> {
  const conversation = await perform(host, (rpc) => rpc.call('conversations.get', { id }))
  if (conversation) coreOf(host).setState((s) => ({ conversations: { ...s.conversations, [conversation.id]: conversation } }))
}

// Stopped, not closed: each tab keeps what it printed. Not waited on, as a command may take a while to end.
export function stopTerminals(terminals: readonly Terminal[]): void {
  for (const { id, conversationId } of terminals) {
    if (conversationId) void perform(hostOf(id), (rpc) => rpc.call('terminals.stop', { conversationId, id }))
  }
}

export function selectConversation(id: string | null): void {
  const host = hostOf(id)
  const { tasks, conversations } = coreOf(host).getState()
  const conversation = id ? conversations[id] : undefined
  if (conversation?.taskId && tasks[conversation.taskId]?.sourceInvestigationConversationId === id) {
    selectTask(conversation.taskId, 'chat')
    return
  }
  const { section, selectedConversationId } = useWindow.getState()
  setSplitPanes(panesAfterSelect(savedPanes(), section === 'conversations' ? selectedConversationId : null, id))
  useWindow.setState((w) => ({ selectedConversationId: id, section: 'conversations', inspectorFile: w.section === 'conversations' && w.selectedConversationId === id ? w.inspectorFile : null, chatTodoReveal: w.section === 'conversations' && w.selectedConversationId === id ? w.chatTodoReveal : null, settingsOpen: false, marketOpen: false, worktreesOpen: false, routinesOpen: false, overviewOpen: false, inboxOpen: false, conversationDraft: false }))
  if (!id) return
  markConversationRead(id)
}

// A conversation in a dialog over the overview, which stays where it is behind it.
export function openOverviewChat(id: string): void {
  useWindow.setState({ overviewChat: { id } })
  markConversationRead(id)
}

function markConversationRead(id: string): void {
  clearUnseen(id)
  markRoutineRunSeen(id)
}

// One store write for each host, not one for each id: a write has the notifications and the pet go
// over every conversation again.
export function markConversationsRead(ids: readonly string[]): void {
  for (const [host, group] of Map.groupBy(ids, (id) => hostOf(id))) {
    const read = new Set(group)
    coreOf(host).setState((s) => (group.some((id) => s.unseen[id])
      ? { unseen: Object.fromEntries(Object.entries(s.unseen).filter(([id]) => !read.has(id))) }
      : s))
  }
  for (const id of ids) markRoutineRunSeen(id)
}

// Opens a conversation beside the one in front, which stays where it is; the new one comes forward.
export function openBeside(id: string): void {
  const w = useWindow.getState()
  const current = w.section === 'conversations' ? w.selectedConversationId : null
  const panes = panesBeside(savedPanes(), current, id)
  if (!panes) return
  setSplitPanes(panes)
  selectConversation(id)
}

// Closing one column leaves the other on its own, remembered for ⌘\ to bring the pair back.
export function closeSplitPane(id: string): void {
  const panes = visiblePanes(useWindow.getState())
  if (!panes) return
  usePreferences.setState({ splitPanes: [], splitLast: [...panes] })
  selectConversation(closePane(panes, id))
}

// Opening a routine's conversation looks at its run history, including repeated runs in one chat;
// core keeps that, so every window and the dock count agree. Runs sent into an agent's home
// conversation are looked at there too. Harmless on any other conversation.
export function markRoutineRunSeen(conversationId: string): void {
  const host = hostOf(conversationId)
  const { conversations, routines, rpc } = coreOf(host).getState()
  if (!rpc?.features.includes('routines')) return
  const own = Boolean(conversations[conversationId]?.routineId)
  const homed = routines.flatMap(({ lastRun }) => (lastRun && lastRun.conversationId === conversationId && !lastRun.seenAt && lastRun.finishedAt != null ? [lastRun.id] : []))
  if (!own && homed.length === 0) return
  if (rpc.features.includes('routine-conversation-mode')) {
    void rpc.call('routines.markConversationSeen', { id: conversationId }).catch(() => {})
  } else {
    for (const runId of own ? [conversationId] : homed) void rpc.call('routines.markSeen', { runId }).catch(() => {})
  }
}

// Unread as another window tells of it (overview-window-page.ts, overview-window-host.ts).
export function addUnseen(ids: readonly string[]): void {
  for (const [host, group] of Map.groupBy(ids, (id) => hostOf(id))) {
    if (host) coreOf(host).setState((s) => ({ unseen: { ...s.unseen, ...Object.fromEntries(group.map((id) => [id, true as const])) } }))
  }
}

export function dropUnseen(ids: readonly string[]): void {
  const gone = new Set(ids)
  for (const host of hostKeys()) {
    coreOf(host).setState((s) => Object.keys(s.unseen).some((id) => gone.has(id))
      ? { unseen: Object.fromEntries(Object.entries(s.unseen).filter(([id]) => !gone.has(id))) } : s)
  }
}

export function replaceUnseen(ids: readonly string[]): void {
  const byHost = Map.groupBy(ids, (id) => hostOf(id))
  for (const host of hostKeys()) {
    const now = byHost.get(host) ?? []
    coreOf(host).setState((s) => now.length === Object.keys(s.unseen).length && now.every((id) => s.unseen[id])
      ? s : { unseen: Object.fromEntries(now.map((id) => [id, true as const])) })
  }
}

// Whether this window counts what is unread itself; not while another one does it for both.
let countsUnseen = true
export function keepUnseenHere(here: boolean): void {
  countsUnseen = here
}

function clearUnseen(id: string): void {
  const host = hostOf(id)
  coreOf(host).setState((s) => (s.unseen[id] ? { unseen: without(s.unseen, id) } : s))
}

export function setTaskStarting(id: string, starting: boolean): void {
  const host = hostOf(id)
  coreOf(host).setState((s) => ({ startingTasks: starting ? [...s.startingTasks.filter((each) => each !== id), id] : s.startingTasks.filter((each) => each !== id) }))
}

// A task's start opens its chat at once: core fetches, lays out a checkout and starts the agent
// before its first message goes, which takes a while. A start that fails, its error shown, goes back
// to the details while the user is still on the task, unless the task already has a chat to show.
export async function openChatWhileStarting(taskId: string, start: () => Promise<unknown>): Promise<boolean> {
  const host = hostOf(taskId)
  selectTask(taskId)
  useWindow.setState({ view: 'chat' })
  setTaskStarting(taskId, true)
  let ok = false
  try {
    ok = Boolean(await start())
    return ok
  } finally {
    setTaskStarting(taskId, false)
    if (!ok) {
      if (useWindow.getState().selectedId === taskId && !coreOf(host).getState().tasks[taskId]?.conversationId) {
        useWindow.setState({ view: 'detail' })
      }
    }
  }
}

// Open a team member in its task, a group member in the group, and a delegated agent in its caller.
export function openConversationTarget(id: string): void {
  const host = hostOf(id)
  const { conversations, discussions, squadRuns, tasks } = coreOf(host).getState()
  const conversation = conversations[id]
  const taskId = conversation?.squadRunId ? squadRuns[conversation.squadRunId]?.taskId : undefined
  if (taskId && tasks[taskId]?.conversationId) {
    openTaskMember(taskId, id)
    return
  }
  if (conversation?.discussionId && discussions[conversation.discussionId]) selectDiscussion(conversation.discussionId)
  else if (conversation?.parentConversationId && conversations[conversation.parentConversationId]) selectConversation(conversation.parentConversationId)
  else selectConversation(id)
}

function openTaskMember(taskId: string, conversationId: string): void {
  selectTask(taskId, 'chat')
  useWindow.setState({ taskMemberConversationId: conversationId, inspectorOpen: true, taskInspectorTab: 'squad' })
}

export function openAttentionItem(item: Pick<ActionableItem, 'target' | 'conversationId'>): void {
  const host = hostOf(item.target.id)
  if (item.target.kind === 'conversation') {
    if (coreOf(host).getState().conversations[item.target.id]) openConversationTarget(item.target.id)
  } else {
    const task = coreOf(host).getState().tasks[item.target.id]
    if (!task || task.status === 'done' || task.status === 'abandoned') return
    const member = item.conversationId ? coreOf(host).getState().conversations[item.conversationId] : null
    if (member?.squadRunId) openTaskMember(task.id, member.id)
    else selectTask(task.id)
    if (task.status === 'review' && task.conversationId) showTaskChanges()
  }
}

export async function setConversationAccount(id: string, account: string | null): Promise<void> {
  const host = hostOf(id)
  await perform(host, (rpc) => rpc.call('conversations.setAccount', { id, account }))
}

export async function loadConversationRuleSnapshots(host: HostKey | null, rpc: RpcConnection, conversationId: string): Promise<void> {
  if (!rpc.features.includes('coding-rules')) return
  const asked = ruleSnapshotListings.get(rpc) ?? new Map<string, number>()
  ruleSnapshotListings.set(rpc, asked)
  const asking = (asked.get(conversationId) ?? 0) + 1
  asked.set(conversationId, asking)
  try {
    const snapshots = await rpc.call('codingRules.conversationSnapshots', { id: conversationId })
    if (coreOf(host).getState().rpc === rpc && asked.get(conversationId) === asking) {
      coreOf(host).setState((s) => ({ conversationRuleSnapshots: { ...s.conversationRuleSnapshots, [conversationId]: snapshots } }))
    }
  } catch {
    if (asked.get(conversationId) === asking) asked.delete(conversationId)
  }
}

export function refreshConversationRuleSnapshots(conversationId: string): void {
  const host = hostOf(conversationId)
  const { rpc } = coreOf(host).getState()
  if (rpc && rpc.features.includes('coding-rules')) void loadConversationRuleSnapshots(host, rpc, conversationId)
}

export function updateTask(id: string, patch: Omit<RpcParams<'tasks.update'>, 'id'>): Promise<Task | null> {
  const host = hostOf(id)
  return perform(host, (rpc) => rpc.call('tasks.update', { id, ...patch }))
}

// --- Actions on what is on screen ---
// What the window has selected says which core it is on.

// Opens the files panel, on `scope` when given (null: follow what the user looks at).
export function showFilesPanel(host: HostKey, scope?: FileScope | null): void {
  if (panelIsOut('files')) {
    focusPanelWindow('files')
    sendPanelCommand('files', scope === undefined ? { type: 'show-files', host } : { type: 'show-files', host, scope: scope && { conversationId: scope.conversationId, roots: [...scope.roots] } })
    return
  }
  const s = coreOf(host).getState()
  useWindow.setState((w) => {
    const context = filesContext(w, s)
    const follows = scope === undefined ? {} : {
      filesFolders: scope && (!context.scope || fileScopeKey(scope) !== fileScopeKey(context.scope)) ? { host, scope, context: context.key } : null
    }
    return { ...follows, ...shownUtilityPanel(w, 'files') }
  })
}

// Of every host: the two side by side may be on different ones.
function everyConversation(): CoreState['conversations'] {
  return Object.assign({}, ...hostKeys().map((host) => coreOf(host).getState().conversations))
}

// ⌘\: two side by side become the one in front; one becomes a pair again with its last partner.
export function toggleSplit(): void {
  const w = useWindow.getState()
  const panes = visiblePanes(w)
  const current = w.section === 'conversations' ? w.selectedConversationId : null
  if (panes && current) {
    closeSplitPane(panes[0] === current ? panes[1] : panes[0])
    return
  }
  if (!current) return
  const restored = restorePanes(current, usePreferences.getState().splitLast, everyConversation())
  if (restored) setSplitPanes(restored)
}

// ⌘1 / ⌘2: the column to bring to the front, its input taking the keyboard.
export function focusSplitPane(index: 0 | 1): boolean {
  const panes = visiblePanes(useWindow.getState())
  if (!panes) return false
  selectConversation(panes[index])
  focusPaneInput(index)
  return true
}

export function focusPaneInput(index: 0 | 1): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-split-pane="${index + 1}"] .chat-dock-composer .chat-input`)?.focus())
}

export function showView(view: TaskView): void {
  useWindow.setState({ view })
  const { selectedId } = useWindow.getState()
  const conversationId = view === 'chat' && selectedId ? coreOf(hostOf(selectedId)).getState().tasks[selectedId]?.conversationId : null
  if (conversationId) clearUnseen(conversationId)
}

// --- Actions that need a core and have no such id ---
// The caller has to say which core. First its terminals.

// Keeps the tab the user was on while it exists, else the newest one.
function activeAmong(id: string | null, terminals: readonly Terminal[]): string | null {
  return terminals.some((terminal) => terminal.id === id) ? id : terminals.at(-1)?.id ?? null
}

export async function openTerminal(host: HostKey, cwd = contextFolder(useWindow.getState(), coreOf(host).getState())): Promise<Terminal | null> {
  const colorPrompt = coreOf(host).getState().rpc?.features.includes('terminal-color-prompt') ? { colorPrompt: usePreferences.getState().colorPrompt } : {}
  const terminal = await perform(host, (rpc) => rpc.call('terminals.open', { cwd, ...colorPrompt }))
  if (terminal) showTerminalOf(host, terminal)
  return terminal
}

// The tab in front stays when it is another host's.
function receiveTerminals(host: HostKey, terminals: Terminal[]): void {
  const inFront = hostOf(useWindow.getState().activeTerminalId)
  coreOf(host).setState({ terminals })
  if (inFront === null || inFront === host) useWindow.setState((w) => ({ activeTerminalId: activeAmong(w.activeTerminalId, terminals) }))
}

// The list updates when core says so, through terminals.changed.
export function closeTerminal(id: string): void {
  const host = hostOf(id)
  void perform(host, (rpc) => rpc.call('terminals.close', { id }))
}

// Opening the panel with nothing in it starts a shell right away. A panel in its own window is
// closed instead, and the shell keeps running.
export async function toggleTerminalPanel(host: HostKey): Promise<void> {
  if (panelIsOut('terminal')) {
    closePanelWindow('terminal')
    return
  }
  const open = !useWindow.getState().terminalPanelOpen
  useWindow.setState((w) => (open ? shownUtilityPanel(w, 'terminal') : hiddenUtilityPanel(w, 'terminal')))
  if (open && coreOf(host).getState().terminals.length === 0) await openTerminal(host)
}

// The list updates when core says so, through terminalCommands.changed.
export function saveTerminalCommand(host: HostKey, params: RpcParams<'terminalCommands.save'>): Promise<TerminalCommand | null> {
  return perform(host, (rpc) => rpc.call('terminalCommands.save', params))
}

export function deleteTerminalCommand(host: HostKey, id: string): void {
  void perform(host, (rpc) => rpc.call('terminalCommands.delete', { id }))
}

function showTerminalOf(host: HostKey, terminal: Terminal): void {
  const out = panelIsOut('terminal')
  coreOf(host).setState((s) => (s.terminals.some((each) => each.id === terminal.id) ? s : { terminals: [...s.terminals, terminal] }))
  useWindow.setState((w) => ({ activeTerminalId: terminal.id, ...(out ? {} : shownUtilityPanel(w, 'terminal')) }))
  if (out) {
    sendPanelCommand('terminal', { type: 'select-terminal', id: terminal.id, host })
    focusPanelWindow('terminal')
  }
}

// The agents installed there.

export async function refreshAgentCli(host: HostKey, agent?: AgentKind, refresh = false): Promise<void> {
  const statuses = await perform(host, (rpc) => rpc.call('system.agentCliStatus', { agent, refresh }))
  if (statuses) coreOf(host).setState((s) => ({ agentCli: mergeCliStatuses(s.agentCli, statuses) }))
}

export async function upgradeAgentCli(host: HostKey, agent: AgentKind): Promise<void> {
  const result = await perform(host, (rpc) => rpc.call('system.upgradeAgentCli', { agent }))
  if (!result) return
  coreOf(host).setState((s) => ({ agentCli: mergeCliStatuses(s.agentCli, [result.status]) }))
  if (result.terminal) {
    const terminal = result.terminal
    coreOf(host).setState((s) => ({ terminals: s.terminals.some((each) => each.id === terminal.id) ? s.terminals : [...s.terminals, terminal] }))
    showTerminal(terminal.id)
  }
}

export async function cancelAgentCliUpgrade(host: HostKey, agent: AgentKind): Promise<void> {
  const status = await perform(host, (rpc) => rpc.call('system.cancelAgentCliUpgrade', { agent }))
  if (status) coreOf(host).setState((s) => ({ agentCli: mergeCliStatuses(s.agentCli, [status]) }))
}

export async function installAgentCli(host: HostKey, agent: AgentKind): Promise<Terminal | null> {
  const terminal = await perform(host, (rpc) => rpc.call('system.installAgentCli', { agent }))
  if (terminal) showTerminalOf(host, terminal)
  return terminal
}

// Before an update on Windows or macOS, which needs every agent process gone: the idle ones go now, as they
// would after their idle wait. A core without it leaves them, and the install names them.
export async function releaseIdleChats(host: HostKey): Promise<void> {
  if (!coreOf(host).getState().rpc?.features.includes('release-idle-chats')) return
  await perform(host, (rpc) => rpc.call('conversations.releaseIdle', {}))
}

// WorkBuddy's plugins from its two marketplaces (workbuddy.plugins), downloaded on the first ask; null when core cannot say.
export async function workbuddyPlugins(host: HostKey): Promise<WorkbuddyPlugin[] | null> {
  return (await perform(host, (rpc) => rpc.call('workbuddy.plugins', {})))?.plugins ?? null
}

export async function installWorkbuddyPlugin(host: HostKey, id: string): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('workbuddy.installPlugin', { id })) !== null
}

export async function uninstallWorkbuddyPlugin(host: HostKey, id: string): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('workbuddy.uninstallPlugin', { id })) !== null
}

export function fetchAgentProxyStatus(host: HostKey, refresh = false): Promise<AgentProxyStatus | null> {
  return perform(host, (rpc) => rpc.call('system.agentProxyStatus', refresh ? { refresh: true } : {}))
}

export function testAgentProxy(host: HostKey, params: RpcParams<'system.testAgentProxy'> = {}): Promise<AgentProxyTestResult | null> {
  return perform(host, (rpc) => rpc.call('system.testAgentProxy', params))
}

// Looks at the machine again, for the user who has just installed something.
export async function refreshEnvironment(host: HostKey): Promise<void> {
  await perform(host, (rpc) => loadEnvironment(host, rpc, true))
}

export function retryEnvironment(host: HostKey): void {
  const { rpc, environmentLoadFailed } = coreOf(host).getState()
  if (rpc && environmentLoadFailed) void loadEnvironment(host, rpc).catch(() => {})
}

// Accounts, usage and model providers.

// Each agent's reading as what runs next spends it: its active account's.
function byAgent(usage: AgentUsage[], accounts: AgentAccounts | null): Partial<Record<AgentKind, AgentUsage>> {
  return Object.fromEntries(usage.filter((entry) => usageAccount(entry) === activeAccount(accounts, entry.agent)).map((entry) => [entry.agent, entry]))
}

function withUsage(list: AgentUsage[], accounts: AgentAccounts | null): Pick<CoreState, 'usage' | 'accountUsage'> {
  return { accountUsage: list, usage: byAgent(list, accounts) }
}

function usageForKnownAccounts(list: AgentUsage[], accounts: AgentAccounts): AgentUsage[] {
  return list.filter((entry) => !accountsSupported(entry.agent) || accounts.accounts.some((each) => each.agent === entry.agent && each.id === usageAccount(entry)))
}

export async function refreshUsage(host: HostKey): Promise<void> {
  const usage = await perform(host, (rpc) => rpc.call('usage.refresh', { windowKinds: [...USAGE_WINDOW_KINDS] }))
  if (usage) {
    coreOf(host).setState((s) => withUsage(usage, s.accounts))
  }
}

// Signs in to a new account in the terminal panel, which opens on it.
// With a key, signed in with it at once; without, in the terminal panel, which opens on it.
export async function addAccount(host: HostKey, agent: AgentKind, label: string | null, key?: AccountKey, site?: string, browserEdition?: string): Promise<{ id: string; signingIn: boolean } | null> {
  const added = await perform(host, (rpc) => rpc.call('accounts.add', { agent, label, ...(key ? { key } : {}), ...(site ? { site } : {}), ...(browserEdition ? { browserEdition } : {}) }))
  if (added?.terminal) showTerminalOf(host, added.terminal)
  return added ? { id: added.account.id, signingIn: Boolean(added.terminal) } : null
}

// The address an account's running sign-in printed for the user to open, or null before it has printed one
// or once it is over. Asked quietly: a failure is not an error to show, the next ask tries again.
export async function signInLink(host: HostKey, agent: AgentKind, id: string): Promise<string | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) return null
  try {
    return (await rpc.call('accounts.signInLink', { agent, id })).url
  } catch {
    return null
  }
}

export async function setAccountKey(host: HostKey, agent: AgentKind, id: string, key: AccountKey): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('accounts.setKey', { agent, id, key })) !== null
}

// The token and user id a WorkBuddy account is given to read its credits with, and the choice to claim the day's check-in with it.
export async function setAccountCredits(host: HostKey, agent: AgentKind, id: string, credits: AccountCredits): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('accounts.setCredits', { agent, id, credits })) !== null
}

// The page a WorkBuddy account's browser sign-in goes on at (the sign-in waits in core), or null when core could not begin it.
export async function beginAccountBrowserSignIn(host: HostKey, agent: AgentKind, id: string): Promise<string | null> {
  return (await perform(host, (rpc) => rpc.call('accounts.beginBrowserSignIn', { agent, id })))?.url ?? null
}

// How the browser sign-in stands; asked quietly, the next ask tries again.
export async function accountBrowserSignInState(host: HostKey, agent: AgentKind, id: string): Promise<{ state: 'none' | 'waiting' | 'done' | 'failed'; error: string | null } | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) return null
  try {
    return await rpc.call('accounts.browserSignInState', { agent, id })
  } catch {
    return null
  }
}

export async function clearAccountCredits(host: HostKey, agent: AgentKind, id: string): Promise<void> {
  await perform(host, (rpc) => rpc.call('accounts.clearCredits', { agent, id }))
}

export async function setAccountCheckin(host: HostKey, agent: AgentKind, id: string, checkin: boolean): Promise<void> {
  await perform(host, (rpc) => rpc.call('accounts.setCheckin', { agent, id, checkin }))
}

// Turns on or off the check-in of an agent whose accounts claim it with their own sign-in (TRAE's).
export async function setAccountCheckinEnabled(host: HostKey, agent: AgentKind, enabled: boolean): Promise<void> {
  const accounts = await perform(host, (rpc) => rpc.call('accounts.setCheckinEnabled', { agent, enabled }))
  if (accounts) coreOf(host).setState((s) => ({ accounts, ...withUsage(s.accountUsage, accounts) }))
}

// Today's check-in as core read it from the service; null when this core cannot read one.
export async function accountCheckinStatus(host: HostKey, agent: AgentKind, id: string): Promise<AccountCheckin | null> {
  return await perform(host, (rpc) => rpc.call('accounts.checkinStatus', { agent, id }))
}

// Today's check-in of a single-account agent whose status core only reads (Doubao's); null when this core cannot read one.
export async function nativeAccountCheckinStatus(host: HostKey, agent: AgentKind): Promise<AccountCheckin | null> {
  return await perform(host, (rpc) => rpc.call('accounts.nativeCheckinStatus', { agent }))
}

// Claims today's, waiting for core to read the balance again when it did.
export async function claimAccountCheckin(host: HostKey, agent: AgentKind, id: string): Promise<AccountCheckinClaim | null> {
  return await perform(host, (rpc) => rpc.call('accounts.claimCheckin', { agent, id }))
}

export async function signInAccount(host: HostKey, agent: AgentKind, id: string): Promise<Terminal | null> {
  const terminal = await perform(host, (rpc) => rpc.call('accounts.login', { agent, id }))
  if (terminal) showTerminalOf(host, terminal)
  return terminal
}

export async function renameAccount(host: HostKey, agent: AgentKind, id: string, label: string | null): Promise<void> {
  await perform(host, (rpc) => rpc.call('accounts.rename', { agent, id, label }))
}

export async function removeAccount(host: HostKey, agent: AgentKind, id: string): Promise<void> {
  await perform(host, (rpc) => rpc.call('accounts.remove', { agent, id }))
}

// The account as it stands after: still signed in where the agent found another sign-in to run on.
export async function signOutAccount(host: HostKey, agent: AgentKind, id: string): Promise<AgentAccount | null> {
  return await perform(host, (rpc) => rpc.call('accounts.signOut', { agent, id }))
}

export async function activateAccount(host: HostKey, agent: AgentKind, id: string): Promise<void> {
  const accounts = await perform(host, (rpc) => rpc.call('accounts.activate', { agent, id }))
  if (accounts) coreOf(host).setState((s) => ({ accounts, ...withUsage(s.accountUsage, accounts) }))
}

export async function setAccountAutoSwitch(host: HostKey, autoSwitch: boolean): Promise<void> {
  const accounts = await perform(host, (rpc) => rpc.call('accounts.setAutoSwitch', { autoSwitch }))
  if (accounts) coreOf(host).setState((s) => ({ accounts, ...withUsage(s.accountUsage, accounts) }))
}

// Fails with core's own words, for the usage card to show beside the button pressed; the usage it
// reads again afterwards comes in as usage.changed.
export async function spendResetCredit(host: HostKey, agent: AgentKind, requestId: string, creditId?: string, account?: string): Promise<ResetCreditOutcome> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) {
    throw new Error(t('coreStore.notConnectedToAntumiCore'))
  }
  return (await rpc.call('usage.useResetCredit', { agent, requestId, creditId, ...(account ? { account } : {}) })).outcome
}

export function dismissProviderQuotaAlert(host: HostKey, id: string): void {
  coreOf(host).setState((s) => ({ providerQuotaAlerts: s.providerQuotaAlerts.filter((alert) => alert.id !== id) }))
}

export function clearProviderQuotaAlerts(host: HostKey): void {
  if (coreOf(host).getState().providerQuotaAlerts.length > 0) coreOf(host).setState({ providerQuotaAlerts: [] })
}

// Re-reads one monitored provider's New API quota now; the reading itself arrives with modelProviders.changed.
export async function refreshModelProviderQuota(host: HostKey, id: string): Promise<void> {
  if (coreOf(host).getState().refreshingProviderQuotas.includes(id)) return
  coreOf(host).setState((s) => ({ refreshingProviderQuotas: [...s.refreshingProviderQuotas, id] }))
  try {
    await perform(host, (rpc) => rpc.call('modelProviders.refreshQuota', { id }))
  } finally {
    coreOf(host).setState((s) => ({ refreshingProviderQuotas: s.refreshingProviderQuotas.filter((entry) => entry !== id) }))
  }
}

// Saved agents and what they remember.

// `projects`: what the page starts with, as from a project's group; without, it starts with none.
// `issue`: the inbox issue the conversation is opened to look into.
export function openConversationDraft(host: HostKey | null, projects?: readonly string[], issue: DraftIssue | null = null, from: WindowState['conversationDraftFrom'] = null, profileId: string | null = null, carry: DraftCarry | null = null): void {
  const profile = reusableAgentProfile(coreOf(host).getState().agentProfiles, profileId ?? from?.configuration.profileId, from?.configuration.agent)
  useWindow.setState({ selectedConversationId: null, section: 'conversations', settingsOpen: false, marketOpen: false, worktreesOpen: false, routinesOpen: false, overviewOpen: false, inboxOpen: false, conversationDraft: true, conversationDraftHost: host, conversationDraftMode: 'single', conversationDraftCarry: carry, conversationDraftProjects: projects ? { paths: [...projects] } : null, conversationDraftIssue: issue, conversationDraftFrom: from, discussionDraftFrom: null, discussionDraftPreset: null, draftProfileId: profile?.id ?? null })
}

// The agents whose memory was asked for over each connection, with the latest asking of each.
const memoryListings = new WeakMap<RpcConnection, Map<string, number>>()

// Lists an agent's memory again. core only says that it changed, so two listings may be on their
// way at once: the reply to an earlier asking is the older of the two and is dropped.
export async function loadAgentMemories(host: HostKey, rpc: RpcConnection, profileId: string): Promise<void> {
  const asked = memoryListings.get(rpc) ?? new Map<string, number>()
  memoryListings.set(rpc, asked)
  const asking = (asked.get(profileId) ?? 0) + 1
  asked.set(profileId, asking)
  if (coreOf(host).getState().agentMemoryProblems[profileId] !== undefined) coreOf(host).setState((s) => ({ agentMemoryProblems: without(s.agentMemoryProblems, profileId) }))
  try {
    const list = await rpc.call('agentMemories.list', { profileId })
    if (asked.get(profileId) === asking) coreOf(host).setState((s) => ({ agentMemories: { ...s.agentMemories, [profileId]: list } }))
  } catch (error) {
    if (asked.get(profileId) !== asking) return
    // Whatever shows it next asks again; what shows it now says why, rather than wait for good.
    asked.delete(profileId)
    const problem = error instanceof RpcError && error.reason ? reasonText(error.reason, error.message) : error instanceof Error ? error.message : String(error)
    coreOf(host).setState((s) => ({ agentMemoryProblems: { ...s.agentMemoryProblems, [profileId]: problem } }))
  }
}

// Asked for once per connection, by the first thing to show it; agentMemories.changed keeps it
// current from then on.
export function watchAgentMemories(host: HostKey, rpc: RpcConnection, profileId: string): void {
  if (!memoryListings.get(rpc)?.has(profileId)) void loadAgentMemories(host, rpc, profileId)
}

// What an action here just did to an agent's memory, shown at once: core's listing after it says the
// same. Nothing to change where it has not been listed.
export function changeAgentMemories(host: HostKey, profileId: string, change: (list: AgentMemoryList) => AgentMemoryList): void {
  coreOf(host).setState((s) => {
    const list = s.agentMemories[profileId]
    return list ? { agentMemories: { ...s.agentMemories, [profileId]: change(list) } } : {}
  })
}

// Coding rules, and moving a configuration in or out.

export function saveCodingRule(host: HostKey, params: RpcParams<'codingRules.save'>): Promise<CodingRule | null> {
  return perform(host, (rpc) => rpc.call('codingRules.save', params))
}

export async function deleteCodingRule(host: HostKey, id: string): Promise<boolean> {
  const result = await perform(host, (rpc) => rpc.call('codingRules.delete', { id }))
  return Boolean(result)
}

export function reorderCodingRules(host: HostKey, ids: string[]): Promise<CodingRule[] | null> {
  return perform(host, (rpc) => rpc.call('codingRules.reorder', { ids }))
}

export async function previewCodingRules(host: HostKey, params: RpcParams<'codingRules.preview'>): Promise<CodingRulesPreview | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc || !rpc.features.includes('coding-rules')) return null
  try {
    return await rpc.call('codingRules.preview', params)
  } catch {
    return null
  }
}

export function readNativeCodingRuleFile(host: HostKey, 
  path: string,
  projectPaths?: readonly string[]
): Promise<RpcResult<'codingRules.readNativeFile'> | null> {
  return perform(host, (rpc) => rpc.call('codingRules.readNativeFile', {
    path,
    ...(projectPaths && projectPaths.length > 0 ? { projectPaths: [...projectPaths] } : {})
  }))
}

export function exportConfigTransfer(host: HostKey, categories?: ConfigTransferCategory[]): Promise<ConfigTransferBundle | null> {
  return perform(host, (rpc) => rpc.call('config.export', categories ? { categories } : {}))
}

// Cores that predate the hello field cap WebSocket requests at 4 MiB.
const LEGACY_CORE_FRAME_BYTES = 4 * 1024 * 1024

function configTransferRequestFits(method: 'config.previewImport' | 'config.import', params: unknown, maxFrameBytes: number): boolean {
  // Use the maximum request ID width to cover IDs allocated by the shared RPC client.
  const frame = JSON.stringify({ jsonrpc: '2.0', id: Number.MAX_SAFE_INTEGER, method, params })
  return new TextEncoder().encode(frame).byteLength <= maxFrameBytes
}

export function previewConfigTransfer(host: HostKey, content: string, pathMappings?: ConfigTransferPathMapping[]): Promise<ConfigTransferPreview | null> {
  const params = pathMappings?.length ? { content, pathMappings } : { content }
  return perform(host, (rpc) => {
    const oversizedLegacyFile = rpc.maxFrameBytes === undefined && new TextEncoder().encode(content).byteLength > CONFIG_TRANSFER_LEGACY_FILE_BYTES
    if (oversizedLegacyFile || !configTransferRequestFits('config.previewImport', params, rpc.maxFrameBytes ?? LEGACY_CORE_FRAME_BYTES)) {
      throw new Error(t('ConfigTransfer.tooLarge'))
    }
    return rpc.call('config.previewImport', params)
  })
}

export function importConfigTransfer(host: HostKey, params: ConfigTransferImportRequest): Promise<ConfigTransferImportResult | null> {
  return perform(host, (rpc) => {
    if (!configTransferRequestFits('config.import', params, rpc.maxFrameBytes ?? LEGACY_CORE_FRAME_BYTES)) {
      throw new Error(t('ConfigTransfer.tooLarge'))
    }
    return rpc.call('config.import', params)
  })
}

// Track lazy listings per connection with monotonic sequence numbers so older responses are dropped.
const codingRulesLoaded = new WeakSet<RpcConnection>()

const codingRulesVersion = new WeakMap<RpcConnection, number>()
const ruleSnapshotListings = new WeakMap<RpcConnection, Map<string, number>>()

export async function loadCodingRules(host: HostKey, rpc: RpcConnection): Promise<void> {
  if (!rpc.features.includes('coding-rules')) return
  codingRulesLoaded.add(rpc)
  const version = codingRulesVersion.get(rpc) ?? 0
  try {
    const rules = await startupDeadline(rpc.call('codingRules.list', {}))
    if (coreOf(host).getState().rpc !== rpc) {
      codingRulesLoaded.delete(rpc)
      return
    }
    if ((codingRulesVersion.get(rpc) ?? 0) === version) {
      coreOf(host).setState({ codingRules: rules })
    }
  } catch {
    codingRulesLoaded.delete(rpc)
  }
}

export function watchCodingRules(host: HostKey): void {
  const { rpc } = coreOf(host).getState()
  if (!rpc || !rpc.features.includes('coding-rules')) return
  if (!codingRulesLoaded.has(rpc)) void loadCodingRules(host, rpc)
}

// The inbox and sources, bookmarks, chat commands, MCP servers, danmaku and settings.

// Opens the browser panel on one tab, from the page's card in the chat.
export function showBrowserTab(host: HostKey | null, tabId: string, scope?: string): void {
  if (panelIsOut('browser')) {
    focusPanelWindow('browser')
    sendPanelCommand('browser', { type: 'focus-tab', tabId, ...(host ? { host } : {}) })
    return
  }
  useWindow.setState((w) => shownUtilityPanel(w, 'browser'))
  focusBrowserTab(host, tabId, scope)
}

// The list updates when core says so, through bookmarks.changed.
export function addBookmark(host: HostKey, fields: BookmarkFields): void {
  void perform(host, (rpc) => rpc.call('bookmarks.add', fields))
}

export function deleteBookmark(host: HostKey, id: string): void {
  void perform(host, (rpc) => rpc.call('bookmarks.delete', { id }))
}

// In slices, so a browser's thousands of bookmarks stay well under a message's size.
const IMPORT_SLICE = 500

export async function importBookmarks(host: HostKey, bookmarks: readonly BookmarkFields[]): Promise<BookmarkImport | null> {
  const total: BookmarkImport = { added: 0, skipped: 0 }
  for (let at = 0; at < bookmarks.length; at += IMPORT_SLICE) {
    const slice = bookmarks.slice(at, at + IMPORT_SLICE)
    const result = await perform(host, (rpc) => rpc.call('bookmarks.import', { bookmarks: slice }))
    if (!result) return null
    total.added += result.added
    total.skipped += result.skipped
  }
  return total
}

// The list updates when core says so, through chatCommands.changed.
export function saveChatCommand(host: HostKey, params: RpcParams<'chatCommands.save'>): Promise<SavedChatCommand | null> {
  return perform(host, (rpc) => rpc.call('chatCommands.save', params))
}

export function pinChatCommand(host: HostKey, id: string, pinned: boolean): void {
  void perform(host, (rpc) => rpc.call('chatCommands.pin', { id, pinned }))
}

export function deleteChatCommand(host: HostKey, id: string): void {
  void perform(host, (rpc) => rpc.call('chatCommands.delete', { id }))
}

// Silent background call: never raises a global ErrorToast so commentary degrades smoothly to local lines.
export async function generateDanmaku(host: HostKey, params: RpcParams<'danmaku.generate'>): Promise<RpcResult<'danmaku.generate'> | null> {
  const rpc = coreOf(host).getState().rpc
  if (!rpc || !rpc.features.includes('danmaku')) return null
  try {
    return await rpc.call('danmaku.generate', params)
  } catch {
    return null
  }
}

export async function loadDanmakuCorpus(host: HostKey, params: RpcParams<'danmaku.corpus'> = {}): Promise<RpcResult<'danmaku.corpus'> | null> {
  const rpc = coreOf(host).getState().rpc
  if (!rpc || !rpc.features.includes('danmaku')) return null
  try {
    return await rpc.call('danmaku.corpus', params)
  } catch {
    return null
  }
}

export async function loadDanmakuStatus(host: HostKey, params: RpcParams<'danmaku.status'> = {}): Promise<RpcResult<'danmaku.status'> | null> {
  const rpc = coreOf(host).getState().rpc
  if (!rpc || !rpc.features.includes('danmaku')) return null
  try {
    return await rpc.call('danmaku.status', params)
  } catch {
    return null
  }
}

export async function clearDanmakuCorpus(host: HostKey, params: RpcParams<'danmaku.clearCorpus'> = {}): Promise<RpcResult<'danmaku.clearCorpus'> | null> {
  const rpc = coreOf(host).getState().rpc
  if (!rpc || !rpc.features.includes('danmaku')) return null
  try {
    return await rpc.call('danmaku.clearCorpus', params)
  } catch {
    return null
  }
}

// A page of its own, as the overview is: an issue may become a task or be looked into in a
// conversation, so the inbox belongs to neither. The sidebar entry shows a failure in place of the
// count, so opening it then shows that failure.
export function setInboxOpen(open: boolean): void {
  if (!open) return openOverview()
  const failing = hostKeys().flatMap((host) => {
    const { sources, inboxes } = coreOf(host).getState()
    return activeInboxes(sources, inboxes).flatMap(({ key, inbox }) => inbox.problem ? [{ host, key }] : [])
  })[0]
  useWindow.setState((w) => ({
    inboxOpen: true,
    inboxTab: failing ?? w.inboxTab,
    section: 'tasks',
    selectedId: null,
    selectedConversationId: null,
    conversationDraft: false,
    settingsOpen: false,
    marketOpen: false,
    worktreesOpen: false,
    routinesOpen: false,
    overviewOpen: false
  }))
}

export async function refreshAttentionSummaries(host: HostKey): Promise<void> {
  const { rpc, attentionSummaryLoading } = coreOf(host).getState()
  if (!rpc || attentionSummaryLoading) return
  coreOf(host).setState({ attentionSummaryLoading: true, attentionSummaryError: null, agentCli: {} })
  try {
    const conversations = await fetchAttentionSummaries(rpc)
    if (coreOf(host).getState().rpc !== rpc) return
    coreOf(host).setState((s) => ({
      conversations: attentionSummaryMode(rpc) === 'complete' ? keepMembers(rpc, s.conversations, conversations) : {
        ...Object.fromEntries(Object.values(s.conversations).filter((c) => c.taskId).map((c) => [c.id, c])),
        ...conversations
      },
      attentionSummaryMode: attentionSummaryMode(rpc), attentionSummaryLoading: false, attentionSummaryError: null
    }))
    void loadMemberSummaries(host, rpc)
  } catch (error) {
    if (coreOf(host).getState().rpc === rpc) coreOf(host).setState({ attentionSummaryLoading: false, attentionSummaryError: error instanceof Error ? error.message : String(error) })
  }
}

// Waited for by nothing: on a slow line it may take longer than the start is given.
async function loadMemberSummaries(host: HostKey, rpc: RpcConnection): Promise<void> {
  if (!membersComeLater(rpc)) return
  try {
    const members = await fetchMemberSummaries(rpc)
    coreOf(host).setState((s) => (s.rpc === rpc ? { conversations: replaceMembers(s.conversations, members) } : s))
  } catch (error) {
    // A connection that went away reads it again with the next one.
    if (error instanceof RpcError) coreOf(host).setState((s) => (s.rpc === rpc ? { attentionSummaryError: error.message } : s))
  }
}

// The page a remote MCP server's sign-in goes on at (the sign-in waits in core for the browser), or null when core could not begin it.
export async function beginMcpSignIn(host: HostKey, name: string): Promise<string | null> {
  return (await perform(host, (rpc) => rpc.call('mcpServers.signIn', { name })))?.url ?? null
}

// How a remote MCP server's sign-in stands; asked quietly, the next ask tries again.
export async function mcpSignInState(host: HostKey, name: string): Promise<{ state: 'none' | 'waiting' | 'done' | 'failed'; error: string | null } | null> {
  const { rpc } = coreOf(host).getState()
  if (!rpc) return null
  try {
    return await rpc.call('mcpServers.signInState', { name })
  } catch {
    return null
  }
}

export async function signOutMcpServer(host: HostKey, name: string): Promise<boolean> {
  return await perform(host, (rpc) => rpc.call('mcpServers.signOut', { name })) !== null
}

function patchLogin(host: HostKey, flowId: string, patch: (login: LoginState) => Partial<LoginState>): void {
  coreOf(host).setState((s) => (s.login && s.login.flowId === flowId ? { login: { ...s.login, ...patch(s.login) } } : {}))
}

// The flow id is chosen here: its first prompt can arrive before the reply to sources.login.
export async function startLogin(host: HostKey, provider: string, instance: string, name: string): Promise<void> {
  const flowId = crypto.randomUUID()
  coreOf(host).setState({ login: { provider, instance, name, flowId, prompt: null, notices: [], result: null } })
  const started = await perform(host, (rpc) => rpc.call('sources.login', { provider, instance, flowId }))
  if (!started) {
    coreOf(host).setState((s) => (s.login?.flowId === flowId ? { login: null } : {}))
  }
}

export async function answerLogin(host: HostKey, value: string): Promise<void> {
  const { login } = coreOf(host).getState()
  if (!login?.prompt) {
    return
  }
  const { flowId } = login
  const { promptId } = login.prompt
  patchLogin(host, flowId, () => ({ prompt: null }))
  await perform(host, (rpc) => rpc.call('sources.answer', { flowId, promptId, value }))
}

// Cancels a flow still running; after it finished this only closes the dialog.
export function closeLogin(host: HostKey): void {
  const { login } = coreOf(host).getState()
  coreOf(host).setState({ login: null })
  if (login && !login.result) {
    const { flowId } = login
    void perform(host, (rpc) => rpc.call('sources.cancelLogin', { flowId }))
  }
}

export async function setChatSettings(host: HostKey, patch: Partial<ChatSettings>): Promise<boolean> {
  return Boolean(await perform(host, async (rpc) => {
    const settings = await rpc.call('system.setChatSettings', patch)
    receiveChatSettings(host, rpc, settings)
    return settings
  }))
}

export async function setAwakeMode(host: HostKey, mode: ComputerAwakeStatus['mode']): Promise<void> {
  const status = await perform(host, (rpc) => rpc.call('system.setAwakeMode', { mode }))
  if (status) coreOf(host).setState({ awake: status })
}

// --- What core says, and the connection to it ---

// A turn that was going and is now over, in a conversation the user is not looking at. A
// routine's conversation is left out: core keeps whether its run was looked at.
function finishedUnseen(w: WindowState, s: CoreState, previous: Conversation | undefined, next: Conversation): boolean {
  if (!countsUnseen) return false
  if (next.delegation?.open || isHelper(next) || next.routineId || next.discussionId || next.squadRunId || next.parentConversationId) return false
  // Both columns of a split are in view: neither one finishing is news. Nor is a task's chat open,
  // or one in the overview's dialog, here or in its own window.
  const looking = w.section === 'conversations' && (w.selectedConversationId === next.id || Boolean(visiblePanes(w)?.includes(next.id)))
    || w.section === 'tasks' && w.view === 'chat' && w.selectedId !== null && s.tasks[w.selectedId]?.conversationId === next.id
    || w.overviewChat?.id === next.id || w.overviewWindowChat === next.id
  return previous !== undefined && conversationFinished(previous, next) && !looking
}

// The plugins as core says they are now; a page whose plugin was disabled or removed, or no longer
// ships it, closes.
export function receivePlugins(host: HostKey, plugins: PluginInfo[]): void {
  const { rpc } = coreOf(host).getState()
  if (rpc) forgetPluginPageFiles(rpc)
  // A plugin's panel goes with its view: disabled, removed, or no longer declared. The window lets go
  // of it before the plugin leaves the list, so nothing is shown whose plugin is not there.
  const { utilityPanelOrder, pluginPanelHosts, pluginPage } = useWindow.getState()
  const left = new Set(withoutGonePluginPanels(utilityPanelOrder, plugins))
  const order = utilityPanelOrder.filter((kind) => left.has(kind) || (isPluginPanel(kind) && pluginPanelHosts[kind] !== host))
  if (order.length !== utilityPanelOrder.length) useWindow.setState((w) => utilityPanels(w, order, true))
  if (pluginPage?.host === host && !findPluginPage(plugins, pluginPage)) leavePluginPage()
  coreOf(host).setState({ plugins })
  // The themes and palettes they ship, which this window holds rather than core.
  void syncPluginLooks(host, plugins, coreOf(host).getState().rpc)
}

// With records core cannot read it lists no plugins at all, and the list of an earlier connection
// no longer holds: unknown rather than empty, so nothing the user chose of theirs is dropped.
export function receivePluginsState(host: HostKey, pluginsState: PluginsState): void {
  coreOf(host).setState({ pluginsState, ...(pluginsState.unreadable ? { plugins: null } : {}) })
}

const sameProviderWindow = (a: QuotaAlert, b: QuotaAlert) =>
  a.target.kind === 'provider' && b.target.kind === 'provider' && a.target.id === b.target.id && a.window === b.window

// A restored alert replaces only the warning it ends: another provider's, or the other window's,
// stays until seen.
export function receiveQuotaAlert(host: HostKey, quotaAlert: QuotaAlert): void {
  const { settingsOpen, settingsSection } = useWindow.getState()
  coreOf(host).setState((s) => ({
    quotaAlert,
    ...(quotaAlert.target.kind === 'provider'
      && usePreferences.getState().quotaAdvice
      && !(settingsOpen && settingsSection === 'model-providers')
      ? { providerQuotaAlerts: [...s.providerQuotaAlerts.filter((alert) => !sameProviderWindow(alert, quotaAlert)), quotaAlert] } : {})
  }))
}

export function providerAlertsStillRelevant(alerts: QuotaAlert[], providers: readonly ModelProvider[]): QuotaAlert[] {
  const kept = alerts.filter(({ target }) =>
    target.kind === 'provider' && providers.some((provider) => provider.id === target.id && provider.newApiThreshold != null))
  return kept.length === alerts.length ? alerts : kept
}

const RETRY_MS = 1000
// How to end each host's connection, for a start over and for whoever lets go of a host.
const connections = new Map<HostKey, () => void>()

export function startupDeadline<T>(request: Promise<T>, message = 'initial core data timed out', timeoutMs = 15_000): Promise<T> {
  let deadline: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    request,
    new Promise<never>((_, reject) => { deadline = setTimeout(() => reject(new Error(message)), timeoutMs) })
  ]).finally(() => clearTimeout(deadline))
}

function optionalStartupRead<T>(request: Promise<T>): Promise<T | undefined> {
  return startupDeadline(request).catch(() => undefined)
}

const readingAgentProfiles = new WeakSet<RpcConnection>()

export async function loadAgentProfiles(host: HostKey | null, rpc: RpcConnection): Promise<boolean> {
  if (coreOf(host).getState().rpc !== rpc || readingAgentProfiles.has(rpc)) return false
  readingAgentProfiles.add(rpc)
  const changes = new Map<string, AgentProfile | null>()
  const offChange = rpc.on('agentProfiles.changed', ({ profile }) => changes.set(profile.id, profile))
  const offDelete = rpc.on('agentProfiles.deleted', ({ id }) => changes.set(id, null))
  try {
    const profiles = await optionalStartupRead(rpc.call('agentProfiles.list', {}))
    if (!profiles || coreOf(host).getState().rpc !== rpc) return false
    coreOf(host).setState({ agentProfiles: replaySummaryChanges(profiles, changes), agentProfilesUnavailable: false })
    return true
  } finally {
    offChange()
    offDelete()
    readingAgentProfiles.delete(rpc)
  }
}

const environmentReads = new WeakMap<RpcConnection, Promise<Environment>>()

async function loadEnvironment(host: HostKey, rpc: RpcConnection, refresh = false): Promise<void> {
  const before = coreOf(host).getState().environment
  const request = startupDeadline(rpc.call('system.environment', refresh ? { refresh: true } : {}), 'agent detection timed out',
    // A refresh first runs the user's shell to read PATH, and a slow one is given its time.
    refresh ? 45_000 : undefined)
  environmentReads.set(rpc, request)
  const isCurrent = () => {
    const state = coreOf(host).getState()
    return state.rpc === rpc && state.environment === before && environmentReads.get(rpc) === request
  }
  coreOf(host).setState({ environmentLoadFailed: false })
  try {
    const environment = await request
    if (isCurrent()) coreOf(host).setState({ environment, environmentLoadFailed: false })
  } catch (error) {
    if (!isCurrent()) return
    if (!before) coreOf(host).setState({ environmentLoadFailed: true })
    throw error
  } finally {
    if (environmentReads.get(rpc) === request) environmentReads.delete(rpc)
  }
}

function loadStartupQuota(host: HostKey, rpc: RpcConnection): void {
  const { accounts: previousAccounts, accountUsage: previousUsage } = coreOf(host).getState()
  if (rpc.features.includes('agent-accounts')) void optionalStartupRead(rpc.call('accounts.list', {})).then((accounts) => {
    if (!accounts) return
    coreOf(host).setState((s) => {
      if (s.rpc !== rpc || s.accounts !== previousAccounts) return s
      return { accounts, ...(s.usage && withUsage(usageForKnownAccounts(s.accountUsage, accounts), accounts)) }
    })
  })
  void optionalStartupRead(rpc.call('usage.list', { windowKinds: [...USAGE_WINDOW_KINDS] })).then((usage) => {
    if (!usage) return
    coreOf(host).setState((s) => {
      if (s.rpc !== rpc) return s
      const latest = s.accountUsage.filter((entry) => !previousUsage.includes(entry))
      const readings = [
        ...usage.filter((entry) => !latest.some((one) => one.agent === entry.agent && usageAccount(one) === usageAccount(entry))),
        ...latest
      ]
      // Only this connection's account list can rule out readings for removed accounts.
      const accounts = s.accounts
      return withUsage(accounts && accounts !== previousAccounts ? usageForKnownAccounts(readings, accounts) : readings, accounts)
    })
  })
}

function withSourceInvestigation(sources: SourceDescriptor[], { provider, instance, info }: { provider: string; instance: string; info: AutoInvestigationInfo }): SourceDescriptor[] {
  return sources.map((source) => source.provider === provider ? {
    ...source,
    instances: source.instances.map((entry) => entry.instance === instance ? { ...entry, autoInvestigation: info } : entry)
  } : source)
}

function receiveChatSettings(host: HostKey, rpc: RpcConnection, settings: ChatSettings): void {
  if (coreOf(host).getState().rpc !== rpc) return
  coreOf(host).setState({ chatSettings: settings, chatSettingsStatus: 'ready' })
  if (settings.codingRulesEnabled) watchCodingRules(host)
}

async function loadChatSettings(host: HostKey, rpc: RpcConnection): Promise<void> {
  const before = coreOf(host).getState().chatSettings
  const stillLoading = () => {
    const s = coreOf(host).getState()
    return s.rpc === rpc && s.chatSettings === before && s.chatSettingsStatus === 'loading'
  }
  try {
    const settings = await startupDeadline(rpc.call('system.chatSettings', {}))
    if (stillLoading()) receiveChatSettings(host, rpc, settings)
  } catch (error) {
    if (stillLoading()) coreOf(host).setState({
      chatSettingsStatus: error instanceof RpcError && error.code === RPC_ERROR.methodNotFound ? 'unsupported' : 'failed'
    })
  }
}

export function retryChatSettings(host: HostKey): void {
  const { rpc, chatSettingsStatus } = coreOf(host).getState()
  if (!rpc || chatSettingsStatus !== 'failed') return
  coreOf(host).setState({ chatSettingsStatus: 'loading' })
  void loadChatSettings(host, rpc)
}

// One loop for as long as the window shows the host; survives core restarts (new port and token).
// Ended by what it returns, and started over by a second start. The card of
// waiting requests needs tasks, chats, squads and active runs: it asks for nothing else, and starts
// nothing (the browser host) that the main window already does.
export function startHostConnection(host: HostKey, scope: 'app' | 'requests' | 'pet' = 'app'): () => void {
  connections.get(host)?.()
  placeHost(host)
  let stopped = false

  const full = scope === 'app'
  const withSquads = full || scope === 'requests'
  const withPetContext = scope === 'app' || scope === 'pet'

  let readySeq = 0
  let wakeTimer: (() => void) | null = null
  let activeRpc: RpcConnection | null = null
  let supersedeActiveRpc: (() => void) | null = null
  let connectedEndpoint: { port: number; token: string } | null = null
  let connectingEndpoint: { port: number; token: string } | null = null
  let abortPendingConnect: (() => void) | null = null

  const sameEndpoint = (a: { port: number; token: string } | null, b: { port: number; token: string } | null): boolean =>
    a !== null && b !== null && a.port === b.port && a.token === b.token

  const waitForRetry = (ms: number): Promise<boolean> => new Promise((resolve) => {
    const done = (woken: boolean) => {
      if (wakeTimer === wake) wakeTimer = null
      clearTimeout(timer)
      resolve(woken)
    }
    const wake = () => done(true)
    const timer = setTimeout(() => done(false), ms)
    wakeTimer = wake
  })

  const notifyReady = (raw: unknown) => {
    if (stopped) return
    const parsed = CoreEndpoint.safeParse(raw)
    if (!parsed.success || parsed.data.port < 1 || parsed.data.port > 65535 || parsed.data.token.length === 0) return
    const incoming = { port: parsed.data.port, token: parsed.data.token }
    // Ignore duplicate ready notifications for an already-connected or in-flight endpoint.
    if (sameEndpoint(connectedEndpoint, incoming) || sameEndpoint(connectingEndpoint, incoming)) return
    readySeq += 1
    if (wakeTimer) {
      wakeTimer()
      return
    }
    // Abandon an in-flight connect attempt to a stale endpoint (for example, PID reuse on a closed
    // port) as soon as main announces a newer core endpoint.
    if (connectingEndpoint && !sameEndpoint(connectingEndpoint, incoming)) {
      abortPendingConnect?.()
      return
    }
    // While connected, confirm via resolveCoreEndpoint() that main switched to a different core
    // before leaving the live connection (guards against delayed broadcasts or remote fallbacks).
    if (connectedEndpoint && activeRpc && !sameEndpoint(connectedEndpoint, incoming)) {
      const currentRpc = activeRpc
      const currentEndpoint = connectedEndpoint
      void resolveCoreEndpoint(host).then((latest) => {
        if (stopped || activeRpc !== currentRpc) return
        if (latest && !sameEndpoint(currentEndpoint, latest)) {
          supersedeActiveRpc?.()
          currentRpc.close()
        }
      }, () => {})
    }
  }

  const offReady = typeof window !== 'undefined' ? window.antumi?.onCoreReady?.((ready, endpoint) => { if (ready === host) notifyReady(endpoint) }) : undefined
  // Its lists are read again by connecting again, so nothing is kept aside of what was left out.
  const offFreed = onIdsFreed((freed) => {
    if (freed !== host || !activeRpc) return
    const rpc = activeRpc
    readySeq += 1
    supersedeActiveRpc?.()
    rpc.close()
  })
  const stop = () => {
    if (stopped) return
    stopped = true
    offFreed()
    if (connections.get(host) === stop) connections.delete(host)
    offReady?.()
    abortPendingConnect?.()
    supersedeActiveRpc?.()
    activeRpc?.close()
    wakeTimer?.()
  }
  connections.set(host, stop)

  void (async () => {
    let retryMs = RETRY_MS
    for (;;) {
      if (stopped) break
      const readyBefore = readySeq
      const endpoint = await resolveCoreEndpoint(host)
      if (stopped) break
      // A newer core-ready event arrived while resolveCoreEndpoint() was in flight (whether it
      // returned null or a stale endpoint): re-read immediately instead of connecting to old data.
      if (readySeq !== readyBefore) {
        retryMs = RETRY_MS
        continue
      }
      if (!endpoint) {
        coreOf(host).setState({ connection: 'waiting-for-core', connectionError: null, rpc: null })
        const woken = await waitForRetry(RETRY_MS)
        if (stopped) break
        if (woken) retryMs = RETRY_MS
        continue
      }
      const attemptReadySeq = readySeq
      let opened: RpcConnection | null = null
      let aborted = false
      connectingEndpoint = { port: endpoint.port, token: endpoint.token }
      try {
        coreOf(host).setState({ connection: 'connecting' })
        const connectAborted = new Promise<never>((_resolve, reject) => {
          abortPendingConnect = () => {
            aborted = true
            reject(new Error('superseded by newer core endpoint'))
          }
        })
        const attempt = connectRpc(rpcTarget(endpoint), undefined, full ? [PLUGIN_NOTIFICATIONS_READ, PLUGIN_VIEWS_READ, PLUGIN_BADGES_READ, PLUGIN_PAGE_BADGES_READ, PLUGIN_CHAT_CARDS_READ, PLUGIN_PAGE_EVENTS_READ, PLUGIN_QUOTAS_READ, PLUGIN_CHECKINS_READ] : [])
        void attempt.then((late) => { if (aborted || stopped) late.close() }, () => {})
        const rpc = asOffered(await Promise.race([attempt, connectAborted]))
        connectingEndpoint = null
        abortPendingConnect = null
        learnHostId(host, rpc.hostId)
        activeRpc = rpc
        connectedEndpoint = { port: endpoint.port, token: endpoint.token }
        opened = rpc
        let disconnected = false
        const closed = rpc.closed.then(() => {
          disconnected = true
          if (coreOf(host).getState().rpc === rpc) coreOf(host).setState({ rpc: null })
        })
        const superseded = new Promise<void>((resolve) => {
          supersedeActiveRpc = () => {
            disconnected = true
            if (coreOf(host).getState().rpc === rpc) coreOf(host).setState({ rpc: null })
            resolve()
          }
        })
        // The popup and the pet have no plugin list, only the palette the main window chose.
        if (!full) followPluginPalette(host, rpc)
        // What a core says of an id goes into its own store, or, where it is kept by id for the whole
        // window (a chat, its posts and todos, what is selected), is taken only from the id's own host.
        let summariesLoaded = false
        let initialized = false
        const taskChanges = new Map<string, Task | null>()
        const conversationChanges = new Map<string, Conversation | null>()
        let changedSchedules: ScheduledRun[] | null = null
        let changedRoutines: Routine[] | null = null
        const pendingChatSettings: { settings: ChatSettings | null } = { settings: null }
        let runChanges: Map<string, SquadRun | null> | null = null
        let squadChanges: Map<string, Squad | null> | null = null
        let changedPresets: DiscussionPreset[] | null = null
        let changedGroups: AgentGroup[] | null = null
        if (full && rpc.features.includes('agent-groups')) rpc.on('agentGroups.changed', ({ groups }) => {
          if (!initialized) changedGroups = groups
          coreOf(host).setState({ agentGroups: groups })
        })
        if (withPetContext) rpc.on('agentProfiles.changed', ({ profile }) => {
          coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [profile.id]: profile } }))
        })
        if (withPetContext && rpc.features.includes('agent-profile-deletion')) rpc.on('agentProfiles.deleted', ({ id }) => {
          memoryListings.get(rpc)?.delete(id)
          coreOf(host).setState((state) => ({
            agentProfiles: without(state.agentProfiles, id),
            agentMemories: without(state.agentMemories, id),
            agentMemoryPending: without(state.agentMemoryPending, id),
            agentMemoryProblems: without(state.agentMemoryProblems, id)
          }))
        })
        // Only that it changed: listed again where something has shown that agent's memory.
        const pendingMemories = new Map<string, number>()
        if (full) rpc.on('agentMemories.changed', ({ profileId, pending }) => {
          if (pending !== undefined) {
            pendingMemories.set(profileId, pending)
            coreOf(host).setState((s) => ((s.agentMemoryPending[profileId] ?? 0) === pending ? s
              : { agentMemoryPending: pending > 0 ? { ...s.agentMemoryPending, [profileId]: pending } : without(s.agentMemoryPending, profileId) }))
          }
          if (memoryListings.get(rpc)?.has(profileId)) void loadAgentMemories(host, rpc, profileId)
        })
        let readingSources = false
        let sourceListChanged = false
        const sourceInvestigationChanges = new Map<string, Parameters<typeof withSourceInvestigation>[1]>()
        let sourceUpdateChanges: SourceUpdateSummary[] | null = null
        const pullRequestChanges: CoreState['pullRequests'] = {}
        let inboxChanges: CoreState['inboxes'] | null = null
        let discussionChanges: Map<string, Discussion | null> | null = null
        coreOf(host).setState({
          attentionSummaryLoading: true, attentionSummaryError: null, agentCli: {},
          ...(full ? { accounts: null, usage: null, accountUsage: [] } : {})
        })
        if (withSquads) rpc.on('squads.changed', ({ squad }) => {
          if (isOthers(host, squad.id)) return
          squadChanges?.set(squad.id, squad)
          coreOf(host).setState((state) => ({ squads: { ...state.squads, [squad.id]: squad } }))
        })
        rpc.on('squads.runChanged', ({ run }) => {
          if (isOthers(host, run.taskId)) return
          runChanges?.set(run.id, run)
          coreOf(host).setState((state) => ({ squadRuns: { ...state.squadRuns, [run.id]: run } }))
        })
        if (full) rpc.on('git.changed', () => coreOf(host).setState((s) => ({ gitRevision: s.gitRevision + 1 })))
        rpc.on('tasks.changed', ({ task }) => {
          if (isOthers(host, task.id)) return
          if (!summariesLoaded) taskChanges.set(task.id, task)
          coreOf(host).setState((s) => ({ tasks: { ...s.tasks, [task.id]: task } }))
        })
        // A deletion notification is authoritative even when a list failed to load.
        const forgetSidebarOrder = (id: string) => {
          if (!full) return
          const current = useHostPreferences.of(host).getState().conversationSidebarOrder
          const next = removeSidebarItem(current, id)
          if (next !== current) setHostPreference(host, 'conversationSidebarOrder', next)
        }
        rpc.on('tasks.deleted', ({ id }) => {
          if (isOthers(host, id)) return
          forgetSidebarOrder(id)
          if (!summariesLoaded) taskChanges.set(id, null)
          if (useWindow.getState().selectedId === id) useWindow.setState({ selectedId: null })
          coreOf(host).setState((s) => ({ tasks: without(s.tasks, id), squadRuns: Object.fromEntries(Object.entries(s.squadRuns).filter(([, run]) => run.taskId !== id)) }))
        })
        rpc.on('conversations.changed', ({ conversation }) => {
          if (isOthers(host, conversation.id)) return
          if (!summariesLoaded) conversationChanges.set(conversation.id, conversation)
          coreOf(host).setState((s) => ({
            conversations: { ...s.conversations, [conversation.id]: conversation },
            ...(workFailureRecovered(s.workFailure, s.workFailureAfterTurn, conversation) ? { workFailure: null, workFailureAfterTurn: null } : {}),
            ...(finishedUnseen(useWindow.getState(), s, s.conversations[conversation.id], conversation) ? { unseen: { ...s.unseen, [conversation.id]: true } } : {})
          }))
          if (summariesLoaded && conversation.taskId && coreOf(host).getState().tasks[conversation.taskId]?.sourceInvestigationConversationId === conversation.id) {
            if (savedPanes()?.includes(conversation.id)) setSplitPanes(null)
            const { section, selectedConversationId } = useWindow.getState()
            if (section === 'conversations' && selectedConversationId === conversation.id) selectTask(conversation.taskId, 'chat')
          }
        })
        rpc.on('conversations.deleted', ({ id }) => {
          if (isOthers(host, id)) return
          forgetSidebarOrder(id)
          if (useWindow.getState().overviewChat?.id === id) closeOverviewChat()
          if (full) forgetDiffCommentDrafts(id)
          forgetFileTabs(host, fileScopeKey({ conversationId: id, roots: [] }))
          // A column whose conversation went leaves the other on its own, in front where it was.
          const panes = savedPanes()
          const other = panes?.includes(id) ? closePane(panes, id) : null
          if (panes?.includes(id)) usePreferences.setState({ splitPanes: [], splitLast: [] })
          if (!summariesLoaded) conversationChanges.set(id, null)
          if (useWindow.getState().selectedConversationId === id) useWindow.setState({ selectedConversationId: other })
          coreOf(host).setState((s) => {
            const { [id]: _removed, ...conversations } = s.conversations
            const { [id]: _removedSnapshots, ...conversationRuleSnapshots } = s.conversationRuleSnapshots
            ruleSnapshotListings.get(rpc)?.delete(id)
            return { conversations, conversationRuleSnapshots }
          })
        })
        if (full && rpc.features.includes('quota-alerts')) rpc.on('quota.alert', (alert) => receiveQuotaAlert(host, alert))
        if (full && rpc.features.includes('plugin-host')) rpc.on('plugins.notification', (pluginNotification) => coreOf(host).setState({ pluginNotification }))
        if (full && rpc.features.includes('plugin-views')) rpc.on('plugins.viewChanged', (change) => emitPluginViewChanged(host, change))
        if (full && rpc.features.includes('plugin-page-events')) rpc.on('plugins.pageEvents', (events) => emitPluginPageEvents(host, events))
        if (full && rpc.features.includes('plugin-badges')) {
          // What changes while the first listing is on its way is applied after it, not lost under it.
          let listed = false
          const early: PluginBadgesChange[] = []
          rpc.on('plugins.badgesChanged', (change) => { if (listed) receiveBadgesChange(host, change); else early.push(change) })
          void rpc.call('plugins.badges', {}).then(({ badges }) => {
            // Not the store's rpc: that is set only once the lists below arrive, after this reply.
            if (disconnected) return
            receiveBadges(host, badges)
            for (const change of early) receiveBadgesChange(host, change)
          }).catch(() => {}).finally(() => { listed = true })
        }
        if (full && rpc.features.includes(PLUGIN_PAGE_BADGES_FEATURE)) {
          // What changes while the first listing is on its way is applied after it, not lost under it.
          let listed = false
          const early: PluginPageBadgesChange[] = []
          rpc.on('plugins.pageBadgesChanged', (change) => { if (listed) receivePageBadgesChange(host, change); else early.push(change) })
          void rpc.call('plugins.pageBadges', {}).then(({ badges }) => {
            if (disconnected) return
            receivePageBadges(host, badges)
            for (const change of early) receivePageBadgesChange(host, change)
          }).catch(() => {}).finally(() => { listed = true })
        }
        if (full && rpc.features.includes(PLUGIN_QUOTAS_FEATURE)) {
          // Each carries them all, so a change heard before the first listing arrives is the newer.
          let heard = false
          rpc.on('plugins.quotasChanged', ({ quotas }) => { heard = true; receivePluginQuotas(host, quotas) })
          void rpc.call('plugins.quotas', {}).then(({ quotas }) => { if (!disconnected && !heard) receivePluginQuotas(host, quotas) }).catch(() => {})
        } else if (full) receivePluginQuotas(host, [])
        if (full && rpc.features.includes(PLUGIN_CHECKINS_FEATURE)) {
          let heard = false
          rpc.on('plugins.checkinsChanged', ({ checkins }) => { heard = true; receivePluginCheckins(host, checkins) })
          void rpc.call('plugins.checkins', {}).then(({ checkins }) => { if (!disconnected && !heard) receivePluginCheckins(host, checkins) }).catch(() => {})
        } else if (full) receivePluginCheckins(host, [])
        if (withPetContext) rpc.on('conversations.workFailed', (workFailure) => {
          if (isOthers(host, workFailure.conversationId)) return
          coreOf(host).setState((s) => ({ workFailure, workFailureAfterTurn: lastTurnKey(s.conversations[workFailure.conversationId]) }))
        })
        rpc.on('conversations.chatItems', ({ conversationId, items, replaceStage }) => { if (!isOthers(host, conversationId)) receiveChatItems(conversationId, items, replaceStage) })
        rpc.on('conversations.chatDelta', ({ conversationId, stageId, itemId, append }) => { if (!isOthers(host, conversationId)) receiveChatDelta(conversationId, stageId, itemId, append) })
        if (full) rpc.on('browser.changed', ({ status }) => coreOf(host).setState({ browser: status }))
        if (full && rpc.features.includes('browser')) rpc.on('browser.showTab', ({ tabId }) => showBrowserTab(host, tabId))
        if (full) rpc.on('system.awakeChanged', ({ status }) => coreOf(host).setState({ awake: status }))
        if (full && followsDevices(host, rpc)) rpc.on('devices.changed', ({ status }) => receiveDevices(host, status))
        if (full) rpc.on('system.chatSettingsChanged', ({ settings }) => {
          if (summariesLoaded) receiveChatSettings(host, rpc, settings)
          else pendingChatSettings.settings = settings
        })
        if (full) rpc.on('system.agentCliChanged', ({ status }) => coreOf(host).setState((s) => ({ agentCli: mergeCliStatuses(s.agentCli, [status]) })))
        if (full) rpc.on('system.environmentChanged', ({ environment }) => coreOf(host).setState({ environment, environmentLoadFailed: false }))
        if (full) rpc.on('browser.tabsChanged', ({ conversationId, tabs }) => receiveBrowserTabs(host, conversationId, tabs))
        if (full) rpc.on('usage.changed', ({ usage }) =>
          coreOf(host).setState((s) => withUsage([...s.accountUsage.filter((entry) => entry.agent !== usage.agent || usageAccount(entry) !== usageAccount(usage)), usage], s.accounts))
        )
        if (full) rpc.on('accounts.changed', ({ accounts }) => coreOf(host).setState((s) => ({
          accounts,
          // A reading of an account removed goes with it.
          ...withUsage(usageForKnownAccounts(s.accountUsage, accounts), accounts)
        })))
        // A sign-in meant to add an account signed in as one already there and was dropped: say why, by the
        // other account's name, since the new one is gone from the list before anyone could read a mark on it.
        if (full) rpc.on('accounts.notice', ({ agent, same }) => {
          const other = coreOf(host).getState().accounts?.accounts.find((each) => each.agent === agent && each.id === same)
          showError(t('AgentAccounts.duplicate', { value1: other ? accountName(other, hostPlace(host)) : same, value2: agentLabel(agent) }))
        })
        if (full) rpc.on('sources.listChanged', ({ sources }) => {
          if (readingSources) {
            sourceListChanged = true
            sourceInvestigationChanges.clear()
          }
          coreOf(host).setState({ sources })
        })
        if (full) rpc.on('sources.autoInvestigationChanged', ({ run, ...change }) => {
          if (readingSources && !sourceListChanged) sourceInvestigationChanges.set(inboxKey(change), change)
          coreOf(host).setState((s) => ({
            sources: s.sources && withSourceInvestigation(s.sources, change),
            ...(run && (sourceRunStop(run) || expiredQuestion(run) || reworkNotice(run)) ? { sourceRunStopped: run } : {})
          }))
        })
        // The last shell exiting puts the panel away, as closing the last tab would.
        if (full) rpc.on('terminals.changed', ({ terminals }) => {
          receiveTerminals(host, terminals)
          if (hostKeys().every((each) => coreOf(each).getState().terminals.length === 0)) useWindow.setState((w) => (w.terminalPanelOpen ? hiddenUtilityPanel(w, 'terminal') : {}))
        })
        if (full) rpc.on('terminalCommands.changed', ({ commands }) => coreOf(host).setState({ terminalCommands: commands }))
        if (full) rpc.on('bookmarks.changed', ({ bookmarks }) => coreOf(host).setState({ bookmarks }))
        if (full) rpc.on('browserHistory.changed', () => coreOf(host).setState((s) => ({ browserHistoryVersion: s.browserHistoryVersion + 1 })))
        if (full) rpc.on('chatCommands.changed', ({ commands }) => coreOf(host).setState({ chatCommands: commands }))
        if (full && rpc.features.includes('coding-rules')) {
          rpc.on('codingRules.changed', ({ rules }) => {
            codingRulesVersion.set(rpc, (codingRulesVersion.get(rpc) ?? 0) + 1)
            codingRulesLoaded.add(rpc)
            coreOf(host).setState({ codingRules: rules })
            // Refresh stale flags for any conversation whose rule snapshots are currently watched.
            const watched = ruleSnapshotListings.get(rpc)
            if (watched) for (const conversationId of watched.keys()) void loadConversationRuleSnapshots(host, rpc, conversationId)
          })
          rpc.on('codingRules.snapshotsChanged', ({ conversationId }) => {
            if (ruleSnapshotListings.get(rpc)?.has(conversationId)) void loadConversationRuleSnapshots(host, rpc, conversationId)
          })
        }
        if (full) rpc.on('skills.changed', ({ repos }) => coreOf(host).setState({ skillRepos: repos }))
        if (full) rpc.on('mcpServers.changed', ({ servers }) => coreOf(host).setState({ mcpServers: servers }))
        if (full) rpc.on('modelProviders.changed', ({ providers }) => coreOf(host).setState((s) => ({
          modelProviders: providers,
          providerQuotaAlerts: providerAlertsStillRelevant(s.providerQuotaAlerts, providers)
        })))
        let pluginsChanged = false
        if (full) rpc.on('plugins.changed', ({ plugins, state }) => { pluginsChanged = true; receivePlugins(host, plugins); if (state) receivePluginsState(host, state) })
        if (full) rpc.on('schedules.changed', ({ runs }) => {
          if (!initialized) changedSchedules = runs
          coreOf(host).setState({ schedules: runs })
        })
        if (full) rpc.on('routines.changed', ({ routines }) => {
          if (!initialized) changedRoutines = routines
          coreOf(host).setState({ routines })
        })
        if (full) rpc.on('discussions.changed', ({ discussion }) => {
          if (isOthers(host, discussion.id)) return
          discussionChanges?.set(discussion.id, discussion)
          coreOf(host).setState((s) => ({ discussions: { ...s.discussions, [discussion.id]: discussion } }))
        })
        if (full) rpc.on('discussions.deleted', ({ id }) => {
          if (isOthers(host, id)) return
          forgetSidebarOrder(id)
          discussionChanges?.set(id, null)
          forgetDiscussionPosts(id)
          saveDiscussionComposerDraft(id, EMPTY_DISCUSSION_DRAFT)
          const { selectedDiscussionId, saveDiscussionPresetTarget } = useWindow.getState()
          if (saveDiscussionPresetTarget?.id === id) closeSaveDiscussionPreset()
          if (selectedDiscussionId === id) useWindow.setState({ selectedDiscussionId: null })
          coreOf(host).setState((s) => ({ discussions: without(s.discussions, id) }))
        })
        if (full && rpc.features.includes('discussion-presets')) rpc.on('discussionPresets.changed', ({ presets }) => {
          if (!initialized) changedPresets = presets
          coreOf(host).setState({ discussionPresets: presets })
        })
        if (full) rpc.on('discussions.posts', ({ discussionId, posts }) => { if (!isOthers(host, discussionId)) receiveDiscussionPosts(discussionId, posts) })
        if (full) rpc.on('todos.changed', ({ conversationId, groups }) => { if (!isOthers(host, conversationId)) receiveTodos(conversationId, groups) })
        if (full) rpc.on('pullRequests.changed', ({ taskId, links }) => {
          if (isOthers(host, taskId)) return
          if (!initialized) pullRequestChanges[taskId] = links
          coreOf(host).setState((s) => ({ pullRequests: { ...s.pullRequests, [taskId]: links } }))
        })
        if (full) rpc.on('sources.updatesChanged', ({ summaries }) => { sourceUpdateChanges = summaries; coreOf(host).setState({ sourceUpdates: Object.fromEntries(summaries.map((summary) => [`${summary.target.kind}:${summary.target.id}`, summary])) }) })
        if (full) rpc.on('sources.writebackChanged', ({ writeback }) => coreOf(host).setState((s) => ({ sourceWriteback: { ...s.sourceWriteback, [`${writeback.target.kind}:${writeback.target.id}`]: writeback } })))
        if (full) rpc.on('sources.inboxChanged', ({ inbox }) => {
          const key = inboxKey(inbox)
          if (inboxChanges) inboxChanges[key] = inbox
          coreOf(host).setState((s) => ({ inboxes: { ...s.inboxes, [key]: inbox } }))
        })
        if (full) rpc.on('sources.loginPrompt', ({ flowId, promptId, prompt }) => patchLogin(host, flowId, () => ({ prompt: { promptId, prompt } })))
        if (full) rpc.on('sources.loginNotice', ({ flowId, notice }) => patchLogin(host, flowId, (login) => ({ notices: [...login.notices, notice] })))
        if (full) rpc.on('sources.loginFinished', ({ flowId, account, problem }) =>
          patchLogin(host, flowId, () => ({ prompt: null, result: { account, problem } }))
        )
        let summaryError: string | null = null
        const [tasks, conversations] = await startupDeadline(Promise.all([
          rpc.call('tasks.list', {}),
          fetchAttentionSummaries(rpc).catch((error) => { summaryError = error instanceof Error ? error.message : String(error); return null })
        ]))
        if (disconnected) throw new Error('connection closed')
        const supportsChatSettings = full && rpc.features.includes('prompt-suggestions')
        const supportsProfiles = withPetContext && rpc.features.includes('agent-profiles')
        if (full) loadStartupQuota(host, rpc)
        const { settings: changedChatSettings } = pendingChatSettings
        coreOf(host).setState((s) => ({
          rpc, connection: 'connected', connectionError: null,
          chatSettings: changedChatSettings,
          chatSettingsStatus: changedChatSettings ? 'ready' : supportsChatSettings ? 'loading' : 'unsupported',
          ...(full && !rpc.features.includes('model-providers') ? { modelProviders: [], providerQuotaAlerts: [] } : {}),
          tasks: replaySummaryChanges(tasks, taskChanges),
          conversations: replaySummaryChanges(Object.values(conversations ? keepMembers(rpc, s.conversations, conversations) : s.conversations), conversationChanges),
          ...(rpc.features.includes('squads') ? {} : { squads: {}, squadRuns: {} }),
          ...(full && rpc.features.includes('discussions') ? {} : { discussions: {} }),
          agentProfilesUnavailable: supportsProfiles,
          ...(supportsProfiles ? {} : { agentProfiles: {} }),
          attentionSummaryMode: attentionSummaryMode(rpc), attentionSummaryLoading: false, attentionSummaryError: summaryError
        }))
        summariesLoaded = true
        if (changedChatSettings?.codingRulesEnabled) watchCodingRules(host)
        if (supportsChatSettings && !changedChatSettings) void loadChatSettings(host, rpc)
        taskChanges.clear()
        conversationChanges.clear()
        if (conversations) void loadMemberSummaries(host, rpc)
        retryMs = RETRY_MS
        if (rpc.features.includes('squads')) {
          const changes = runChanges = new Map()
          void optionalStartupRead(rpc.call('squads.activeRuns', {})).then((runs) => {
            runChanges = null
            if (!runs) return
            const merged = replaySummaryChanges(runs, changes)
            coreOf(host).setState((s) => s.rpc !== rpc ? s : {
              squadRuns: Object.fromEntries(Object.entries(merged).filter(([, run]) => s.tasks[run.taskId]))
            })
          })
        }
        if (supportsProfiles) void loadAgentProfiles(host, rpc)
        if (withSquads && rpc.features.includes('squads')) {
          const changes = squadChanges = new Map()
          void optionalStartupRead(rpc.call('squads.list', {})).then((squads) => {
            squadChanges = null
            if (squads) coreOf(host).setState((s) => s.rpc !== rpc ? s : { squads: replaySummaryChanges(squads, changes) })
          })
        }
        if (full && rpc.features.includes('discussions')) {
          const changes = discussionChanges = new Map()
          void optionalStartupRead(rpc.call('discussions.list', {})).then((discussions) => {
            discussionChanges = null
            if (discussions) coreOf(host).setState((s) => s.rpc !== rpc ? s : { discussions: replaySummaryChanges(discussions, changes) })
          })
        }
        const beforeOptionalReads = coreOf(host).getState()
        if (full) void optionalStartupRead(rpc.call('terminals.list', {})).then((terminals) => {
          if (!terminals) return
          // A terminal change received during the read is newer than its snapshot.
          const s = coreOf(host).getState()
          if (s.rpc !== rpc || s.terminals !== beforeOptionalReads.terminals) return
          receiveTerminals(host, terminals)
        })
        if (full && rpc.features.includes('model-providers')) void optionalStartupRead(rpc.call('modelProviders.list', {})).then((providers) => {
          if (!providers) return
          coreOf(host).setState((s) => s.rpc === rpc && s.modelProviders === beforeOptionalReads.modelProviders
            ? { modelProviders: providers, providerQuotaAlerts: providerAlertsStillRelevant(s.providerQuotaAlerts, providers) }
            : s)
        })
        // Asked only of a core that has one, and never waited for: it starts the host when it is down.
        if (full && rpc.features.includes('browser')) void rpc.call('browser.status', {}).then((status) => coreOf(host).setState({ browser: status })).catch(() => {})
        if (full && rpc.features.includes('bookmarks')) void rpc.call('bookmarks.list', {}).then((bookmarks) => coreOf(host).setState({ bookmarks })).catch(() => {})
        if (full && followsDevices(host, rpc)) void rpc.call('devices.status', {}).then((status) => receiveDevices(host, status)).catch(() => {})
        if (full && rpc.features.includes('keep-awake')) void rpc.call('system.awakeStatus', {}).then((awake) => coreOf(host).setState({ awake })).catch(() => {})
        // What is left to do everywhere, for the overview; todos.changed keeps it current.
        if (full && rpc.features.includes('todo-overview')) void rpc.call('todos.open', {}).then((open) => open.forEach(({ conversationId, groups }) => { if (!isOthers(host, conversationId)) receiveTodos(conversationId, groups) })).catch(() => {})
        if (full && rpc.features.includes('chat-commands')) void rpc.call('chatCommands.list', {}).then((chatCommands) => coreOf(host).setState({ chatCommands })).catch(() => {})
        if (full && rpc.features.includes('skills-library')) void rpc.call('skills.list', {}).then((skillRepos) => coreOf(host).setState({ skillRepos })).catch(() => {})
        if (full && rpc.features.includes('mcp-servers')) void rpc.call('mcpServers.list', {}).then((mcpServers) => coreOf(host).setState({ mcpServers })).catch(() => {})
        // A list that answers after a change was announced would be the older of the two.
        if (full && rpc.features.includes('plugins')) {
          followPluginLanguage(rpc)
          void rpc.call('plugins.list', { language: getLanguage() }).then((plugins) => { if (!pluginsChanged) receivePlugins(host, plugins) }).catch(() => {})
        }
        if (full && rpc.features.includes('plugin-state')) void rpc.call('plugins.state', {}).then((state) => { if (coreOf(host).getState().rpc === rpc) receivePluginsState(host, state) }).catch(() => {})
        if (full && rpc.features.includes('environment')) void loadEnvironment(host, rpc).catch(() => {})
        if (full) {
          readingSources = true
          void optionalStartupRead(rpc.call('sources.list', {})).then((sources) => {
            readingSources = false
            if (!sourceListChanged) coreOf(host).setState((s) => {
              if (s.rpc !== rpc || (!sources && s.sources)) return s
              return { sources: [...sourceInvestigationChanges.values()].reduce(withSourceInvestigation, sources ?? []) }
            })
            sourceInvestigationChanges.clear()
          })
          // Counted once here; what changed while it was on its way is the newer.
          const countsPending = rpc.features.includes('agent-memory-pending')
          if (!countsPending) coreOf(host).setState({ agentMemoryPending: {} })
          else void optionalStartupRead(rpc.call('agentMemories.pending', {})).then((read) => {
            if (!read || coreOf(host).getState().rpc !== rpc) return
            coreOf(host).setState({ agentMemoryPending: Object.fromEntries(Object.entries({ ...read.counts, ...Object.fromEntries(pendingMemories) }).filter(([, count]) => count > 0)) })
          })
          inboxChanges = {}
          void optionalStartupRead(rpc.call('sources.inbox', {})).then((inboxes) => {
            const changes = inboxChanges
            inboxChanges = null
            if (!inboxes) return
            const currentInboxes = { ...Object.fromEntries(inboxes.map((inbox) => [inboxKey(inbox), inbox])), ...changes }
            if (coreOf(host).getState().rpc !== rpc) return
            coreOf(host).setState({ inboxes: currentInboxes })
            // The page shows every host's: it closes only once none has a tracker.
            const tracked = hostKeys().some((each) => Object.values(coreOf(each).getState().inboxes).some((inbox) => inbox.active))
            if (useWindow.getState().inboxOpen && !tracked) openOverview()
          })
        }
        const [sourceUpdates, pullRequestLinks, terminalCommands, schedules, routines, discussionPresets, agentGroups] = await Promise.all([
          full && rpc.features.includes('source-comments-v1') ? optionalStartupRead(rpc.call('sources.updateSummaries', {})) : undefined,
          full && rpc.features.includes('pull-requests') ? optionalStartupRead(rpc.call('pullRequests.listAll', {})) : undefined,
          full && rpc.features.includes('terminal-commands') ? optionalStartupRead(rpc.call('terminalCommands.list', {})) : undefined,
          full && rpc.features.includes('schedules') ? optionalStartupRead(rpc.call('schedules.list', {})) : undefined,
          full && rpc.features.includes('routines') ? optionalStartupRead(rpc.call('routines.list', {})) : undefined,
          full && rpc.features.includes('discussion-presets') ? optionalStartupRead(rpc.call('discussionPresets.list', {})) : undefined,
          full && rpc.features.includes('agent-groups') ? optionalStartupRead(rpc.call('agentGroups.list', {})) : undefined
        ])
        // A core without pages (an older one, after a restart) has none to show; another host's stays.
        if (coreOf(host).getState().rpc === rpc && useWindow.getState().pluginPage?.host === host && !rpc.features.includes('plugin-pages')) leavePluginPage()
        const pullRequests: Record<string, PullRequestLink[]> = {}
        for (const link of pullRequestLinks ?? []) (pullRequests[link.taskId] ??= []).push(link)
        coreOf(host).setState((s) => {
          // Closing the connection releases pending optional reads without a snapshot.
          if (s.rpc !== rpc) return s
          return {
            schedules: changedSchedules ?? schedules ?? [],
            routines: changedRoutines ?? routines ?? [],
            discussionPresets: changedPresets ?? discussionPresets ?? [],
            agentGroups: changedGroups ?? agentGroups ?? [],
            pullRequests: { ...pullRequests, ...pullRequestChanges },
            sourceUpdates: Object.fromEntries((sourceUpdateChanges ?? sourceUpdates ?? []).map((summary) => [`${summary.target.kind}:${summary.target.id}`, summary])),
            terminalCommands: s.terminalCommands === beforeOptionalReads.terminalCommands ? terminalCommands ?? [] : s.terminalCommands,
            ...(rpc.features.includes('plugins') ? {} : { plugins: null }),
            ...(rpc.features.includes('plugin-state') ? {} : { pluginsState: null })
          }
        })
        initialized = true
        // A core with no plugins has no themes or palettes of theirs to keep.
        if (!rpc.features.includes('plugins')) void syncPluginLooks(host, [], null)
        await Promise.race([closed, superseded])
      } catch (error) {
        // A connection that failed while loading stays open otherwise, one more for every retry.
        opened?.close()
        if (!aborted) {
          const failure = connectionFailure(error)
          // Said once per reason, not every second.
          if (failure !== coreOf(host).getState().connectionError) console.warn('[antumi] cannot use core', error)
          coreOf(host).setState({ connectionError: failure })
        }
      } finally {
        connectingEndpoint = null
        abortPendingConnect = null
        activeRpc = null
        supersedeActiveRpc = null
        connectedEndpoint = null
      }
      if (stopped) break
      // A sign-in belongs to the connection that started it; core has dropped it.
      forgetBadges(host)
      forgetPageBadges(host)
      coreOf(host).setState({ rpc: null, connection: 'connecting', login: null, environment: null, environmentLoadFailed: false, chatSettings: null, chatSettingsStatus: 'loading', codingRules: [], conversationRuleSnapshots: {} })
      if (readySeq !== attemptReadySeq) {
        retryMs = RETRY_MS
        continue
      }
      const woken = await waitForRetry(retryMs)
      if (stopped) break
      retryMs = woken ? RETRY_MS : Math.min(retryMs * 2, 15_000)
    }
  })()
  return stop
}
