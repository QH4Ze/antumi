import { SquadMark } from './TeamBadge'
import { SourceCommentBadge } from './SourceUpdatesPanel'
import { getLanguage, localized, t, tr } from '../i18n'
import { memo, useCallback, useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react'
import { create } from 'zustand'
import { AGENT_KINDS, type AgentKind, boardStatus, manualMoves, workingReviews, type Task, type TaskStatus } from '@antumi/protocol'
import { timeAgo } from '../conversation-state'
import type { HostKey } from '../../../shared/backend-location'
import { selectTask, useCore, useHostKey } from '../core-store'
import { useHostForNew } from '../front-host'
import { hostName, onHost, useInterruptedHosts, useOutOfReach, useSeveralHosts } from '../host-links'
import { useShownHosts } from '../host-filter'
import { useHostPreferences } from '../host-preferences'
import { HostScope, useHosts, useWorkedOut, type OfHost } from '../host-scope'
import type { CoreState } from '../host-store'
import { coreOf, hostOf } from '../hosts'
import { defaultAgent } from '../default-agent'
import { mergedRecords } from '../merged-hosts'
import { useHostMarks, type RowMark } from '../host-marks'
import { useMergedProjects, type MergedProjects, type ProjectPlace } from '../merged-projects'
import { placesName } from '../project-names'
import { Mark, SpokenMark } from './HostMark'
import { HostFilterPicker } from './HostFilterPicker'
import { ItemScope } from './HostScopes'
import { OutOfReachMenu } from './OutOfReach'
import { useBoardNewTask } from '../new-task-start'
import { openNewTask, openOverview } from '../window-store'
import { useTaskAgentIdentity } from '../agent-identity'
import { agentLabel, STATUS_LABEL } from '../labels'
import { setPreference, TASK_SORTS, usePreferences } from '../preferences'
import { isShortcut, recordingShortcut, useShortcutLabel } from '../keyboard-shortcuts'
import { boardLanes, boardProjects, boardTasks, canDropOn, type BoardColumn, type BoardFilter, type BoardView, type TaskSort } from '../task-board'
import { waitingOn } from '../task-waiting'
import { saveTaskText } from '../unsaved-edits'
import { ChatPicker } from './ChatPicker'
import { menuPoint, type MenuPoint } from './ContextMenu'
import { AgentAvatar } from './AgentAvatar'
import { AgentIcon, CloseIcon, SquadIcon } from './icons'
import { executorValue, pickedExecutor, useTaskProfile } from './TaskExecutorPicker'
import { projectName, projectNames } from './ProjectPicker'
import { ProjectIcon } from './ProjectIcon'
import { Segmented } from './SettingsControls'
import { StatusIcon } from './StatusIcon'
import { cardAction, moveTask, TaskContextMenu, useChatTurn } from './TaskActions'
import { TaskAlerts } from './TaskAlerts'
import { openQuickAdd, TaskQuickAdd, useQuickAddHost } from './TaskQuickAdd'
import { TitleEditor } from './TitleEditor'
import { TaskActivity } from './TaskActivity'
import { TaskDependencies } from './TaskDependencies'
import { useTaskActivity } from '../work-activity'
import { PullRequestChip } from './PullRequestChip'
import { livePullRequests, usePullRequests } from '../pull-requests'
import { PluginBadges, useHasBadges } from './PluginBadges'

// The way back from a task to the board, at the start of its header; Esc goes there too.
export function BoardCrumb() {
  return (
    <span className="board-crumb">
      <button type="button" className="board-crumb-link" data-tooltip={t('TaskBoard.backToTaskBoardEsc')} onClick={() => selectTask(null)}>{t('GitInspector.task')}</button>
      <span className="board-crumb-sep" aria-hidden="true">/</span>
    </span>
  )
}

const SORT_LABEL: Record<TaskSort, string> = localized(() => ({ recent: t('TaskBoard.byRecentActivity'), created: t('TaskBoard.byCreationTime'), title: t('TaskBoard.byTitle') }))

// Kept while a task is open, so going back finds the board as it was left.
// `projectHost`: the computer the project picked is on.
const useBoardFilter = create<BoardFilter & { projectHost: HostKey | null; allDone: boolean }>(() => ({ query: '', project: null, agent: null, profile: null, projectHost: null, allDone: false }))

const hostTasks = (s: CoreState) => s.tasks
const hostWorkingReviews = (s: CoreState) => workingReviews(s.tasks, s.conversations)

// The tasks of every computer.
export function TaskBoard() {
  const newTaskKey = useShortcutLabel('new-task')
  const several = useSeveralHosts()
  const interrupted = useInterruptedHosts()
  const marksOf = useHostMarks()
  const flat = marksOf('none', null)
  const every = useHosts(hostTasks)
  const { shown, narrowed: someHosts } = useShownHosts('boardHiddenHosts')
  const each = useMemo(() => someHosts ? every.filter(({ host }) => shown.includes(host)) : every, [every, shown, someHosts])
  const tasks = useMemo(() => mergedRecords(each), [each])
  const reviews = useHosts(hostWorkingReviews)
  const working = useMemo(() => new Set(reviews.flatMap(({ value }) => value.split(' '))), [reviews])
  const drawnAt = useWorkedOut(each, [], () => Date.now())
  const filter = useBoardFilter()
  const view = usePreferences((p) => p.taskBoardView)
  const sort = usePreferences((p) => p.taskSort)
  const abandoned = usePreferences((p) => p.showAbandonedTasks)
  const list = useMemo(() => each.flatMap(({ value }) => Object.values(value)), [each, getLanguage()])
  // A computer that is gone narrows nothing.
  const kept = (host: HostKey | null) => several && each.some((its) => its.host === host) ? host : null
  const projectHost = filter.project === null ? null : kept(filter.projectHost)
  const projects = useMergedProjects()
  const { columns, rows, hidden } = useMemo(() => {
    const options = { abandoned, allDone: filter.allDone, working }
    if (!projectHost || filter.project === null) return boardTasks(list, filter, sort, options)
    // Each computer has it at a path of its own.
    const its = projects.places(projectHost, filter.project).flatMap(({ host, project }) =>
      Object.values(each.find((of) => of.host === host)?.value ?? {}).filter((task) => task.repos.some((repo) => repo.path === project)))
    return boardTasks(its, { ...filter, project: null }, sort, options)
  }, [each, list, filter, projectHost, projects, sort, abandoned, working, getLanguage()])
  const wantedHost = useHostForNew()
  const boardHost = shown.includes(wantedHost) ? wantedHost : shown[0] ?? wantedHost
  const newHost = useQuickAddHost(boardHost)
  // Where the computer a task is written down on has the project shown; null where it does not.
  const quickProject = filter.project === null || !filter.projectHost ? null
    : filter.projectHost === newHost ? filter.project
    : projectHost ? projects.places(projectHost, filter.project).find((place) => place.host === newHost)?.project ?? null
    : null
  // The full dialog starts on it too, with the agent it would have picked by itself.
  const newTask = () => {
    const { tasks, conversations } = coreOf(newHost).getState()
    openNewTask(newHost, quickProject ? { title: '', repos: [quickProject], agent: defaultAgent(newHost, tasks, conversations) } : null)
  }
  useBoardNewTask(newTask)
  const [menu, setMenu] = useState<{ id: string; at: MenuPoint } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const menuTask = menu ? tasks[menu.id] : undefined
  const narrowed = filter.query.trim() !== '' || filter.project !== null || filter.agent !== null || filter.profile != null || someHosts
  // The task just written down, lit for a moment where it lands.
  const [freshId, setFreshId] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropTarget, setDropTarget] = useState<TaskStatus | null>(null)

  const endDrag = useCallback(() => {
    setDragId(null)
    setDropTarget(null)
  }, [])
  // Not text/plain: a text field the card passes over would take the task id as typed text.
  const openMenu = useCallback((id: string, at: MenuPoint) => setMenu({ id, at }), [])
  const endRename = useCallback(() => setRenamingId(null), [])
  const beginDrag = useCallback((id: string, event: DragEvent<HTMLElement>) => {
    setDragId(id)
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-antumi-task', id)
  }, [])

  function dropZone(status: TaskStatus, lane?: BoardLane) {
    const place = lane?.places.find(({ host }) => host === hostOf(dragId))
    const allowed = dragId !== null && (!lane || lane.places.length === 0 || place !== undefined) && canDropOn(tasks, dragId, status, lane && (place?.project ?? null))
    return {
      'data-drop-allowed': allowed || undefined,
      'data-drop-target': (allowed && dropTarget === status) || undefined,
      onDragOver(event: DragEvent<HTMLElement>) {
        if (!allowed) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setDropTarget(status)
      },
      onDragLeave(event: DragEvent<HTMLElement>) {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null)
      },
      onDrop(event: DragEvent<HTMLElement>) {
        event.preventDefault()
        if (allowed) void moveTask(dragId, status)
        endDrag()
      }
    }
  }

  // N writes a task down, unless it is being typed somewhere or a dialog or menu is up.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || recordingShortcut() || !isShortcut('quick-add-task', event)) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], .xterm, [role="menu"], dialog')) return
      if (document.querySelector('dialog[open]')) return
      event.preventDefault()
      openQuickAdd(newHost, quickProject)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [newHost, quickProject])

  const renderTask = (task: Task, markOf = flat.row) => {
    const host = hostOf(task.id)
    return host && <TaskCard
      key={task.id}
      host={host}
      mark={markOf(host)}
      view={view}
      task={task}
      shownStatus={boardStatus(task, working)}
      tasks={each.find((its) => its.host === host)?.value ?? tasks}
      now={drawnAt.find((its) => its.host === host)?.value ?? Date.now()}
      language={getLanguage()}
      fresh={freshId === task.id}
      renaming={renamingId === task.id}
      menuOpen={menu?.id === task.id}
      draggable={(view === 'board' || view === 'swimlanes') && renamingId !== task.id && manualMoves(task.status).length > 0}
      dragging={dragId === task.id}
      onDragBegin={beginDrag}
      onDragEnd={endDrag}
      onRenamed={endRename}
      onMenu={openMenu}
    />
  }
  const quickAdd = <HostScope key={newHost} host={newHost}><TaskQuickAdd project={quickProject} onCreated={setFreshId} instead={boardHost} /></HostScope>
  const empty = <p className="task-board-column-empty">{narrowed ? t('DependencyPicker.noMatchingTasks') : t('TaskBoard.empty')}</p>
  const more = hidden > 0 && (
    <button type="button" className="task-board-more" onClick={() => useBoardFilter.setState({ allDone: true })}>{tr('TaskBoard.showEarlier', { hidden })}</button>
  )

  function renderRows() {
    if (!rows.length) return empty
    if (view === 'list') {
      return <ul className="task-board-list">{rows.map((task) => <li key={task.id}>{renderTask(task)}</li>)}</ul>
    }
    if (view === 'table') {
      return (
        <table className="task-board-table">
          <thead><tr>
            <th scope="col">{t('ConversationList.title')}</th>
            <th scope="col">{t('TaskActions.status')}</th>
            <th scope="col">{t('ConversationPeek.projects')}</th>
            <th scope="col">{t('NewTaskDialog.assignee')}</th>
            <th scope="col">{t('ConversationList.recentActivity')}</th>
            <th scope="col">{t('TaskBoard.action')}</th>
          </tr></thead>
          <tbody>{rows.map((task) => renderTask(task))}</tbody>
        </table>
      )
    }
    return (
      <table className="task-board-lanes" style={{ minWidth: 144 + 240 * columns.length, maxWidth: 144 + 400 * columns.length }}>
        <thead><tr>
          <th scope="col">{t('TaskBoard.primaryProject')}</th>
          {columns.map((column) => (
            <th scope="col" key={column.status} data-status={column.status}>
              <span className="task-board-column-title"><ColumnTitle column={column} /></span>
            </th>
          ))}
        </tr></thead>
        <tbody>
          {hostLanes(rows, projects, working).map((of) => {
            const { places, lane } = of
            const hosts = places.map(({ host }) => host)
            const [lead] = places
            const marks = marksOf('project', { hosts, project: lead?.project })
            return <tr key={lead ? `${lead.host} ${lead.project}` : ''}>
              <th scope="row" title={places.length > 1 ? places.map(({ host, project }) => onHost(host, project)).join('\n') : lead?.project}>
                {lead ? <><HostScope host={lead.host}><ProjectIcon path={lead.project} /></HostScope>{placesName(places)}<Mark host={lead.host} hosts={hosts} mark={marks.heading} interrupted={interrupted(lead.host)} /></> : t('ProjectPicker.noProject')}
              </th>
              {columns.map(({ status }) => (
                <td key={status} data-status={status} {...dropZone(status, of)}>{lane[status]?.map((task) => renderTask(task, marks.row))}</td>
              ))}
            </tr>
          })}
        </tbody>
      </table>
    )
  }

  return (
    <section className="task-board" aria-label={t('GitInspector.task')}>
      <header className="task-board-header">
        <h2>{t('GitInspector.task')}</h2>
        <span id="task-board-view" hidden>{t('TaskBoard.view')}</span>
        <Segmented<BoardView>
          labelId="task-board-view"
          value={view}
          options={[
            { value: 'board', label: t('TaskBoard.board') },
            { value: 'list', label: t('TaskBoard.list') },
            { value: 'table', label: t('TaskBoard.table') },
            { value: 'swimlanes', label: t('TaskBoard.swimlanes') }
          ]}
          onChange={(next) => setPreference('taskBoardView', next)}
        />
        <input
          className="input task-board-search"
          type="search"
          aria-label={t('DependencyPicker.searchTasks')}
          placeholder={t('TaskBoard.titleSourceKeyOrTaskId')}
          value={filter.query}
          onChange={(event) => useBoardFilter.setState({ query: event.target.value })}
        />
        <HostFilterPicker filter="boardHiddenHosts" onChange={() => useBoardFilter.setState({ project: null, projectHost: null })} />
        <ProjectFilter each={each} several={several} merged={projects} value={filter.project} valueHost={projectHost} />
        <AgentFilter tasks={list} agent={filter.agent} profile={filter.profile ?? null} />
        <span className="task-board-spacer" />
        <button
          type="button"
          className="task-board-chip"
          aria-pressed={abandoned}
          onClick={() => setPreference('showAbandonedTasks', !abandoned)}
        >{t('ChatRequestCards.cancelled')}</button>
        <SortButton value={sort} />
        <button type="button" className="button primary task-board-new" data-tour-target="new-task" onClick={newTask}>{tr('TaskBoard.newTask', { value1: <span className="task-board-key">{newTaskKey}</span> })}</button>
        <button type="button" className="tool-button task-board-close" aria-label={t('BackdropPicker.close')} data-tooltip={t('BackdropPicker.close')} onClick={openOverview}><CloseIcon /></button>
      </header>
      {view === 'board' ? (
        <TaskDependencies columns={columns}>
          <div className="task-board-columns">
            {columns.map((column) => (
              <section key={column.status} className="task-board-column" aria-label={STATUS_LABEL[column.status]} data-status={column.status} {...dropZone(column.status)}>
                <h3 className="task-board-column-title"><ColumnTitle column={column} /></h3>
                {column.status === 'pending' ? quickAdd : column.total === 0 && empty}
                {column.tasks.map((task) => renderTask(task))}
                {column.status === 'done' && more}
              </section>
            ))}
          </div>
        </TaskDependencies>
      ) : (
        <div className="task-board-rows">
          {quickAdd}
          {renderRows()}
          {more}
        </div>
      )}
      {menu && menuTask && (
        <ItemScope id={menuTask.id}>{interrupted(hostOf(menuTask.id)) ? <OutOfReachMenu at={menu.at} onClose={closeMenu} /> : <TaskContextMenu task={menuTask} at={menu.at} onClose={closeMenu} onRename={() => setRenamingId(menuTask.id)} />}</ItemScope>
      )}
    </section>
  )
}

function ColumnTitle({ column }: { column: BoardColumn }) {
  return (
    <>
      <StatusIcon status={column.status} decorative />
      <span>{STATUS_LABEL[column.status]}</span>
      <span className="count">{column.total}</span>
    </>
  )
}

// `places`: where its project is, on each computer with a task here; none for what has no project.
type BoardLane = { places: readonly ProjectPlace[]; lane: Partial<Record<TaskStatus, Task[]>> }

// The lanes in the order their first tasks come.
function hostLanes(rows: readonly Task[], projects: MergedProjects, working: ReadonlySet<string>): BoardLane[] {
  const hosts = new Map(rows.map((task) => [task, hostOf(task.id)]))
  const lanes = boardLanes(rows, (task) => {
    const host = hosts.get(task)
    const project = task.repos[0]?.path
    return host && project ? projects.id(host, project) : null
  }, working)
  return lanes.map(([, lane]) => {
    const tasks = Object.values(lane).flat()
    const [first] = tasks
    const host = first && hosts.get(first)
    const project = first?.repos[0]?.path
    return { lane, places: host && project ? projects.places(host, project).filter((place) => tasks.some((task) => hosts.get(task) === place.host)) : [] }
  })
}

type TaskCardProps = {
  host: HostKey
  // How it says which computer it is on (host-marks.ts).
  mark: RowMark
  view: BoardView
  task: Task
  // The column it is in, which for a review is not its own status (protocol's review-task.ts).
  shownStatus: TaskStatus
  // Its own computer's, which are all it can wait on.
  tasks: Readonly<Record<string, Task>>
  now: number
  // What the texts are in, for the card to be drawn anew when that changes.
  language: string
  fresh: boolean
  renaming: boolean
  menuOpen: boolean
  draggable: boolean
  dragging: boolean
  onDragBegin: (id: string, event: DragEvent<HTMLElement>) => void
  onDragEnd: () => void
  onRenamed: () => void
  onMenu: (id: string, at: MenuPoint) => void
}

// Drawn anew as its own computer's tasks change, not as another's do.
const TaskCard = memo(function TaskCard(props: TaskCardProps) {
  return <HostScope host={props.host}><Card {...props} /></HostScope>
})

function Card({ mark, view, task, shownStatus, tasks, now, fresh, renaming, menuOpen, draggable, dragging, onDragBegin, onDragEnd, onRenamed, onMenu }: TaskCardProps) {
  const host = useHostKey()
  const outOfReach = useOutOfReach()
  useHostPreferences((p) => p.projectNames)
  const turn = useChatTurn(task)
  const activity = useTaskActivity(task)
  const pullRequests = livePullRequests(usePullRequests(task.id))
  const dependencies = task.dependsOn.map((id) => tasks[id]).filter((dependency) => dependency !== undefined)
  const profile = useTaskProfile(task)
  const squad = useCore((s) => task.squadId ? s.squads[task.squadId] : undefined)
  const offered = cardAction(task, dependencies, turn, pullRequests, profile)
  const action = offered && outOfReach ? { ...offered, reason: outOfReach } : offered
  // A chat task that has not started its work: planning, or holding the plan it saved.
  const planning = task.status === 'pending' && task.conversationId !== null
  const hasBadges = useHasBadges('task', task.id)
  const taskAgent = useTaskAgentIdentity(task)
  const assignee = task.squadId ? squad?.name ?? t('NewTaskDialog.developmentSquad')
    : profile?.name ?? taskAgent?.label ?? t('TaskExecutorPicker.chooseLater')
  const projects = projectNames(host, task.repos.map((repo) => repo.path))
  const attributes = {
    className: 'task-card',
    'data-task-id': task.id,
    'data-menu-open': menuOpen || undefined,
    'data-fresh': fresh || undefined,
    'data-interrupted': outOfReach !== null || undefined,
    'data-abandoned': task.status === 'abandoned' || undefined,
    onClick(event: MouseEvent<HTMLElement>) {
      if (!renaming && !(event.target instanceof Element && event.target.closest('.task-card-action'))) selectTask(task.id)
    },
    onContextMenu(event: MouseEvent<HTMLElement>) {
      event.preventDefault()
      onMenu(task.id, menuPoint(event))
    }
  }
  const summary = (
    <>
      {renaming ? (
        <TitleEditor title={task.title} label={t('NewTaskDialog.taskTitle')} onSave={(title) => saveTaskText(host, task.id, 'title', title)} onDone={onRenamed} />
      ) : (
        <button type="button" className="task-card-title" title={task.title}>
          {task.title}
          {dependencies.length > 0 && <span className="visually-hidden">{t('TaskBoard.dependencies', { titles: dependencies.map((dependency) => dependency.title).join(t('labels.listSeparator')) })}</span>}
          <SpokenMark mark={mark} interrupted={outOfReach !== null} />
        </button>
      )}
      {(planning || task.source || pullRequests.length > 0 || waitingOn(task, tasks) > 0 || hasBadges) && (
        <span className="task-card-tags">
          {task.source && <><span className="task-tag mono">{task.source.key}</span><SourceCommentBadge target={{ kind: 'task', id: task.id }} /></>}
          {task.sourceInvestigationOnly && task.status === 'pending' && <span className="task-tag">{t('TaskBoard.sourceInvestigation')}</span>}
          {pullRequests.map((link) => <PullRequestChip key={link.repoPath} link={link} />)}
          {planning && <span className="task-tag task-tag-refining">{task.plan && !task.plan.approved ? t('TaskBoard.planSaved') : t('TaskBoard.planning')}</span>}
          {waitingOn(task, tasks) > 0 && <span className="task-tag">{t('TaskBoard.waitingForDependencies')}</span>}
          <PluginBadges kind="task" id={task.id} />
        </span>
      )}
      <TaskAlerts task={task} />
      {activity && <TaskActivity activity={activity} />}
    </>
  )
  const assigneeIcon = <span className="task-card-agent" title={assignee}>{squad ? <SquadMark squad={squad} /> : task.squadId ? <SquadIcon /> : profile ? <AgentAvatar id={profile.id} /> : <AgentIcon agent={task.agent} icon={taskAgent?.icon} />}</span>
  const time = <span className="task-card-time">{timeAgo(task.updatedAt, now)}</span>
  const button = action && (
    <span className="task-card-action">
      <button
        type="button"
        className="button"
        aria-disabled={action.reason !== null}
        data-tooltip={action.reason ? t('TaskActions.cannotYet', { label: action.label, reason: action.reason }) : action.hint}
        onClick={() => {
          if (!action.reason) action.run()
        }}
      >
        {action.label}
      </button>
    </span>
  )
  if (view === 'table') {
    return (
      <tr {...attributes}>
        <td><div className="task-card-summary">{summary}</div></td>
        <td><span className="status-pill" data-status={shownStatus}><StatusIcon status={shownStatus} decorative />{STATUS_LABEL[shownStatus]}</span></td>
        <td title={projects}>{mark ? <span className="task-card-place"><span className="task-card-project">{projects}</span><Mark mark={mark} interrupted={outOfReach !== null} /></span> : projects}</td>
        <td>
          {task.squadId || profile || task.agent
            ? <span className="task-card-meta" title={assignee}>{assigneeIcon}<span className="task-card-assignee">{assignee}</span></span>
            : assignee}
        </td>
        <td>{time}</td>
        <td>{button}</td>
      </tr>
    )
  }
  return (
    <article
      {...attributes}
      data-dragging={dragging || undefined}
      draggable={draggable && outOfReach === null}
      onDragStart={(event) => onDragBegin(task.id, event)}
      onDragEnd={onDragEnd}
    >
      {view === 'list' ? (
        <>
          <StatusIcon status={shownStatus} />
          <div className="task-card-summary">{summary}</div>
        </>
      ) : summary}
      <span className="task-card-meta">
        {assigneeIcon}
        <span className="task-card-project" title={projects}>{projects}</span>
        <Mark mark={mark} interrupted={outOfReach !== null} />
        {time}
      </span>
      {button}
    </article>
  )
}

// The board's filters and sort are the app's pickers, as wide as what they say and opening below.
function ProjectFilter({ each, several, merged, value, valueHost }: { each: readonly OfHost<Readonly<Record<string, Task>>>[]; several: boolean; merged: MergedProjects; value: string | null; valueHost: HostKey | null }) {
  // One on several computers is listed once, where the first of them has it.
  const projects = useMemo(() => {
    const every = each.flatMap(({ host, value: tasks }) => boardProjects(Object.values(tasks)).map((path) => ({ host, path, id: merged.id(host, path) })))
    const ids = new Set(every.map((project) => project.id))
    return [...ids].flatMap((id) => {
      const its = every.filter((project) => project.id === id)
      const [first] = its
      if (!first) return []
      const places = merged.places(first.host, first.path).filter((place) => its.some(({ host }) => host === place.host))
      return [{ ...first, places }]
    })
  }, [each, merged, getLanguage()])
  if (projects.length < 2 && value === null) return null
  // A path says which project only together with its computer.
  const id = (host: HostKey | null, path: string) => several && host ? merged.id(host, path) : path
  return (
    <ChatPicker
      label={t('TaskBoard.filterByProject')}
      value={value === null ? '' : id(valueHost, value)}
      placeholder={t('TaskBoard.allProjects')}
      options={[{ value: '', label: t('TaskBoard.allProjects') }, ...projects.map(({ host, path, places }) => ({ value: id(host, path), label: placesName(places), description: places.length > 1 ? places.map((place) => hostName(place.host)).join(t('labels.listSeparator')) : host === 'local' ? path : onHost(host, path) }))]}
      size="large"
      placement="below"
      onChange={(picked) => {
        const project = projects.find(({ host, path }) => id(host, path) === picked)
        useBoardFilter.setState({ project: project?.path ?? null, projectHost: project?.host ?? null })
      }}
    />
  )
}

const hostProfiles = (s: CoreState) => s.agentProfiles

// By the agent a task runs on, or by the saved agent it is given to.
function AgentFilter({ tasks, agent, profile }: { tasks: readonly Task[]; agent: AgentKind | null; profile: string | null }) {
  const eachProfiles = useHosts(hostProfiles)
  const used = AGENT_KINDS.filter((each) => tasks.some((task) => task.agent === each))
  const given = [...new Set(tasks.flatMap((task) => task.profileId ? [task.profileId] : []))].flatMap((id) => eachProfiles.flatMap(({ host, value }) => value[id] ? [{ ...value[id], host }] : []))
  if (used.length + given.length < 2 && agent === null && profile === null) return null
  return (
    <ChatPicker
      label={t('TaskBoard.filterByAgent')}
      value={executorValue({ agent, profileId: profile })}
      placeholder={t('TaskBoard.allAgents')}
      options={[
        { value: '', label: t('TaskBoard.allAgents') },
        ...given.map((each) => ({ value: executorValue({ agent: null, profileId: each.id }), label: each.name, icon: <HostScope host={each.host}><AgentAvatar id={each.id} /></HostScope> })),
        ...used.map((each) => ({ value: each, label: agentLabel(each), icon: <AgentIcon agent={each} /> }))
      ]}
      size="large"
      placement="below"
      onChange={(value) => {
        const picked = pickedExecutor(value)
        if (picked.kind === 'profile') useBoardFilter.setState({ agent: null, profile: picked.id })
        else useBoardFilter.setState({ agent: picked.kind === 'agent' ? AGENT_KINDS.find((each) => each === picked.agent) ?? null : null, profile: null })
      }}
    />
  )
}

function SortButton({ value }: { value: TaskSort }) {
  return (
    <ChatPicker
      label={t('ConversationList.sortBy')}
      value={value}
      placeholder={SORT_LABEL[value]}
      options={TASK_SORTS.map((sort) => ({ value: sort, label: SORT_LABEL[sort] }))}
      size="large"
      placement="below"
      align="end"
      onChange={(picked) => {
        const sort = TASK_SORTS.find((each) => each === picked)
        if (sort) setPreference('taskSort', sort)
      }}
    />
  )
}
