import { holdsSquadResult } from '../attention'
import { t, tr } from '../i18n'
import { useContext, useMemo, useState, type ReactNode } from 'react'
import { focusPaneInput, useCore, useHostKey } from '../core-store'
import { setSchedulesOpen } from '../window-store'
import { composerDraft } from '../composer-drafts'
import { useShortcutLabel } from '../keyboard-shortcuts'
import { approvesPlan, cancelSchedule, openRunsForConversation, runAction, scheduleState } from '../schedules'
import { helperAllowsMode, isHelper, isLocked, isPlanApproval, isWake, proposalName, proposalOf, type ChatItem, type Conversation, type ScheduledRun } from '@antumi/protocol'
import { itemKey } from '../chat-state'
import { toolLabel } from '../chat-tools'
import { useChatSurface, type ChatVariant } from './chat-surface'
import { ArchivedBar } from './ArchivedBar'
import { ChatComposer } from './ChatComposer'
import type { RepairPermission } from './ChatOptionsBar'
import { ManagedComposer } from './ManagedComposer'
import { useAgentCalls } from '../agent-calls'
import { managedInput } from '../managed-input'
import { archiveConversation } from './ConversationActions'
import { ChatPinnedCommands } from './ChatPinnedCommands'
import { PluginButtons } from './PluginButtons'
import { ConversationPullRequests } from './PullRequestStatus'
import { ChatPlanCard } from './ChatPlan'
import { ChatProjects } from './ChatProjects'
import { dockRequests } from '../dock-requests'
import { ProposalCard } from './ProposalCard'
import { ChatApprovalCard, ChatQuestionCard, type RequestItem } from './ChatRequestCards'
import { ChatPaths } from './ChatToolCard'
import { ChatTodosChip } from './ChatTodos'
import { useConversationPane, type ConversationPane } from './conversation-pane'
import { ArrowUpIcon, ClockIcon, CloseIcon } from './icons'
import { useOutOfReach } from '../host-links'
import { changeLineTotals, useChangedFiles } from './Inspector'
import { SourceUpdatesButton } from './SourceUpdatesPanel'
import { DelegationDeliveryWaiting } from './DelegationDelivery'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>
type StateItem = Extract<ChatItem, { kind: 'state' }>

// What the project holds uncommitted, read again whenever a call finishes; a click opens the
// inspector with the files.
function ChangesChip({ conversation, finishedCalls }: { conversation: Conversation; finishedCalls: number }) {
  const surface = useChatSurface()
  const files = useChangedFiles(surface.changes, conversation.updatedAt, finishedCalls)
  const totals = useMemo(() => {
    // New and binary files have no line counts; a row of only those would read +0 −0.
    const counted = files?.filter((file) => file.additions !== null && file.deletions !== null)
    return counted?.length ? changeLineTotals(counted) : null
  }, [files])
  if (!files?.length) return null
  return (
    <button
      type="button"
      className="chat-changes"
      data-tooltip={surface.changesHint}
      onClick={surface.showChanges}
    >
      <span>{tr('ChatDock.filesChanged', { value1: files.length })}</span>
      {totals && (
        <span className="chat-diff-count mono">
          <span className="chat-diff-added">+{totals.added}</span>
          <span className="chat-diff-removed">−{totals.removed}</span>
        </span>
      )}
    </button>
  )
}

// What a waiting request is called on its tab: the call it asks about, or what it asks.
function RequestTabLabel({ item }: { item: RequestItem }) {
  const shorten = useContext(ChatPaths)
  const proposal = item.kind === 'question' ? proposalOf(item) : null
  if (proposal) return <>{t('ProposalCard.tab', { name: proposalName(proposal) })}</>
  if (item.kind === 'question') return <>{tr('ChatDock.question', { value1: item.questions[0]?.header ? ` · ${item.questions[0].header}` : '' })}</>
  if (isPlanApproval(item)) return <>{t('chatTools.plan')}</>
  return <>{toolLabel(item.tool)} <span className="mono">{shorten(item.title)}</span></>
}

// The requests waiting on the user, in the composer's place: one at a time, behind a tab each when
// there are several, so the newest cannot push the rest out of reach. editable: whether a proposal may
// be changed first, in the main window's own forms.
export function PendingRequests({ conversation, pending, tools, modes, escapeToSkip = true, autoFocus = true, editable = false }: { conversation: Conversation; pending: readonly RequestItem[]; tools: ReadonlyMap<string, ToolItem>; modes: readonly string[]; escapeToSkip?: boolean; autoFocus?: boolean; editable?: boolean }) {
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const shown = pending.find((item) => itemKey(item) === activeKey) ?? pending[0]
  const resultHeld = useCore((state) => {
    const run = conversation.squadRunId && state.squadRuns[conversation.squadRunId]
    return !!run && holdsSquadResult(run, conversation)
  })
  if (!shown) return null
  const at = pending.indexOf(shown)
  const proposal = shown.kind === 'question' ? proposalOf(shown) : null
  return (
    <div className="chat-intervention" data-pending-hotkey-scope>
      {pending.length > 1 && (
        <div className="chat-intervention-tabs" role="tablist" aria-label={t('ChatDock.requestsAwaitingYourResponse')}>
          {pending.map((item) => (
            <button
              key={itemKey(item)}
              type="button"
              role="tab"
              aria-selected={item === shown}
              className="chat-intervention-tab"
              onClick={() => setActiveKey(itemKey(item))}
            >
              <RequestTabLabel item={item} />
            </button>
          ))}
          <span className="chat-intervention-count">{at + 1} / {pending.length}</span>
        </div>
      )}
      {shown.kind === 'question'
        ? proposal ? <ProposalCard key={itemKey(shown)} conversationId={conversation.id} item={shown} proposal={proposal} editable={editable} />
        : <ChatQuestionCard resultHeld={resultHeld} key={itemKey(shown)} conversationId={conversation.id} item={shown} escapeToSkip={escapeToSkip} autoFocus={autoFocus} />
        : isPlanApproval(shown)
          ? <ChatPlanCard key={itemKey(shown)} conversationId={conversation.id} item={shown} modes={modes} escapeToStop={escapeToSkip} />
          : <ChatApprovalCard singleApproval={Boolean(conversation.helperOf)} key={itemKey(shown)} conversationId={conversation.id} item={shown} tool={shown.toolItemId ? tools.get(shown.toolItemId) : undefined} autoFocus={autoFocus} conversation={conversation} />}
    </div>
  )
}

// What is scheduled to go on in this chat later, above the composer, each to manage or cancel. A
// run that is to approve the waiting plan stands in for the plan card, so it offers the way back.
function ChatSchedules({ runs, planWaiting }: { runs: readonly ScheduledRun[]; planWaiting: boolean }) {
  const host = useHostKey()
  if (runs.length === 0) return null
  const now = Date.now()
  return (
    <>
      {runs.map((run) => (
        <div key={run.id} className="chat-queue chat-queue-one chat-queued chat-scheduled">
          <span className="chat-queue-label">{tr(isWake(run) ? 'ChatDock.wake' : 'ChatDock.scheduled', { value1: scheduleState(run, now) })}</span>
          <span className="chat-queued-text" title={runAction(run)}>{runAction(run)}</span>
          <span className="chat-queued-actions">
            {planWaiting && approvesPlan(run) && (
              <button type="button" className="link-button" title={t('ChatDock.handlePlanNowHint')} onClick={() => void cancelSchedule(host, run.id)}>{t('ChatDock.handlePlanNow')}</button>
            )}
            <button type="button" className="chat-queued-action" aria-label={t('ChatDock.manageSchedule')} data-tooltip={t('ChatDock.manageSchedule')} data-tooltip-side="top-end" onClick={() => setSchedulesOpen(true)}><ClockIcon /></button>
            <button type="button" className="chat-queued-action" aria-label={t('ChatDock.cancelSchedule')} data-tooltip={t('ChatDock.cancelSchedule')} data-tooltip-side="top-end" onClick={() => void cancelSchedule(host, run.id)}><CloseIcon /></button>
          </span>
        </div>
      ))}
    </>
  )
}

// The other column's composer, folded to a line: what was being written there, if anything, and the
// keys that bring it to the front.
function PaneReply({ conversationId, pane }: { conversationId: string; pane: ConversationPane }) {
  const shortcut = useShortcutLabel(pane.index === 0 ? 'focus-left' : 'focus-right')
  const draft = composerDraft(conversationId).text.trim().split('\n')[0] ?? ''
  return (
    <button type="button" className="chat-pane-reply" onClick={() => { pane.focus(); focusPaneInput(pane.index) }}>
      <span className="chat-pane-reply-text" data-draft={draft ? true : undefined}>{draft ? t('ChatDock.draft', { draft: draft }) : t('ChatDock.replyInThisPane')}</span>
      {shortcut && <kbd>{shortcut}</kbd>}
    </button>
  )
}

// Everything that waits on the user sits here, above the composer, so it cannot scroll out of view.
export function ChatDock({ conversation, state, pending, tools, finishedCalls, onPrevious, onSendNow, repairPermission, variant = 'full', waiting: others = null }: {
  variant?: ChatVariant
  // What agents working for this chat wait on, answered here (AgentRequests).
  waiting?: ReactNode
  conversation: Conversation
  // The running stage's state; null for an older core or before the stage reports one.
  state: StateItem | null
  pending: readonly RequestItem[]
  tools: ReadonlyMap<string, ToolItem>
  finishedCalls: number
  onPrevious: () => void
  onSendNow: () => void
  repairPermission?: RepairPermission
}) {
  const surface = useChatSurface()
  const outOfReach = useOutOfReach() !== null
  const inspectable = surface.changes !== null
  const runs = openRunsForConversation(useCore((s) => s.schedules), conversation.id)
  const running = conversation.sessionId !== null
  const { shown: offered, holdsComposer: waiting } = dockRequests(pending, running, conversation.chat?.turn ?? null, conversation.chat?.planActionable)
  const planWaiting = pending.some(isPlanApproval)
  // A plan whose approval is scheduled waits on that, not on the user: its card steps aside.
  const answerable = runs.some(approvesPlan) ? offered.filter((item) => !isPlanApproval(item)) : offered
  const archived = conversation.archivedAt != null
  // The column not in front keeps its composer, draft and all, behind a one-line way back to it.
  const pane = useConversationPane()
  const resting = pane !== null && !pane.active
  const delegated = Boolean(conversation.parentConversationId)
  // A member at work for another conversation takes a message into its turn, or an interruption
  // to go on from; one that is done, what else the user wants of it; and nothing else.
  const call = useAgentCalls(conversation.agentCallId ? conversation.parentConversationId ?? null : null, conversation.agentCallId).calls?.find((each) => each.id === conversation.agentCallId) ?? null
  const managed = managedInput(conversation, Boolean(state?.steerable), useCore((s) => s.rpc?.features) ?? [], call)
  // What the header offers to do with the chat goes with the composer.
  const commandsShown = !waiting && !archived && !resting && !delegated
  const composerHidden = waiting || archived || resting || managed !== null
  // Locked down for a chat platform's asker: core speaks in it, the user only reads it.
  if (isLocked(conversation)) return <div className="chat-dock">
    <p className="chat-dock-note muted">{t('ChannelConversation.readOnly')}</p>
  </div>
  return (
    <div className="chat-dock" inert={outOfReach || undefined}>
      {variant === 'full' && <div className="chat-dock-header">
        <ChatProjects conversation={conversation} />
        {running && state && <ChatTodosChip todos={state.todos} />}
        <ConversationPullRequests conversation={conversation} />
        {inspectable && <ChangesChip conversation={conversation} finishedCalls={finishedCalls} />}
        <ChatPinnedCommands conversation={conversation} shown={commandsShown} />
        {commandsShown && <PluginButtons place="composerHeader" target={{ kind: 'conversation', id: conversation.id }} composer={conversation.id} side="top-end" />}
        {surface.sourceUpdates && <SourceUpdatesButton target={surface.sourceUpdates} />}
        <button type="button" className="tool-button" aria-label={t('ChatDock.previousMessage')} data-tooltip={t('ChatDock.previousMessage')} onClick={onPrevious}>
          <ArrowUpIcon />
        </button>
      </div>}
      <ChatSchedules runs={runs} planWaiting={planWaiting} />
      {!archived && <DelegationDeliveryWaiting conversation={conversation} />}
      {!archived && others}
      {!archived && answerable.length > 0 && <PendingRequests editable escapeToSkip={waiting && variant !== 'dialog'} autoFocus={waiting} conversation={conversation} pending={answerable} tools={tools} modes={(state?.permissionModes ?? []).filter((mode) => !isHelper(conversation) || helperAllowsMode(mode))} />}
      {archived && <ArchivedBar kind="conversation" onRestore={() => archiveConversation(conversation.id, false)} />}
      {/* The composer stays mounted while a request or the archive takes its place, so a draft is not lost. */}
      {!delegated && (
        <div className="chat-dock-composer" hidden={composerHidden}>
          <ChatComposer variant={variant} dockHidden={composerHidden} conversation={conversation} state={state} onSendNow={onSendNow} repairPermission={repairPermission} />
        </div>
      )}
      {managed && !waiting && !archived && !resting && <ManagedComposer key={conversation.id} conversation={conversation} way={managed} state={state} />}
      {resting && !waiting && !archived && !delegated && <PaneReply conversationId={conversation.id} pane={pane} />}
    </div>
  )
}
