import { useCallback, useContext, useState } from 'react'
import { RpcError } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { getAllTodos, receiveTodos, useAllTodos, useTodoOverviewShown } from '../conversation-todos'
import { perform } from '../core-store'
import { useInterruptedHosts } from '../host-links'
import { useHostMarks } from '../host-marks'
import { HostScope, useHosts } from '../host-scope'
import { coreOf, hostOf } from '../hosts'
import { localized, t, tr } from '../i18n'
import { chatDayAndTime } from '../labels'
import { useMerged } from '../merged-hosts'
import { useMergedProjects } from '../merged-projects'
import { leaveOverview } from '../overview-leave'
import {
  classifyBatchFailures, completeOverviewTodos, filterOverviewTodos, groupTodosByProject, overviewTodos,
  pruneTodoSelection, selectableTodoTargets, selectedConversationCount, todoKey,
  type TodoCheckOutcome, type TodoEntry, type TodoGrouping, type TodoOwnerFilter, type TodoTarget, type TodoProjectGroup, type OverviewTodos as OverviewTodoList
} from '../overview-todos'
import { placesName } from '../project-names'
import { Mark, RowHostMark } from './HostMark'
import { ItemScope } from './HostScopes'
import { AgentIcon, FolderIcon } from './icons'
import { FoldedPanel } from './OverviewPanel'
import { ProjectIcon } from './ProjectIcon'
import { projectName } from './ProjectPicker'
import { Segmented } from './SettingsControls'
import { KeepChecked, TodoExit, TodoLineView, type TodoBatchControl, type TodoExits } from './TodoLineView'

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
  const exit = useContext(TodoExit)
  const openKeys = entry.lines.filter((line) => !line.item.done).map((line) => todoKey(line.conversationId, line.groupId, line.item.id))
  // A patrol's are in several conversations, so the rest unfold here rather than in one of them.
  const inPlace = batch.active || entry.patrol
  const shown = inPlace && expanded ? entry.lines : entry.lines.slice(0, SHOWN_TODOS)
  const more = entry.lines.length - SHOWN_TODOS
  return (
    <li className="overview-todo">
      <div className="overview-todo-head-row">
        {batch.active && <TodoGroupCheckbox label={entry.title} openKeys={openKeys} batch={batch} />}
        <button type="button" className="overview-todo-head" onClick={() => exit.open(entry)}>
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
        : <button type="button" className="link-button overview-todo-more" onClick={() => exit.open(entry)}>{tr('OverviewView.more_1303', { more: more })}</button>)}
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

const TODO_GROUPINGS = localized(() => ([
  { value: 'conversation' as const, label: t('OverviewView.groupByConversation') },
  { value: 'project' as const, label: t('OverviewView.groupByProject') }
] as const))
const TODO_OWNERS = localized(() => ([
  { value: 'all' as const, label: t('OverviewView.ownerAll') },
  { value: 'user' as const, label: t('OverviewView.ownerUser') },
  { value: 'agent' as const, label: t('OverviewView.ownerAgent') }
] as const))

const EXIT: TodoExits = {
  open: ({ taskId, conversationId }, quote) => leaveOverview({ to: 'todos', taskId, conversationId, ...(quote ? { quote } : {}) }),
  handOver: (host, conversationId, groupId, item) => leaveOverview({ to: 'handOver', host, conversationId, groupId, item })
}

// What is left to do across conversations: it waits on nobody, so it stands apart from what does.
export function OverviewTodos({ now }: { now: number }) {
  const tasks = useMerged((s) => s.tasks)
  const conversations = useMerged((s) => s.conversations)
  const todosShown = useTodoOverviewShown()
  const allTodos = useAllTodos()
  const [withArchived, setWithArchived] = useState(false)
  const [withEarlier, setWithEarlier] = useState(false)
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
  const routines = useHosts((s) => s.routines)
  const patrols = new Map(routines.flatMap(({ value }) => value.filter((routine) => routine.patrol).map((routine) => [routine.id, routine.title] as const)))
  // Asking for what agents can go on with asks for all of it, though it is folded among the earlier ones.
  const read = (archived: boolean, earlier: boolean, owner: TodoOwnerFilter) =>
    overviewTodos(allTodos, conversations, tasks, now, archived, kept, patrols, earlier || owner === 'agent')
  const todos = read(withArchived, withEarlier, todoOwner)
  const keepSelectable = (visible: OverviewTodoList, owner: TodoOwnerFilter) =>
    setSelectedTodos((current) => pruneTodoSelection(current, selectableTodoTargets(filterOverviewTodos(visible.entries, owner))))
  const projects = useMergedProjects()
  const filteredTodoEntries = filterOverviewTodos(todos.entries, todoOwner)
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
  const some = todos.entries.length > 0 || todos.earlier > 0
  const todoPanelActions = some ? (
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
        disabled={batchBusy || (!batchMode && selectableTargets.length === 0)}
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
  if (!todosShown || !(some || todos.archived > 0 || batchNotice !== null)) return null
  return (
    <FoldedPanel fold="todos" title={t('chatTools.toDos')} count={todos.current}>
      <TodoExit.Provider value={EXIT}>
      {todoPanelActions && <div className="overview-panel-actions">{todoPanelActions}</div>}
      {some ? <KeepChecked.Provider value={keep}>
        <div className="overview-todo-toolbar">
          <Segmented labelId="overview-todo-owner" value={todoOwner} options={TODO_OWNERS} disabled={batchBusy} onChange={(next) => {
            if (batchBusy) return
            setTodoOwner(next)
            keepSelectable(read(withArchived, withEarlier, next), next)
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
          <p className="overview-todo-empty muted">{t(todoOwner === 'all' ? 'OverviewView.noRecentToDos' : 'OverviewView.noMatchingToDos')}</p>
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
      {todos.earlier > 0 && todoOwner !== 'agent' && <button type="button" className="overview-day overview-disclosure" aria-expanded={withEarlier}
        disabled={batchBusy}
        onClick={() => {
          if (batchBusy) return
          const next = !withEarlier
          setWithEarlier(next)
          setBatchNotice(null)
          if (!next) keepSelectable(read(withArchived, false, todoOwner), todoOwner)
        }}>{t(withEarlier ? 'OverviewView.hideEarlierItems' : 'OverviewView.includeEarlierItems', { count: todos.earlier })}</button>}
      {todos.archived > 0 && <button type="button" className="overview-day overview-disclosure" aria-expanded={withArchived}
        disabled={batchBusy}
        onClick={() => {
          if (batchBusy) return
          const next = !withArchived
          setWithArchived(next)
          setBatchNotice(null)
          if (!next) keepSelectable(read(false, withEarlier, todoOwner), todoOwner)
        }}>{t(withArchived ? 'OverviewView.hideArchivedItems' : 'OverviewView.includeArchivedItems', { count: todos.archived })}</button>}
      </TodoExit.Provider>
    </FoldedPanel>
  )
}
