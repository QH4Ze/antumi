import { PluginOriginPill } from './PluginOriginPill'
import { SourceUpdatesPanel } from './SourceUpdatesPanel'
import { SourceWritebackPanel } from './SourceWritebackPanel'
import { localized, t, tr } from '../i18n'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { checkChangePrimary, checkEditProjects, shortTaskId, type Task } from '@antumi/protocol'
import { selectConversation, selectTask, updateTask, useCore, useTaskCancelSupported, useHostKey } from '../core-store'
import { dayAndTime } from '../labels'
import { saveTaskText, unsavedTaskText, useUnsavedTaskText, useTaskSaveState, type SaveState } from '../unsaved-edits'
import { MarkdownEditor } from './MarkdownEditor'
import { SourceLink } from './SourceLink'
import { SourceSnapshotCard } from './SourceSnapshotCard'
import { ConversationSourceFix } from './SourceFixStatus'
import { TaskChannelSourceCard } from './TaskChannelSourceCard'
import { BoardCrumb } from './TaskBoard'
import { TaskAlerts } from './TaskAlerts'
import { RowHostMark } from './HostMark'
import { OutOfReachNotice } from './OutOfReach'
import { useOutOfReach } from '../host-links'
import { TaskPlanCard } from './TaskPlanCard'
import { TaskImages, useImageAdder } from './TaskImages'
import { reopenTask, TaskStatusMenu, TaskSteps, TaskToolbar } from './TaskActions'
import { DependencyPicker, TaskDependents } from './DependencyPicker'
import { ProjectPicker } from './ProjectPicker'
import { TaskStarts } from './TaskStarts'
import { TaskAutoRun } from './TaskAutoRun'
import { PluginBadges } from './PluginBadges'

export function TaskTitle({ value, save }: { value: string; save: (next: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  // A shortcut can unmount the field without blurring it. Only flush user edits, and only once.
  const pending = useRef<(() => void) | null>(null)
  const flush = () => {
    const commit = pending.current
    pending.current = null
    commit?.()
  }
  useLayoutEffect(() => flush, [])

  return (
    <input
      className="input title-input"
      value={draft ?? value}
      maxLength={200}
      aria-label={t('ConversationList.title')}
      onChange={(event) => {
        const text = event.target.value
        const next = text.trim()
        setDraft(text)
        pending.current = next && next !== value ? () => save(next) : null
      }}
      onBlur={() => {
        flush()
        setDraft(null)
      }}
    />
  )
}

const SAVE_TEXT: Record<SaveState, string> = localized(() => ({
  saving: t('McpSettingsSection.saving'),
  saved: t('TaskDetail.saved'),
  failed: t('TaskDetail.saveFailedRetriesAutomaticallyAfterCoreReconnects')
}))

function SaveIndicator({ taskId }: { taskId: string }) {
  const state = useTaskSaveState(taskId)
  return state && <span className="save-state" data-state={state} role="status">{SAVE_TEXT[state]}</span>
}

// Why a task was cancelled, and the way back; how many times it was redone, why last, and where the
// earlier goes are kept. From before redoing kept the task: which task a redo came from, or took over.
function Lineage({ task, tasks }: { task: Task; tasks: Record<string, Task> }) {
  const link = (other: Task) => (
    <button type="button" className="link-button" onClick={() => selectTask(other.id)}>
      {t('labels.quoted', { text: other.title })}
    </button>
  )
  const reopenable = useTaskCancelSupported()
  if (task.status === 'abandoned') {
    const successor = Object.values(tasks).find((other) => other.derivedFrom === task.id)
    const reason = task.abandonReason
    if (!successor && reopenable) {
      const reopen = (children: ReactNode) => <button type="button" className="link-button" onClick={() => void reopenTask(task)}>{children}</button>
      return <p className="lineage" data-abandoned="true">{reason ? tr('TaskDetail.cancelledBecauseReopen', { reason, link: reopen }) : tr('TaskDetail.cancelledReopen', { link: reopen })}</p>
    }
    const next = successor && tr('TaskDetail.continuedByThisWorktreeRemainsOnDisk', { value1: link(successor) })
    return <p className="lineage" data-abandoned="true">{reason ? tr('TaskDetail.cancelledBecause', { reason, next }) : tr('TaskDetail.cancelled', { next })}</p>
  }
  const last = task.attempts.at(-1)
  if (last) {
    const branches = task.attempts.flatMap((attempt) => attempt.branches.map((kept) => kept.branch))
    const previous = branches.length > 0 && tr('TaskDetail.previousChangesAreOnBranch', { value1: <span className="mono">{branches.join(t('labels.listSeparator'))}</span> })
    return (
      <p className="lineage">{last.reason
        ? tr('TaskDetail.redoneTimesBecause', { count: task.attempts.length, reason: last.reason, previous })
        : tr('TaskDetail.redoneTimes', { count: task.attempts.length, previous })}</p>
    )
  }
  const predecessor = task.derivedFrom ? tasks[task.derivedFrom] : undefined
  if (!predecessor) {
    return null
  }
  return (
    <p className="lineage">{predecessor.abandonReason
      ? tr('TaskDetail.redoneFromAbandonedBecause', { task: link(predecessor), reason: predecessor.abandonReason })
      : tr('TaskDetail.redoneFromAbandoned', { task: link(predecessor) })}</p>
  )
}

export function TaskDetail({ taskId }: { taskId: string }) {
  const task = useCore((s) => s.tasks[taskId])
  if (!task) {
    return null
  }
  return <TaskDetailBody task={task} />
}

function TaskDetailBody({ task }: { task: Task }) {
  const outOfReach = useOutOfReach() !== null
  const host = useHostKey()
  const tasks = useCore((s) => s.tasks)
  // Text core has not confirmed yet wins over core's copy, so a failed save stays on screen.
  const title = useUnsavedTaskText(task.id, 'title') ?? task.title
  const dependents = Object.values(tasks).filter((other) => other.dependsOn.includes(task.id))
  const images = useImageAdder(task.id)

  return (
    <section className="detail task-detail" aria-label={t('NewTaskDialog.taskDetails')} {...images.handlers}>
      <header className="detail-header">
        <BoardCrumb />
        <span className="muted mono">{shortTaskId(task.id)}</span>
        <RowHostMark />
        <TaskAlerts task={task} />
        <SourceLink source={task.source} />
        {task.plugin && <PluginOriginPill pluginId={task.plugin} />}
        <PluginBadges kind="task" id={task.id} />
        <SaveIndicator taskId={task.id} />
        <TaskToolbar task={task} view="detail" />
      </header>
      <OutOfReachNotice />

      <div className="task-detail-layout" inert={outOfReach || undefined}>
        <div className="task-detail-heading">
          <TaskTitle value={title} save={(next) => saveTaskText(host, task.id, 'title', next)} />
          <Lineage task={task} tasks={tasks} />
          <div className="task-detail-actions">
            <TaskSteps task={task} labelled />
            {!task.conversationId && task.sourceInvestigationConversationId && (
              <button type="button" className="button" onClick={() => selectConversation(task.sourceInvestigationConversationId ?? null)}>
                {t('SourceInboxView.viewConversation')}
              </button>
            )}
          </div>
          {!task.conversationId && task.sourceInvestigationConversationId && <ConversationSourceFix id={task.sourceInvestigationConversationId} showTaskLink={false} />}
        </div>

        <aside className="task-detail-side" aria-label={t('TaskDetail.taskProperties')}>
          <div className="task-props">
            <TaskStatusMenu task={task} />
          </div>
          <dl className="props">
            <dt>{t('ChatMentionMenu.project')}</dt>
            <dd>
              <ProjectPicker
                projects={task.repos}
                locked={checkEditProjects(task) !== null}
                primaryLocked={checkChangePrimary(task) !== null}
                onChange={(repos) => void updateTask(task.id, { repos })}
              />
            </dd>
            <TaskStarts task={task} />
            <dt>{t('TaskDetail.dependencies')}</dt>
            <dd>
              <DependencyPicker
                taskId={task.id}
                dependsOn={task.dependsOn}
                onChange={(dependsOn) => void updateTask(task.id, { dependsOn })}
              />
              <TaskAutoRun task={task} />
            </dd>
            <dt>{t('FileMarkdown.image')}</dt>
            <dd>
              <TaskImages task={task} uploading={images.uploading} onAddFiles={(files) => void images.add(files)} />
            </dd>
            {dependents.length > 0 && (
              <>
                <dt>{t('TaskDetail.dependents')}</dt>
                <dd>
                  <TaskDependents dependents={dependents} />
                </dd>
              </>
            )}
          </dl>
          <p className="task-detail-created">{tr('TaskDetail.created', { value1: dayAndTime(task.createdAt) })}</p>
        </aside>

        <div className="task-detail-main">
          <SourceSnapshotCard task={task} />
          <TaskChannelSourceCard taskId={task.id} status={task.status} source={task.channelSource} />
          {task.source && <SourceUpdatesPanel target={{ kind: 'task', id: task.id }} />}
          {task.source && <SourceWritebackPanel target={{ kind: 'task', id: task.id }} />}
          <TaskPlanCard task={task} />

          <MarkdownEditor
            className="task-detail-details"
            value={unsavedTaskText(task.id, 'details') ?? task.details}
            onSave={(next) => saveTaskText(host, task.id, 'details', next)}
            label={t('NewTaskDialog.taskDetails')}
            hint={t('TaskDetail.goalContextAcceptanceCriteriaImportantFilesMarkdownSupported')}
          />
        </div>
      </div>
    </section>
  )
}
