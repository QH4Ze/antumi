import { ChatBackdrop } from './ChatBackdrop'
import { planNote, taskSurface, teamMemberSurface } from './task-surface'
import { useSourceUpdateSummary } from '../source-updates'
import { useAgentCallsSupported } from '../agent-calls'
import { getLanguage, t, tr } from '../i18n'
import { useHelperSupported } from '../helper-conversations'
import { useEffect, useMemo, useState } from 'react'
import { shortTaskId, type AgentKind } from '@antumi/protocol'
import { usePlans } from '../chat-state'
import { loadConversation, useChatOptionsSupported, useCodingRulesEnabled, useConversationRuleSnapshots, useCore, useWireLogShown, useHostKey } from '../core-store'
import { showTaskChanges, showTaskRules, useWindow } from '../window-store'
import { summarizeConversationRules } from '../coding-rules-presentation'
import { ChatRulesChip } from './ChatRulesChip'
import { agentLabel, STATUS_LABEL } from '../labels'
import { waitingOn } from '../task-waiting'
import { BranchStatus } from './BranchStatus'
import { ConversationChat } from './ConversationChat'
import { primaryProjectName } from './ProjectPicker'
import { DEFAULT_SIDE_PANEL_RATIO } from './side-panel-size'
import { SourceLink } from './SourceLink'
import { StatusIcon } from './StatusIcon'
import { useSquadRuns } from '../squads'
import { TaskInspector } from './TaskInspector'
import { TaskAlerts } from './TaskAlerts'
import { TaskToolbar, useExecutorShown } from './TaskActions'
import { TaskExecutorPicker } from './TaskExecutorPicker'
import { SquadMemberLine } from './SquadMemberLine'
import { RowHostMark } from './HostMark'
import { OutOfReachNotice, useChatBlank } from './OutOfReach'
import { useOutOfReach } from '../host-links'
import { Spinner } from './Spinner'
import { useTaskHandoff } from './TaskHandoff'
import { useTodosShown } from '../conversation-todos'
import { PullRequestStatus } from './PullRequestStatus'
import { livePullRequests, usePullRequests } from '../pull-requests'
import { WorkingSummary } from './WorkingSummary'
import { squadStatusLabel, useTaskActivity } from '../work-activity'
import { PluginBadges } from './PluginBadges'

// A started task: its chat, the task's own header and toolbar above, and the task's inspector beside
// it with the plans its agent proposed.
export function TaskChat({ taskId }: { taskId: string }) {
  const host = useHostKey()
  const task = useCore((s) => s.tasks[taskId])
  const tasks = useCore((s) => s.tasks)
  const runs = useSquadRuns(taskId)
  const activity = useTaskActivity(task)
  const pullRequests = livePullRequests(usePullRequests(taskId))
  const memberChatId = useWindow((state) => state.taskMemberConversationId)
  const setMemberChatId = (id: string | null) => useWindow.setState({ taskMemberConversationId: id })
  const memberConversation = useCore((state) => memberChatId ? state.conversations[memberChatId] : undefined)
  const conversationId = task?.conversationId ?? null
  const conversation = useCore((s) => (conversationId ? s.conversations[conversationId] : undefined))
  const blank = useChatBlank(memberChatId ?? conversationId)
  const delegationSupported = useAgentCallsSupported(conversation)
  const helperSupported = useHelperSupported(conversation)
  const inspectorOpen = useWindow((s) => s.inspectorOpen)
  const starting = useCore((s) => s.startingTasks.includes(taskId))
  const bypassable = useChatOptionsSupported()
  const [sidePanelRatio, setSidePanelRatio] = useState(DEFAULT_SIDE_PANEL_RATIO)
  const plans = usePlans(conversationId ?? '')
  const wire = useWireLogShown() && conversationId !== null
  const todosShown = useTodosShown() && conversationId !== null
  const codingRulesEnabled = useCodingRulesEnabled() && conversationId !== null
  const ruleSnapshots = useConversationRuleSnapshots(codingRulesEnabled ? conversationId : null)
  const rulesVisible = codingRulesEnabled && summarizeConversationRules(ruleSnapshots, Boolean(conversation?.codingRulesDisabled)).visible
  const handoff = useTaskHandoff(task)
  const sourceUpdates = useSourceUpdateSummary(task?.source ? { kind: 'task', id: taskId } : null)
  const { open: openHandoff } = handoff
  const handoffNow = handoff.available && handoff.blocker === null
  const executorShown = useExecutorShown(task)
  const outOfReach = useOutOfReach() !== null

  useEffect(() => {
    if (memberChatId && !memberConversation) void loadConversation(host, memberChatId)
    if (conversationId && !conversation) void loadConversation(host, conversationId)
  }, [conversationId, conversation, memberChatId, memberConversation, host])

  // Handed in for review, the task opens on what it changed.
  const status = task?.status
  useEffect(() => {
    if (status === 'review') showTaskChanges()
  }, [status])

  const squad = useCore((s) => (task?.squadId ? s.squads[task.squadId] ?? null : null))
  const surface = useMemo(
    () => (task ? taskSurface(task, tasks, conversation?.planOnly ?? false, bypassable, handoffNow ? (agent?: AgentKind) => openHandoff(agent) : null, squad) : null),
    [task, tasks, conversation?.planOnly, bypassable, handoffNow, openHandoff, squad, getLanguage()]
  )
  if (!task || !surface) {
    return null
  }
  const worktree = task.repos.some((repo) => repo.worktreePath !== null)
  const showInspector = inspectorOpen && (delegationSupported || helperSupported || worktree || runs.length > 0 || plans.length > 0 || wire || todosShown || sourceUpdates || rulesVisible)

  return (
    <section className="detail terminal-view" aria-label={t('TaskChat.chat', { value1: task.title })}>
      <ChatBackdrop />
      <header className="detail-header task-terminal-header">
        <StatusIcon status={task.status} waiting={waitingOn(task, tasks)} decorative />
        <div className="task-header-text">
          <span className="terminal-view-title" title={task.title}>
            {task.title}
          </span>
          <div className="task-header-line">
            {memberChatId ? (
              <SquadMemberLine runs={runs} conversationId={memberChatId} onBack={() => setMemberChatId(null)} />
            ) : (
              <>
                {/* What is only read, cut off at its end in a narrow window; what is clicked for more stays whole after it. */}
                <div className="task-header-facts">
                  <span className="status-pill" data-status={task.status}>
                    {squadStatusLabel(task, runs[0]) ?? STATUS_LABEL[task.status]}
                  </span>
                  <TaskAlerts task={task} />
                  {conversation?.planOnly && <span className="task-tag task-tag-refining">{task.squadId ? t('TaskChat.leaderIsPlanning') : t('TaskChat.readOnlyPlanning')}</span>}
                  {executorShown
                    ? <span className="task-steps" inert={outOfReach}><TaskExecutorPicker task={task} bare /></span>
                    : task.agent && <span className="muted">{agentLabel(task.agent)}</span>}
                  {task.repos.length > 0 && (
                    <span className="muted" title={task.repos.map((repo) => repo.path).join('\n')}>
                      {primaryProjectName(host, task.repos.map((repo) => repo.path))}
                    </span>
                  )}
                  <RowHostMark />
                  <BranchStatus target={{ kind: 'task', id: task.id }} updatedAt={task.updatedAt} />
                  {conversation && <ChatRulesChip conversation={conversation} onOpen={showTaskRules} />}
                  <span className="muted mono">{shortTaskId(task.id)}</span>
                  <PluginBadges kind="task" id={task.id} />
                </div>
                <SourceLink source={task.source} />
                {pullRequests.map(link => <PullRequestStatus key={link.repoPath} link={link} movedAt={task.updatedAt} place="header" />)}
                {task.squadId && activity && (
                  <button type="button" className="working-chip" title={t('TaskChat.viewSquadInInspector')} onClick={() => useWindow.setState({ inspectorOpen: true, taskInspectorTab: 'squad' })}>
                    <WorkingSummary activity={activity} detail={false} />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <TaskToolbar task={task} view="chat" chat={memberChatId ? memberConversation ?? null : undefined} />
      </header>
      <OutOfReachNotice blank={blank} />
      <div className="terminal-body">
        {memberChatId ? (
          memberConversation ? <ConversationChat conversation={memberConversation} surface={teamMemberSurface(surface, memberConversation)} /> : <p className="muted">{t('TaskChat.loadingMemberConversation')}</p>
        ) : conversation ? (
          <ConversationChat conversation={conversation} surface={surface} />
        ) : starting ? (
          // Before core has the chat: it is getting the code and the agent ready, which can take a while.
          <div className="task-chat-starting" role="status">
            <Spinner />
            <span>{tr('TaskChat.startingSyncingCodeAndPreparingWorkspaceThisMay', { value1: task.agent ? agentLabel(task.agent) : 'Agent' })}</span>
          </div>
        ) : (
          <p className="terminal-view-empty muted">{t('TaskChat.loadingChatHistory')}</p>
        )}
        {showInspector && (
          <TaskInspector
            task={task}
            squadRuns={runs}
            onMemberConversation={setMemberChatId}
            widthRatio={sidePanelRatio}
            onWidthRatioChange={setSidePanelRatio}
            plans={plans}
            planNote={(item) => planNote(task, item)}
            wire={wire}
          />
        )}
      </div>
    </section>
  )
}
