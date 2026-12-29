import { SupportActions } from './ContactAuthor'
import { getLanguage, localized, t, tr } from '../i18n'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { RpcError, type ChatDecision } from '@antumi/protocol'
import { quickApproval, type ActionableItem } from '../attention'
import {
  openAttentionItem, openConversationTarget, refreshAttentionSummaries, selectConversation, selectTask, showView, keepsStats, perform,
  useOverview, useCore, usePerform, useHostKey
} from '../core-store'
import { agentHome } from '../agent-home'
import { type OverviewFilter, setOverviewFilter, setOverviewScroll, setOverviewView, setRoutinesOpen, setSchedulesOpen, useWindow } from '../window-store'
import { DashboardPanel } from './DashboardPanel'
import { Segmented } from './SettingsControls'
import { getAllTodos, receiveTodos, useAllTodos, useTodoOverviewShown } from '../conversation-todos'
import {
  classifyBatchFailures, completeOverviewTodos, filterOverviewTodos, groupTodosByProject, overviewTodos,
  pruneTodoSelection, selectableTodoTargets, selectedConversationCount, todoKey,
  type TodoCheckOutcome, type TodoEntry, type TodoGrouping, type TodoOwnerFilter, type TodoTarget, type TodoProjectGroup
} from '../overview-todos'
import { KeepChecked, openTodos, TodoLineView, type TodoBatchControl } from './TodoLineView'
import { agentLabel, agoText, chatDayAndTime, dayWithWeekday, timeOfDay } from '../labels'
import { laterByDay, waitBreakdown, type HostRow, type OverviewRow } from '../overview'
import { markRoutineAllSeen, runRoutineNow } from '../routines'
import { rescheduleRun, runScheduleNow, scheduleTime } from '../schedules'
import { useMergedProjects } from '../merged-projects'
import { placesName } from '../project-names'
import { primaryProjectName, projectName } from './ProjectPicker'
import { ProjectIcon } from './ProjectIcon'
import { conversationActivity, latestSquadRun, taskActivity, type WorkActivity } from '../work-activity'
import { SchedulePicker } from './SchedulePicker'
import { WorkingSummary } from './WorkingSummary'
import { AgentIcon, BoardIcon, ChatIcon, ClockIcon, FolderIcon, RefreshIcon, SquadIcon } from './icons'
import { BringOverButton, BringOverList, BringOverOutcome, bringOutcomeTitle } from './BringOver'
import { closeBringOutcome, useBringOver, useBringSources } from '../bring-over-controller'
import { useExternalSessionsWhen } from '../external-sessions'
import { useHostPreferences } from '../host-preferences'
import { usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import type { CoreState } from '../host-store'
import { HostScope, useHostKeys, useHosts } from '../host-scope'
import { openHostSettings, useFrontHost } from '../front-host'
import { useMerged } from '../merged-hosts'
import { EachHost, FrontScope, ItemScope } from './HostScopes'
import { useInterruptedHosts } from '../host-links'
import { useHostMarks } from '../host-marks'
import { HostMark, Mark, RowHostMark } from './HostMark'
import { coreOf, hostOf } from '../hosts'
import type { HostKey } from '../../../shared/backend-location'
import { useHostPlace } from '../host-place'

const KIND_ICON = { task: BoardIcon, conversation: ChatIcon, squad: SquadIcon, routine: RefreshIcon, schedule: ClockIcon }
const KIND_LABEL = localized(() => ({ task: t('GitInspector.task'), conversation: t('BrowserPanel.conversation'), squad: t('NewTaskDialog.developmentSquad'), routine: t('OverviewView.routines'), schedule: t('OverviewView.schedules') }))

function openRow(host: HostKey, row: OverviewRow): void {
  if (row.attention) return openAttentionItem(row.attention)
  const state = coreOf(host).getState()
  const run = state.schedules.find((run) => run.id === row.scheduleId)
  const taskId = row.kind === 'task' || row.kind === 'squad' ? row.key.slice('task:'.length)
    : run?.target.kind === 'task' ? run.target.taskId : undefined
  if (taskId && state.tasks[taskId]) {
    selectTask(taskId)
    if (row.conversationId) {
      showView('chat')
      if (state.conversations[row.conversationId]?.squadRunId) useWindow.setState({ taskMemberConversationId: row.conversationId })
    }
  } else if (row.conversationId && state.conversations[row.conversationId]) {
    selectConversation(row.conversationId)
  } else {
    if (row.routineId) setRoutinesOpen(true, 'routines', host)
    else if (row.scheduleId) setSchedulesOpen(true, host)
  }
}

function markSeen(host: HostKey, row: OverviewRow): void {
  if (row.routineId) {
    markRoutineAllSeen(host, row.routineId)
    return
  }
  coreOf(host).setState((state) => {
    const ids = new Set([row.conversationId])
    if (row.kind === 'task' || row.kind === 'squad') {
      const taskId = row.key.slice('task:'.length)
      ids.add(state.tasks[taskId]?.conversationId ?? undefined)
      for (const conversation of Object.values(state.conversations)) {
        if (conversation.taskId === taskId || (conversation.squadRunId && state.squadRuns[conversation.squadRunId]?.taskId === taskId)) ids.add(conversation.id)
      }
      for (const run of Object.values(state.squadRuns)) {
        if (run.taskId !== taskId) continue
        ids.add(run.leaderConversationId ?? undefined)
        for (const work of run.works) ids.add(work.conversationId ?? undefined)
      }
    }
    return { unseen: Object.fromEntries(Object.entries(state.unseen).filter(([id]) => !ids.has(id))) }
  })
}

function GoTo({ item, ghost = false }: { item: ActionableItem; ghost?: boolean }) {
  return <button type="button" className={ghost ? 'button ghost' : 'button'} aria-label={t('OverviewView.respond', { value1: item.title })} onClick={() => openAttentionItem(item)}>{t('DiscussionView.respond')}</button>
}

// An approval that can be answered here gets its answers, and the chat only on hover.
function ApprovalActions({ item }: { item: ActionableItem }) {
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const { request, conversationId } = item
  const quick = conversationId && quickApproval(request) ? request : null
  const answer = async (decision: ChatDecision) => {
    if (!quick || !conversationId || busy) return
    setBusy(true)
    await perform((rpc) => rpc.call('conversations.respond', { id: conversationId, requestId: quick.requestId, decision }))
    setBusy(false)
  }
  if (!quick) return <GoTo item={item} />
  return (
    <>
      <span className="overview-secondary"><GoTo item={item} ghost /></span>
      <button type="button" className="button" disabled={busy} aria-label={t('OverviewView.deny', { value1: quick.title })} onClick={() => void answer('deny')}>{t('approvalChoiceText.deny')}</button>
      <button type="button" className="button primary" disabled={busy} aria-label={t('OverviewView.allowOnce', { value1: quick.title })}
        data-tooltip={t('OverviewView.allowThisTimeOnlyWithoutSavingARule')} onClick={() => void answer('allow')}>{t('approvalChoiceText.allow')}</button>
    </>
  )
}

function Reschedule({ id }: { id: string }) {
  const host = useHostKey()
  const run = useCore((s) => s.schedules.find((run) => run.id === id))
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  if (!run || run.target.kind === 'resume') return null
  return (
    <span className="menu-anchor">
      <button type="button" className="button ghost" aria-label={t('OverviewView.reschedule_1284', { value1: run.title })} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{t('OverviewView.reschedule')}</button>
      {open && <SchedulePicker title={t('OverviewView.changeScheduledTime')} initial={run.notBefore} submitLabel={t('FileEditor.save')} align="end"
        onSchedule={async (notBefore) => (await rescheduleRun(host, id, notBefore)) !== null} onClose={close} />}
    </span>
  )
}

function rowTaskId(row: OverviewRow): string | null {
  return row.kind === 'task' || row.kind === 'squad' ? row.key.slice('task:'.length) : null
}

// Who is at work on a running row, said as on the board.
function useRowActivity(row: OverviewRow): WorkActivity | null {
  const taskId = rowTaskId(row)
  const task = useCore((s) => (taskId ? s.tasks[taskId] : undefined))
  const conversation = useCore((s) => (row.conversationId ? s.conversations[row.conversationId] : undefined))
  const conversations = useCore((s) => s.conversations)
  const runs = useCore((s) => s.squadRuns)
  return useMemo(() => task ? taskActivity(task, conversations, runs)
    : conversation ? conversationActivity(conversation, conversation.agent) : null, [task, conversation, conversations, runs, getLanguage()])
}

// A squad shows its members' agents, one of each; anything else the agent it runs on, or what it is.
function Avatar({ row }: { row: OverviewRow }) {
  const taskId = rowTaskId(row)
  const squad = useCore((s) => {
    const squadId = taskId ? s.tasks[taskId]?.squadId : null
    return squadId ? s.squads[squadId] ?? (taskId ? latestSquadRun(taskId, s.squadRuns)?.squad : undefined) : undefined
  })
  const agents = squad ? [...new Set(squad.members.map((member) => member.agent))].slice(0, 3) : []
  const Kind = KIND_ICON[row.kind]
  const label = [KIND_LABEL[row.kind], squad?.name ?? (row.agent ? agentLabel(row.agent) : '')].filter(Boolean).join(' · ')
  return (
    <span className="overview-avatar" role="img" aria-label={label}>
      {agents.length > 1 ? <span className="overview-avatar-stack">{agents.map((agent) => <AgentIcon key={agent} agent={agent} />)}</span>
        : agents[0] ?? row.agent ? <AgentIcon agent={agents[0] ?? row.agent} /> : <Kind />}
    </span>
  )
}

function useRunNow(row: OverviewRow) {
  const host = useHostKey()
  const [busy, setBusy] = useState(false)
  const runningNow = useRef(false)
  const runNow = async () => {
    if (runningNow.current || busy) return
    runningNow.current = true
    setBusy(true)
    try {
      if (row.kind === 'schedule' && row.scheduleId) await runScheduleNow(host, row.scheduleId)
      else if (row.routineId) await runRoutineNow(host, row.routineId)
    } finally {
      runningNow.current = false
      setBusy(false)
    }
  }
  return { busy, runNow }
}

function Meta({ row, reason = false }: { row: OverviewRow; reason?: boolean }) {
  const host = useHostKey()
  return (
    <div className="overview-meta">
      <span>{KIND_LABEL[row.kind]}</span>
      {row.projectPaths.length > 0 && <span className="overview-project" title={row.projectPaths.join('\n')}>{primaryProjectName(host, row.projectPaths)}</span>}
      {reason && row.reason && <span>{row.reason}</span>}
      {row.detail && <span>{row.detail}</span>}
      <RowHostMark />
    </div>
  )
}

// A row in a panel: who, what and why on the left, when and what to do on the right; what is
// done less often shows on hover.
function Row({ row, section }: { row: OverviewRow; section: 'mine' | 'running' | 'unread' }) {
  const host = useHostKey()
  const activity = useRowActivity(row)
  const failure = row.failed
  const opens = section === 'running'
  return (
    <li>
      <div className="overview-row" role={opens ? 'button' : undefined} tabIndex={opens ? 0 : undefined}
        onClick={opens ? () => openRow(host, row) : undefined}
        onKeyDown={opens ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openRow(host, row) } } : undefined}>
        <Avatar row={row} />
        <div className="overview-row-main">
          <div className="overview-row-title">
            <h4>{row.title}</h4>
            {section === 'mine' && <span className="overview-badge" data-reason={failure ? 'crashed' : row.attention?.primaryReason}>{row.reason}</span>}
          </div>
          <Meta row={row} />
          {section === 'running' && activity && <WorkingSummary activity={activity} />}
          {!!row.members?.length && <details className="overview-members">
            <summary>{tr('OverviewView.findMember', { value1: row.members.length })}</summary>
            <ul>{row.members.map((member) => <li className="overview-member" key={member.conversationId}>
              <span>{member.title}{member.request && ` · ${member.request.title}${member.request.open > 1 ? t('OverviewView.more', { value1: member.request.open - 1 }) : ''}`}</span>
              <span className="overview-actions"><ApprovalActions item={member} /></span>
            </li>)}</ul>
          </details>}
        </div>
        <time className="overview-time" dateTime={new Date(row.at).toISOString()} title={chatDayAndTime(row.at)}>{agoText(row.at)}</time>
        <div className="overview-actions">
          {section === 'mine' && (failure
            ? <button type="button" className="button" aria-label={t('OverviewView.viewFailed', { value1: KIND_LABEL[row.kind], value2: row.title })} onClick={() => {
                if (row.kind === 'schedule') setSchedulesOpen(true, host)
                else setRoutinesOpen(true, 'routines', host)
              }}>{row.kind === 'schedule' ? t('OverviewView.goToSchedules') : t('EnvironmentNotice.view')}</button>
            : row.attention && <ApprovalActions item={row.attention} />)}
          {section === 'unread' && <>
            <span className="overview-secondary"><button type="button" className="button ghost" aria-label={t('OverviewView.markAsRead_1291', { value1: row.title })} onClick={() => markSeen(host, row)}>{t('OverviewView.markAsRead')}</button></span>
            <button type="button" className="button" aria-label={t('OverviewView.open', { value1: row.title })} onClick={() => openRow(host, row)}>{t('ChatBrowserCard.open')}</button>
          </>}
        </div>
      </div>
    </li>
  )
}

type RowChatTarget =
  | { kind: 'conversation'; id: string }
  | { kind: 'conversation-target'; id: string }
  | { kind: 'task'; id: string }

function resolveRowChat(
  row: OverviewRow,
  state: Pick<CoreState, 'tasks' | 'conversations' | 'schedules' | 'routines' | 'squadRuns' | 'discussions' | 'agentProfiles'>
): RowChatTarget | null {
  const run = row.scheduleId ? state.schedules.find((item) => item.id === row.scheduleId) : undefined
  const routine = row.routineId ? state.routines.find((item) => item.id === row.routineId) : undefined
  const directTaskId = row.kind === 'task' || row.kind === 'squad'
    ? row.key.slice('task:'.length)
    : run?.target.kind === 'task'
      ? run.target.taskId
      : undefined
  const directTask = directTaskId ? state.tasks[directTaskId] : undefined
  if (directTask) {
    const memberId = row.conversationId && state.conversations[row.conversationId]?.squadRunId ? row.conversationId : undefined
    if (memberId && directTask.conversationId) return { kind: 'conversation-target', id: memberId }
    const originId = directTask.sourceInvestigationOnly ? directTask.sourceInvestigationConversationId : undefined
    const hasOrigin = Boolean(originId && !state.conversations[originId]?.taskId && state.conversations[originId])
    if (directTask.conversationId || hasOrigin) return { kind: 'task', id: directTask.id }
    return null
  }
  const profile = routine?.target.kind === 'profile' && routine.target.into === 'home'
    ? state.agentProfiles[routine.target.profileId]
    : undefined
  const homeId = profile ? agentHome(profile, state.conversations)?.id : undefined
  const findTaskByConversation = (id: string) => Object.values(state.tasks).find((task) => task.conversationId === id)
  const conversationId = [routine?.conversationId, homeId, row.conversationId, routine?.lastRun?.conversationId]
    .find((id): id is string => Boolean(id && (state.conversations[id] || findTaskByConversation(id))))
  if (!conversationId) return null
  const conversation = state.conversations[conversationId]
  if (conversation?.squadRunId) {
    const squadTaskId = state.squadRuns[conversation.squadRunId]?.taskId
    if (squadTaskId && state.tasks[squadTaskId]?.conversationId) return { kind: 'conversation-target', id: conversationId }
  }
  if (conversation?.discussionId && state.discussions[conversation.discussionId]) {
    return { kind: 'conversation-target', id: conversationId }
  }
  const ownerTask = (conversation?.taskId ? state.tasks[conversation.taskId] : undefined) ?? findTaskByConversation(conversationId)
  if (ownerTask?.conversationId) return { kind: 'task', id: ownerTask.id }
  return conversation ? { kind: 'conversation', id: conversationId } : null
}

function openRowChat(target: RowChatTarget): void {
  if (target.kind === 'task') selectTask(target.id, 'chat')
  else if (target.kind === 'conversation-target') openConversationTarget(target.id)
  else selectConversation(target.id)
}

function useRowChatTarget(row: OverviewRow): RowChatTarget | null {
  const tasks = useCore((s) => s.tasks)
  const conversations = useCore((s) => s.conversations)
  const schedules = useCore((s) => s.schedules)
  const routines = useCore((s) => s.routines)
  const squadRuns = useCore((s) => s.squadRuns)
  const discussions = useCore((s) => s.discussions)
  const agentProfiles = useCore((s) => s.agentProfiles)
  return useMemo(
    () => resolveRowChat(row, { tasks, conversations, schedules, routines, squadRuns, discussions, agentProfiles }),
    [row, tasks, conversations, schedules, routines, squadRuns, discussions, agentProfiles]
  )
}

// Something coming up, at its time on a line, the next of them marked.
function TimelineItem({ row, time, next }: { row: OverviewRow; time: string; next: boolean }) {
  const { busy, runNow } = useRunNow(row)
  const chatTarget = useRowChatTarget(row)
  const Icon = KIND_ICON[row.kind]
  return (
    <li className="overview-timeline-item" data-next={next ? '' : undefined}>
      <time dateTime={new Date(row.at).toISOString()}>{time}</time>
      <span className="overview-timeline-dot" aria-hidden="true" />
      <div className="overview-row-main">
        <div className="overview-row-title"><span className="overview-kind" role="img" aria-label={KIND_LABEL[row.kind]}><Icon /></span><h4>{row.title}</h4></div>
        <Meta row={row} reason={!time} />
      </div>
      <div className="overview-actions overview-secondary">
        {chatTarget && <button type="button" className="button ghost" aria-label={t('agentCli.openConversation', { title: row.title })} onClick={() => openRowChat(chatTarget)}>{t('RoutinesSection.openConversation')}</button>}
        {row.scheduleId && row.kind === 'schedule' && <Reschedule id={row.scheduleId} />}
        {(row.kind === 'schedule' ? row.scheduleId : row.routineId) && <button type="button" className="button ghost" disabled={busy} aria-label={t('OverviewView.runNow_1294', { value1: row.title })} onClick={() => void runNow()}>{t('OverviewView.runNow')}</button>}
      </div>
    </li>
  )
}

function Timeline({ rows, time, next }: { rows: HostRow[]; time: (row: OverviewRow) => string; next?: string }) {
  return <ol className="overview-timeline">{rows.map((row) => <HostScope key={row.key} host={row.host}><TimelineItem row={row} time={time(row)} next={row.key === next} /></HostScope>)}</ol>
}

function Panel({ title, count, actions, children }: { title: string; count?: number; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="overview-panel" aria-label={title}>
      <header>
        <h3>{title}</h3>
        {count !== undefined && <span className="overview-count">{count}</span>}
        {actions && <div className="overview-panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  )
}

function Rows({ rows, section }: { rows: HostRow[]; section: 'mine' | 'running' | 'unread' }) {
  return <ul className="overview-rows">{rows.map((row) => <HostScope key={row.key} host={row.host}><Row row={row} section={section} /></HostScope>)}</ul>
}

const SHOWN_TODOS = 3
const SHOWN_PROJECT_TODOS = 8
const SHOWN_TODO_CONVERSATIONS = 6
const SHOWN_TODO_PROJECTS = 6

function TodoGroupCheckbox({ label, openKeys, batch }: { label: string; openKeys: readonly string[]; batch: TodoBatchControl }) {
  const picked = openKeys.filter((key) => batch.selected.has(key)).length
  const all = openKeys.length > 0 && picked === openKeys.length
  const partial = picked > 0 && !all
  return (
    <input
      type="checkbox"
      className="overview-todo-group-check"
      checked={all}
      disabled={openKeys.length === 0 || batch.busy}
      aria-label={all ? t('OverviewView.deselectGroupTodos', { value1: label }) : t('OverviewView.selectGroupTodos', { value1: label })}
      ref={(box) => { if (box) box.indeterminate = partial }}
      onChange={() => batch.toggleMany(openKeys, !all)}
    />
  )
}

function TodoEntryView({ entry, now, batch, expanded, onToggleExpand }: { entry: TodoEntry; now: number; batch: TodoBatchControl; expanded: boolean; onToggleExpand: () => void }) {
  const openKeys = entry.lines.filter((line) => !line.item.done).map((line) => todoKey(line.conversationId, line.groupId, line.item.id))
  // A patrol's are in several conversations, so the rest unfold here rather than in one of them.
  const inPlace = batch.active || entry.patrol
  const shown = inPlace && expanded ? entry.lines : entry.lines.slice(0, SHOWN_TODOS)
  const more = entry.lines.length - SHOWN_TODOS
  return (
    <li className="overview-todo">
      <div className="overview-todo-head-row">
        {batch.active && <TodoGroupCheckbox label={entry.title} openKeys={openKeys} batch={batch} />}
        <button type="button" className="overview-todo-head" onClick={() => openTodos(entry)}>
          <span className="overview-avatar" aria-hidden="true"><AgentIcon agent={entry.agent} /></span>
          <span className="overview-todo-title">{entry.title}</span>
          <span className="overview-count">{entry.mine + entry.agents > 0 ? t('OverviewView.items', { value1: entry.mine + entry.agents }) : t('OverviewView.allDone')}</span>
          <RowHostMark />
          {entry.stale && <span className="overview-badge" title={chatDayAndTime(entry.updatedAt)}>{tr('OverviewView.inactiveForDays', { value1: Math.floor((now - entry.updatedAt) / 86_400_000) })}</span>}
        </button>
      </div>
      <ul className="overview-todo-lines">
        {shown.map((line) => <TodoLineView key={todoKey(line.conversationId, line.groupId, line.item.id)} entry={entry} line={line} batch={batch} />)}
      </ul>
      {more > 0 && (inPlace
        ? <button type="button" className="link-button overview-todo-more" onClick={onToggleExpand}>{expanded ? t('OverviewView.collapseItems') : t('OverviewView.expandRemainingItems', { value1: more })}</button>
        : <button type="button" className="link-button overview-todo-more" onClick={() => openTodos(entry)}>{tr('OverviewView.more_1303', { more: more })}</button>)}
    </li>
  )
}

function TodoProjectGroupView({ group, now, batch, expanded, onToggleExpand }: { group: TodoProjectGroup; now: number; batch: TodoBatchControl; expanded: boolean; onToggleExpand: () => void }) {
  const label = group.places.length > 1 ? placesName(group.places) : group.projectPath ? projectName(group.host, group.projectPath) : t('ProjectPicker.noProject')
  const hosts = group.places.map(({ host }) => host)
  const marks = useHostMarks()('project', { hosts, project: group.projectPath })
  const interrupted = useInterruptedHosts()
  const openCount = group.mine + group.agents
  const openKeys = group.items.filter((item) => !item.line.item.done).map((item) => item.key)
  const shown = expanded ? group.items : group.items.slice(0, SHOWN_PROJECT_TODOS)
  const more = group.items.length - SHOWN_PROJECT_TODOS
  return (
    <li className="overview-todo overview-todo-project">
      <div className="overview-todo-head-row">
        {batch.active && <TodoGroupCheckbox label={label} openKeys={openKeys} batch={batch} />}
        <div className="overview-todo-project-head">
          <span className="overview-todo-project-mark" aria-hidden="true">
            {group.projectPath && group.host ? <HostScope host={group.host}><ProjectIcon path={group.projectPath} /></HostScope> : <FolderIcon />}
          </span>
          <span className="overview-todo-title" title={group.projectPath ?? undefined}>{label}</span>
          <span className="overview-count">
            {t('OverviewView.fromConversations', { value1: group.conversationCount })} · {openCount > 0 ? t('OverviewView.items', { value1: openCount }) : t('OverviewView.allDone')}
          </span>
          {group.host && <Mark host={group.host} hosts={hosts} mark={marks.heading} interrupted={interrupted(group.host)} />}
          {group.stale && <span className="overview-badge" title={chatDayAndTime(group.updatedAt)}>{tr('OverviewView.inactiveForDays', { value1: Math.floor((now - group.updatedAt) / 86_400_000) })}</span>}
        </div>
      </div>
      <ul className="overview-todo-lines">
        {shown.map(({ key, entry, line }) => <ItemScope key={key} id={line.conversationId}><TodoLineView entry={entry} line={line} batch={batch} markOf={marks.row} showSource /></ItemScope>)}
      </ul>
      {more > 0 && (
        <button type="button" className="link-button overview-todo-more" onClick={onToggleExpand}>
          {expanded ? t('OverviewView.collapseItems') : t('OverviewView.expandRemainingItems', { value1: more })}
        </button>
      )}
    </li>
  )
}

// Before there is any work here, the work done elsewhere, to bring over. Not while the setup guide
// offers the same.
function BringOverPanel() {
  const at = useHostPlace()
  const host = useHostKey()
  const blank = useCore((s) => Object.keys(s.tasks).length === 0 && Object.keys(s.conversations).length === 0)
  const guiding = usePreferences((s) => s.setup.status === 'active')
  const sources = useBringSources(blank && !guiding)
  const { outcome } = useBringOver()
  if (guiding) return null
  if (outcome) return (
    <Panel title={bringOutcomeTitle(outcome)}>
      <div className="overview-bring-over"><BringOverOutcome outcome={outcome} guided={false} /></div>
      <button type="button" className="button" onClick={() => closeBringOutcome(host)}>{t('BringOver.close')}</button>
    </Panel>
  )
  if (!sources?.length) return null
  return (
    <Panel title={t('BringOver.title')}>
      <div className="overview-bring-over">
        <p>{t('BringOver.found', at)}</p>
        <BringOverList sources={sources} />
      </div>
      <BringOverButton sources={sources} className="button primary" />
    </Panel>
  )
}

const PANES = localized(() => ([{ value: 'now', label: t('OverviewView.now') }, { value: 'stats', label: t('OverviewView.statistics') }] as const))
const TODO_GROUPINGS = localized(() => ([
  { value: 'conversation' as const, label: t('OverviewView.groupByConversation') },
  { value: 'project' as const, label: t('OverviewView.groupByProject') }
] as const))
const TODO_OWNERS = localized(() => ([
  { value: 'all' as const, label: t('OverviewView.ownerAll') },
  { value: 'user' as const, label: t('OverviewView.ownerUser') },
  { value: 'agent' as const, label: t('OverviewView.ownerAgent') }
] as const))

const reachedAndRead = (s: CoreState): boolean => s.connection === 'connected' && !s.attentionSummaryLoading && !s.attentionSummaryError && s.attentionSummaryMode !== null

// Beside another that answers, one that never did has nothing here to be out of date: the bars tell of it.
const neverAnswered = (s: CoreState): boolean => s.connection !== 'connected' && s.attentionSummaryMode === null

// How current what a host has here is; nothing while it is.
function HostReading({ empty }: { empty: boolean }) {
  const host = useHostKey()
  const connected = useCore((s) => s.connection === 'connected')
  const loading = useCore((s) => s.attentionSummaryLoading)
  const mode = useCore((s) => s.attentionSummaryMode)
  const error = useCore((s) => s.attentionSummaryError)
  const unheard = useCore(neverAnswered)
  const others = useHostKeys().length > 1
  if (unheard && others) return null
  return (
    <>
      {!connected && <p className="attention-notice muted" role="status"><HostMark />{tr('OverviewView.notConnectedToCoreItemsAreNotUp', { value1: !empty ? t('OverviewView.showingTheLatestReceivedInformation') : t('OverviewView.workOverviewAppearsAfterConnecting') })}</p>}
      {connected && loading && <p className="attention-notice muted" role="status"><HostMark />{t('OverviewView.loadingPendingItems')}</p>}
      {mode === 'limited' && <p className="attention-notice muted"><HostMark />{t('OverviewView.currentCoreProvidesIncompleteTaskChatDetails')}</p>}
      {error && <div className="attention-notice attention-error" role="alert">
        <div><HostMark />{tr('OverviewView.chatSummariesFailedToLoadItemsMayBe', { value1: <span className="muted">{error}</span> })}</div>
        <button type="button" className="button ghost" disabled={!connected || loading} onClick={() => void refreshAttentionSummaries(host)}>{t('ChatContextMenu.retry')}</button><SupportActions error={error} />
      </div>}
    </>
  )
}

export function OverviewView() {
  const host = useFrontHost()
  const data = useOverview()
  const [laterOpen, setLaterOpen] = useState(false)
  const filter = useWindow((s) => s.overviewFilter)
  // The stats are the overview's other side, where core keeps them.
  const statsSupported = useHosts(keepsStats).find((each) => each.host === host)?.value ?? false
  const chosenPane = useWindow((s) => s.overviewView)
  const pane = statsSupported ? chosenPane : 'now'
  const read = useHosts(reachedAndRead)
  const unheard = useHosts(neverAnswered)
  const reached = read.some(({ value }) => value) && read.every(({ value }, index) => value || unheard[index]?.value)
  const tasks = useMerged((s) => s.tasks)
  const conversations = useMerged((s) => s.conversations)
  const runs = useMerged((s) => s.squadRuns)
  const todosShown = useTodoOverviewShown()
  const allTodos = useAllTodos()
  const [withArchived, setWithArchived] = useState(false)
  const [moreConversations, setMoreConversations] = useState(false)
  const [moreProjects, setMoreProjects] = useState(false)
  const [todoGrouping, setTodoGrouping] = useState<TodoGrouping>('conversation')
  const [todoOwner, setTodoOwner] = useState<TodoOwnerFilter>('all')
  const [batchMode, setBatchMode] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchNotice, setBatchNotice] = useState<string | null>(null)
  const [selectedTodos, setSelectedTodos] = useState<ReadonlySet<string>>(new Set())
  const [expandedTodoGroups, setExpandedTodoGroups] = useState<ReadonlySet<string>>(new Set())
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set())
  const keep = useCallback((itemId: string) => setKept((current) => current.has(itemId) ? current : new Set(current).add(itemId)), [])
  const toggleExpandedTodoGroup = useCallback((groupKey: string) => {
    setExpandedTodoGroups((current) => {
      const next = new Set(current)
      if (next.has(groupKey)) next.delete(groupKey)
      else next.add(groupKey)
      return next
    })
  }, [])
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = useWindow.getState().overviewScroll
  }, [])
  const now = Date.now()
  // Everyone at work across the running rows, for the head.
  const working = useMemo(() => data.running.flatMap((row) => {
    const taskId = rowTaskId(row)
    const task = taskId ? tasks[taskId] : undefined
    const conversation = row.conversationId ? conversations[row.conversationId] : undefined
    const activity = task ? taskActivity(task, conversations, runs) : conversation ? conversationActivity(conversation, conversation.agent) : null
    return activity?.workers ?? []
  }), [data.running, tasks, conversations, runs, getLanguage()])
  // What is left to do across conversations: not waiting on anyone, so apart from 等我.
  const routines = useHosts((s) => s.routines)
  const patrols = new Map(routines.flatMap(({ value }) => value.filter((routine) => routine.patrol).map((routine) => [routine.id, routine.title] as const)))
  const todos = overviewTodos(allTodos, conversations, tasks, now, withArchived, kept, patrols)
  const projects = useMergedProjects()
  const filteredTodoEntries = filterOverviewTodos(todos.entries, todoOwner)
  const filteredTodoCount = filteredTodoEntries.reduce((sum, entry) => sum + entry.mine + entry.agents, 0)
  const projectGroups = todoGrouping === 'project' ? groupTodosByProject(filteredTodoEntries, hostOf, projects) : []
  const selectableTargets = selectableTodoTargets(filteredTodoEntries)
  const activeSelected = batchMode ? pruneTodoSelection(selectedTodos, selectableTargets) : new Set<string>()
  const selectedTargets = selectableTargets.filter((target) => activeSelected.has(target.key))
  const selectedCount = selectedTargets.length
  const selectedConversations = selectedConversationCount(activeSelected, selectableTargets)
  const allTargetsSelected = selectableTargets.length > 0 && selectedCount === selectableTargets.length
  const foldedConversations = Math.max(0, filteredTodoEntries.length - SHOWN_TODO_CONVERSATIONS)
  const visibleTodos = moreConversations ? filteredTodoEntries : filteredTodoEntries.slice(0, SHOWN_TODO_CONVERSATIONS)
  const foldedProjects = Math.max(0, projectGroups.length - SHOWN_TODO_PROJECTS)
  const visibleProjects = moreProjects ? projectGroups : projectGroups.slice(0, SHOWN_TODO_PROJECTS)
  const todoBatch: TodoBatchControl = {
    active: batchMode,
    busy: batchBusy,
    selected: activeSelected,
    toggle: (key) => {
      setBatchNotice(null)
      setSelectedTodos((current) => {
        const next = new Set(current)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
    },
    toggleMany: (keys, checked) => {
      setBatchNotice(null)
      setSelectedTodos((current) => {
        const next = new Set(current)
        for (const key of keys) {
          if (checked) next.add(key)
          else next.delete(key)
        }
        return next
      })
    }
  }
  const exitBatchMode = () => {
    setBatchMode(false)
    setSelectedTodos(new Set())
    setBatchNotice(null)
  }
  const runBatchComplete = async () => {
    if (batchBusy || selectedTargets.length === 0) return
    setBatchBusy(true)
    setBatchNotice(null)
    const targets = [...selectedTargets]
    // Keep completed items on show in place before core broadcasts todos.changed.
    setKept((current) => {
      const next = new Set(current)
      for (const target of targets) next.add(target.key)
      return next
    })
    try {
      // Each host is asked for its own: one that fails leaves the others' done.
      const complete = async (on: HostKey | null, there: readonly TodoTarget[]) => {
        const supportsBatch = coreOf(on).getState().rpc?.features.includes('todo-batch-check') ?? false
        const checkOne = async (target: typeof targets[number]): Promise<TodoCheckOutcome> => {
          let missingReason: string | undefined
          const groups = await perform(on, async (rpc) => {
            try {
              return await rpc.call('todos.check', { id: target.conversationId, groupId: target.groupId, itemId: target.itemId, done: true })
            } catch (error) {
              if (error instanceof RpcError && (error.reason === 'todo-not-found' || error.reason === 'conversation-not-found')) {
                missingReason = error.reason
                return null
              }
              throw error
            }
          })
          return groups ? { ok: true, groups } : { ok: false, reason: missingReason }
        }
        const checkMany = supportsBatch
          ? (chunk: readonly typeof targets[number][]) => perform(on, (rpc) => rpc.call('todos.checkMany', {
              items: chunk.map(({ conversationId, groupId, itemId }) => ({ conversationId, groupId, itemId })),
              done: true
            }))
          : undefined
        return completeOverviewTodos(
          there,
          checkOne,
          (conversationId, groups) => receiveTodos(conversationId, groups),
          checkMany
        )
      }
      const byHost = Map.groupBy(targets, (target) => hostOf(target.conversationId))
      const results = await Promise.all([...byHost].map(([on, there]) => complete(on, there)))
      const succeeded = results.flatMap((result) => result.succeeded)
      const failed = results.flatMap((result) => result.failed)
      if (failed.length > 0) {
        const { retryable, unavailable, alreadyDone } = classifyBatchFailures(failed, getAllTodos(), conversations)
        const unkept = new Set([...retryable, ...unavailable].map((target) => target.key))
        if (unkept.size > 0) {
          setKept((current) => {
            const next = new Set(current)
            for (const key of unkept) next.delete(key)
            return next
          })
        }
        const completedCount = succeeded.length + alreadyDone.length
        if (retryable.length > 0) {
          setSelectedTodos(new Set(retryable.map((target) => target.key)))
          setBatchNotice(unavailable.length > 0
            ? t('OverviewView.batchCompletePartialFailureAndUnavailable', { value1: completedCount, value2: retryable.length, value3: unavailable.length })
            : t('OverviewView.batchCompletePartialFailure', { value1: completedCount, value2: retryable.length }))
        } else {
          setSelectedTodos(new Set())
          setBatchMode(false)
          if (unavailable.length > 0) {
            setBatchNotice(completedCount > 0
              ? t('OverviewView.batchCompleteSomeUnavailable', { value1: completedCount, value2: unavailable.length })
              : t('OverviewView.batchCompleteUnavailable', { value1: unavailable.length }))
          }
        }
      } else {
        setSelectedTodos(new Set())
        setBatchMode(false)
      }
    } finally {
      setBatchBusy(false)
    }
  }
  const counts = { ...data.counts, todos: todos.mine + todos.agents }
  const ranges = [
    { value: 'mine', label: t('OverviewView.waitingOnMe') },
    ...(todosShown ? [{ value: 'todos', label: t('chatTools.toDos') } as const] : []),
    { value: 'running', label: t('OverviewView.running') }, { value: 'next', label: t('OverviewView.upNext') }, { value: 'unread', label: t('OverviewView.unread') }
  ] as const
  const empty = Object.values(counts).every((count) => count === 0)
  const shows = (range: Exclude<OverviewFilter, null>) => (!filter || filter === range) && counts[range] > 0
  const nextUp = data.next.byTime[0] ?? data.next.later[0]
  const latestUnread = data.unread.at(-1)
  const foot: Record<Exclude<OverviewFilter, null>, ReactNode> = {
    mine: data.counts.mine > 0 ? waitBreakdown(data.mine) : t('OverviewView.nothingWaitingOnYou'),
    todos: counts.todos > 0 ? [todos.mine > 0 && t('OverviewView.itemsForYou', { value1: todos.mine }), todos.agents > 0 && t('OverviewView.itemsAgentCanContinue', { value1: todos.agents })].filter(Boolean).join(' · ') : t('OverviewView.noToDos'),
    running: working.length > 0
      ? <WorkingSummary activity={{ state: 'running', workers: working, detail: null }} detail={false} />
      : data.counts.running > 0 ? t('OverviewView.starting') : t('OverviewView.nothingRunning'),
    next: nextUp ? t('OverviewView.next', { value1: scheduleTime(nextUp.at, now) }) : data.next.byCondition.length > 0 ? t('OverviewView.waitingForConditions', { value1: data.next.byCondition.length }) : t('OverviewView.nothingScheduled'),
    unread: latestUnread ? t('OverviewView.latest', { value1: agoText(latestUnread.at, now) }) : t('OverviewView.allRead')
  }
  const mine = shows('mine') && <Panel title={t('OverviewView.needsMe')} count={data.counts.mine}><Rows rows={data.mine} section="mine" /></Panel>
  const todoPanelActions = todos.entries.length > 0 ? (
    <>
      <Segmented labelId="overview-todo-grouping" value={todoGrouping} options={TODO_GROUPINGS} onChange={(next) => {
        setTodoGrouping(next)
        setBatchNotice(null)
      }} />
      <span id="overview-todo-grouping" hidden>{t('OverviewView.todoViewMode')}</span>
      <button
        type="button"
        className={batchMode ? 'button' : 'button ghost'}
        aria-pressed={batchMode}
        disabled={batchBusy || (!batchMode && counts.todos === 0)}
        onClick={() => {
          if (batchMode) exitBatchMode()
          else {
            setBatchMode(true)
            setBatchNotice(null)
          }
        }}
      >
        {t('OverviewView.batchComplete')}
      </button>
    </>
  ) : undefined
  const todoPanel = todosShown && (!filter || filter === 'todos') && (todos.entries.length > 0 || todos.archived > 0 || batchNotice !== null) && (
    <Panel title={t('chatTools.toDos')} count={filteredTodoCount} actions={todoPanelActions}>
      {todos.entries.length > 0 ? <KeepChecked.Provider value={keep}>
        <div className="overview-todo-toolbar">
          <Segmented labelId="overview-todo-owner" value={todoOwner} options={TODO_OWNERS} disabled={batchBusy} onChange={(next) => {
            if (batchBusy) return
            setTodoOwner(next)
            setSelectedTodos((current) => pruneTodoSelection(current, selectableTodoTargets(filterOverviewTodos(todos.entries, next))))
            setBatchNotice(null)
          }} />
          <span id="overview-todo-owner" hidden>{t('OverviewView.todoOwnerFilter')}</span>
        </div>
        {batchMode && (
          <div className="overview-todo-batch" role="region" aria-label={t('OverviewView.batchComplete')}>
            <button
              type="button"
              className="link-button overview-todo-select-all"
              disabled={batchBusy || selectableTargets.length === 0}
              onClick={() => todoBatch.toggleMany(selectableTargets.map((target) => target.key), !allTargetsSelected)}
            >
              {allTargetsSelected ? t('OverviewView.clearSelection') : t('OverviewView.selectAllCurrent')}
            </button>
            <span className="overview-todo-batch-count" aria-live="polite">
              {selectedConversations > 1
                ? t('OverviewView.selectedAcrossConversations', { value1: selectedCount, value2: selectedConversations })
                : t('OverviewView.selectedCount', { value1: selectedCount })}
            </span>
            <div className="overview-actions">
              <button type="button" className="button ghost" disabled={batchBusy} onClick={exitBatchMode}>{t('ChatCommandSettings.cancel')}</button>
              <button type="button" className="button primary" disabled={batchBusy || selectedCount === 0} onClick={() => void runBatchComplete()}>
                {batchBusy ? t('OverviewView.markingSelectedDone') : t('OverviewView.markSelectedDone', { value1: selectedCount })}
              </button>
            </div>
          </div>
        )}
        {batchNotice && <p className="overview-todo-notice" role="alert">{batchNotice}</p>}
        {filteredTodoEntries.length === 0 ? (
          <p className="overview-todo-empty muted">{t('OverviewView.noMatchingToDos')}</p>
        ) : todoGrouping === 'project' ? (
          <>
            <ul className="overview-todos">
              {visibleProjects.map((group) => (
                <TodoProjectGroupView
                  key={group.key || '__none__'}
                  group={group}
                  now={now}
                  batch={todoBatch}
                  expanded={expandedTodoGroups.has(`project:${group.key}`)}
                  onToggleExpand={() => toggleExpandedTodoGroup(`project:${group.key}`)}
                />
              ))}
            </ul>
            {foldedProjects > 0 && <button type="button" className="overview-day overview-disclosure" aria-expanded={moreProjects}
              onClick={() => setMoreProjects(!moreProjects)}>{t('OverviewView.remainingProjects', { value1: foldedProjects })}</button>}
          </>
        ) : (
          <>
            <ul className="overview-todos">
              {visibleTodos.map((entry) => (
                <ItemScope key={entry.key} id={entry.conversationId}><TodoEntryView
                  entry={entry}
                  now={now}
                  batch={todoBatch}
                  expanded={expandedTodoGroups.has(`conversation:${entry.key}`)}
                  onToggleExpand={() => toggleExpandedTodoGroup(`conversation:${entry.key}`)}
                /></ItemScope>
              ))}
            </ul>
            {foldedConversations > 0 && <button type="button" className="overview-day overview-disclosure" aria-expanded={moreConversations}
              onClick={() => setMoreConversations(!moreConversations)}>{t('OverviewView.remainingConversations', { value1: foldedConversations })}</button>}
          </>
        )}
      </KeepChecked.Provider> : batchNotice && <p className="overview-todo-notice" role="alert">{batchNotice}</p>}
      {todos.archived > 0 && <button type="button" className="overview-day overview-disclosure" aria-expanded={withArchived}
        disabled={batchBusy}
        onClick={() => {
          if (batchBusy) return
          const next = !withArchived
          setWithArchived(next)
          setBatchNotice(null)
          if (!next) {
            const visible = overviewTodos(allTodos, conversations, tasks, now, false, kept, patrols)
            setSelectedTodos((current) => pruneTodoSelection(current, selectableTodoTargets(filterOverviewTodos(visible.entries, todoOwner))))
          }
        }}>{t(withArchived ? 'OverviewView.hideArchivedItems' : 'OverviewView.includeArchivedItems', { count: todos.archived })}</button>}
    </Panel>
  )
  const unread = shows('unread') && <Panel title={t('OverviewView.unread')} count={data.counts.unread}><Rows rows={data.unread} section="unread" /></Panel>
  const running = shows('running') && <Panel title={t('ChatTodos.inProgress')} count={data.counts.running}><Rows rows={data.running} section="running" /></Panel>
  const next = shows('next') && <Panel title={t('OverviewView.upNext')} count={data.counts.next}>
    {data.next.byTime.length > 0 && <><h4 className="overview-day">{t('OverviewView.today')}</h4><Timeline rows={data.next.byTime} time={(row) => timeOfDay(row.at)} next={nextUp?.key} /></>}
    {data.next.later.length > 0 && <>
      <button type="button" className="overview-day overview-disclosure" aria-expanded={laterOpen} onClick={() => setLaterOpen(!laterOpen)}>{tr('OverviewView.itemsTomorrowOrLater', { value1: data.next.later.length })}</button>
      {laterOpen && laterByDay(data.next.later, now).map(({ day, rows }) => <div key={day}>
        <h4 className="overview-day">{day}</h4>
        <Timeline rows={rows} time={(row) => timeOfDay(row.at)} next={nextUp?.key} />
      </div>)}
    </>}
    {data.next.byCondition.length > 0 && <><h4 className="overview-day">{t('OverviewView.waitingForConditions_1328')}</h4><Timeline rows={data.next.byCondition} time={() => ''} /></>}
  </Panel>
  const today = new Date(now)
  return (
    <section ref={page} className="worktrees-page overview-page" aria-label={t('OverviewEntry.overview_1276')} onScroll={(event) => setOverviewScroll(event.currentTarget.scrollTop)}>
      <header className="worktrees-header">
        <div className="worktrees-heading">
          <h2>{t('OverviewEntry.overview_1276')}</h2>
          <p className="muted">{dayWithWeekday(today)}</p>
        </div>
        {statsSupported && <>
          <Segmented labelId="overview-pane" value={pane} options={PANES} onChange={(next) => {
            setOverviewView(next)
            if (page.current) page.current.scrollTop = 0
          }} />
          <span id="overview-pane" hidden>{t('OverviewView.overviewContent')}</span>
        </>}
      </header>
      {pane === 'stats' ? <FrontScope><DashboardPanel /></FrontScope> : <>
      <EachHost><HostReading empty={empty} /></EachHost>
      <div className="overview-kpis" role="group" aria-label={t('OverviewView.workScope')} data-count={ranges.length}>
        {ranges.map(({ value, label }) => <button type="button" key={value} className="overview-kpi" aria-pressed={filter === value}
          aria-label={`${label} ${counts[value]}`} data-waiting={value === 'mine' && data.counts.mine > 0 ? '' : undefined}
          onClick={() => {
            setOverviewFilter(filter === value ? null : value)
            if (page.current) page.current.scrollTop = 0
          }}>
          <span className="overview-kpi-label">{label}</span>
          <span className="overview-kpi-value">{counts[value]}</span>
          <span className="overview-kpi-foot">{foot[value]}</span>
        </button>)}
      </div>
      {/* What the user acts on to the left, what they only follow to the right; one column when
          only one side has anything, or when the pane is narrow. */}
      <div className="overview-grid" data-columns={(mine || todoPanel || unread) && (running || next) ? 2 : 1}>
        {(mine || todoPanel || unread) && <div className="overview-column">{mine}{todoPanel}{unread}</div>}
        {(running || next) && <div className="overview-column">{running}{next}</div>}
      </div>
      {empty && reached && <>
        <FrontScope><BringOverPanel /></FrontScope>
        <p className="attention-empty muted">{t('OverviewView.noWorkInProgress')}</p>
      </>}
      </>}
    </section>
  )
}
