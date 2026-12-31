import { t, tr } from '../i18n'
import { Fragment, useCallback, useState } from 'react'
import type { ScheduledRun } from '@antumi/protocol'
import { selectConversation, selectTask, showView, useCore, useHostKey } from '../core-store'
import { useHostMarks, type RowMark } from '../host-marks'
import { useInterruptedHosts, useOutOfReach } from '../host-links'
import { HostScope, useHosts } from '../host-scope'
import { listsOf, mergedSchedules, useLaterHosts } from '../later-list'
import { agentLabel } from '../labels'
import { cancelSchedule, clearSchedules, reorderSchedules, rescheduleRun, runAction, runScheduleNow, scheduleState, TARGET_LABEL, UNATTENDED_LABEL, waitingForRunDependencies } from '../schedules'
import { AgentIcon, ArrowDownIcon, ArrowUpIcon, CalendarCheckIcon, CheckIcon, ClockIcon, CloseIcon, PlayIcon, WarningIcon } from './icons'
import { AgentsPageHeader } from './AgentsPageHeader'
import { Mark, SpokenMark } from './HostMark'
import { AwakeNotice, LaterHostHeading, LaterHostTools, LaterPermissions } from './LaterHosts'
import { SchedulePicker, useSettingsLink } from './SchedulePicker'
import { coreOf } from '../hosts'
import type { HostKey } from '../../../shared/backend-location'

// A task's chat is reached through its task, which the list of free conversations does not hold.
function openTarget(host: HostKey, run: ScheduledRun): void {
  const { target } = run
  if (target.kind === 'task') {
    selectTask(target.taskId)
    return
  }
  // A routine's run has a conversation only once it has started.
  const conversationId = target.kind === 'routine' ? run.conversationId : target.conversationId
  if (!conversationId) return
  const { conversations, tasks } = coreOf(host).getState()
  const owner = Object.values(tasks).find((task) => task.conversationId === conversationId)
  if (owner) {
    selectTask(owner.id)
    showView('chat')
  } else if (conversations[conversationId]) {
    selectConversation(conversationId)
  }
}

function Reschedule({ run, disabled }: { run: ScheduledRun; disabled: boolean }) {
  const host = useHostKey()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <span className="menu-anchor">
      <button type="button" className="tool-button" aria-label={t('SchedulesPanel.changeTime')} data-tooltip={t('SchedulesPanel.changeTime')} aria-haspopup="dialog" aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        <ClockIcon />
      </button>
      {open && (
        <SchedulePicker
          title={t('OverviewView.changeScheduledTime')}
          initial={run.notBefore}
          submitLabel={t('FileEditor.save')}
          onSchedule={async (notBefore) => (await rescheduleRun(host, run.id, notBefore)) !== null}
          onClose={close}
        />
      )}
    </span>
  )
}

function ScheduleSummary({ run, mark, away }: { run: ScheduledRun; mark: RowMark; away: boolean }) {
  const host = useHostKey()
  const action = runAction(run)
  return <>
    <span className="schedule-agent" role="img" aria-label={agentLabel(run.agent)} title={agentLabel(run.agent)}><AgentIcon agent={run.agent} /></span>
    <span className="schedule-main">
      <button type="button" className="schedule-title" title={run.title} onClick={() => openTarget(host, run)}>{run.title}<SpokenMark mark={mark} interrupted={away} /></button>
      <span className="schedule-meta" title={action}><Mark mark={mark} interrupted={away} />{TARGET_LABEL[run.target.kind]} · {action}</span>
    </span>
  </>
}

function OpenRow({ run, mark, index, count, now, onMove }: { run: ScheduledRun; mark: RowMark; index: number; count: number; now: number; onMove: (from: number, to: number) => void }) {
  const host = useHostKey()
  const away = useOutOfReach() !== null
  const waiting = run.status === 'waiting'
  const tasks = useCore((state) => state.tasks)
  const waitingDependencies = waitingForRunDependencies(run, tasks)
  return (
    <li className="schedule-row" data-status={run.status} data-interrupted={away || undefined}>
      <span className="schedule-index">{index + 1}</span>
      <ScheduleSummary run={run} mark={mark} away={away} />
      <span className="schedule-state">{waiting ? <ClockIcon /> : <PlayIcon />}<span>{scheduleState(run, now, tasks)}</span></span>
      <span className="schedule-actions">
        <button type="button" className="tool-button" aria-label={t('SchedulesPanel.moveEarlier')} data-tooltip={t('SchedulesPanel.moveEarlier')} disabled={away || index === 0} onClick={() => onMove(index, index - 1)}><ArrowUpIcon /></button>
        <button type="button" className="tool-button" aria-label={t('SchedulesPanel.moveLater')} data-tooltip={t('SchedulesPanel.moveLater')} disabled={away || index === count - 1} onClick={() => onMove(index, index + 1)}><ArrowDownIcon /></button>
        {waiting && run.target.kind !== 'resume' && !(run.target.kind === 'task' && run.target.afterDependencies) && <Reschedule run={run} disabled={away} />}
        {waiting && (
          <button
            type="button"
            className="tool-button schedule-start"
            aria-label={t('SchedulesPanel.startNow')}
            data-tooltip={waitingDependencies ? t('TaskBoard.waitingForDependencies') : t('SchedulesPanel.startNowIgnoringTimeAndQuota')}
            disabled={away || waitingDependencies}
            onClick={() => void runScheduleNow(host, run.id)}
          >
            <PlayIcon />
          </button>
        )}
        {waiting && (
          <button type="button" className="tool-button schedule-cancel" aria-label={t('ChatDock.cancelSchedule')} data-tooltip={t('ChatDock.cancelSchedule')} disabled={away} onClick={() => void cancelSchedule(host, run.id)}>
            <CloseIcon />
          </button>
        )}
      </span>
    </li>
  )
}

function SettledRow({ run, mark, now }: { run: ScheduledRun; mark: RowMark; now: number }) {
  const away = useOutOfReach() !== null
  const ResultIcon = run.status === 'failed' ? WarningIcon : run.status === 'started' ? CheckIcon : CloseIcon
  return (
    <li className="schedule-row" data-status={run.status} data-interrupted={away || undefined}>
      <span className="schedule-index" />
      <ScheduleSummary run={run} mark={mark} away={away} />
      <span className="schedule-state"><ResultIcon /><span>{scheduleState(run, now)}</span></span>
    </li>
  )
}

function Permissions() {
  const mode = useCore((s) => s.chatSettings?.unattendedMode ?? 'acceptEdits')
  const settingsLink = useSettingsLink()
  return tr('SchedulesPanel.runASpecifiedTaskOrConversationOnceStarts', { value1: UNATTENDED_LABEL[mode], ...settingsLink })
}

// The 预约 tab of the routines' page: every run scheduled to start once later, in the order they
// go on each computer, then what became of the recent ones.
export function SchedulesPanel() {
  const later = useLaterHosts()
  const { several, shown, byHost } = later
  const marksOf = useHostMarks()
  const interrupted = useInterruptedHosts()
  const every = useHosts((s) => s.schedules)
  const each = several ? every.filter(({ host }) => shown.includes(host)) : every
  const { queues, settled } = mergedSchedules(each)
  const open = queues.flatMap(({ value }) => value)
  const now = Date.now()
  const move = (host: HostKey, queue: readonly ScheduledRun[], from: number, to: number) => {
    const ids = queue.map((run) => run.id)
    const [moved] = ids.splice(from, 1)
    if (moved === undefined) return
    ids.splice(to, 0, moved)
    reorderSchedules(host, ids)
  }
  const markOf = (host: HostKey) => marksOf(byHost ? 'host' : 'none', { hosts: [host], ...(byHost ? { host } : {}) }).row(host)
  const queueRows = (host: HostKey, queue: readonly ScheduledRun[]) => queue.map((run, index) =>
    <HostScope key={run.id} host={host}><OpenRow run={run} mark={markOf(host)} index={index} count={queue.length} now={now} onMove={(from, to) => move(host, queue, from, to)} /></HostScope>)
  const clearable = [...new Set(settled.map(({ host }) => host))].filter((host) => !interrupted(host))
  return (
    <>
      <AgentsPageHeader title={t('OverviewView.schedules')} description={<LaterPermissions hosts={shown}><Permissions /></LaterPermissions>} />
      {queues.map(({ host, value }) => value.length > 0 && <HostScope key={host} host={host}>
        <AwakeNotice mode="auto">{(link) => tr('SchedulesPanel.keepComputerAwakeIsOffSchedulesWillNot', { link })}</AwakeNotice>
      </HostScope>)}
      <LaterHostTools of={later} />
      <section className="worktree-group schedule-group" aria-label={t('SchedulesPanel.waiting')}>
        <h3 className="worktree-group-title"><ClockIcon />{tr('SchedulesPanel.waiting_1507', { value1: open.length })}</h3>
        {open.length === 0
          ? <p className="schedule-empty"><ClockIcon /><span>{t('SchedulesPanel.noWaitingSchedulesUseTheClockIconIn')}</span></p>
          : byHost
            ? queues.map(({ host, value }) => value.length > 0 && <Fragment key={host}><LaterHostHeading host={host} count={value.length} /><ul className="worktree-list">{queueRows(host, value)}</ul></Fragment>)
            : <ul className="worktree-list">{queues.flatMap(({ host, value }) => queueRows(host, value))}</ul>}
      </section>
      {settled.length > 0 && (
        <section className="worktree-group schedule-group" aria-label={t('SchedulesPanel.recent')}>
          <h3 className="worktree-group-title"><CalendarCheckIcon />{tr('SchedulesPanel.recent_1510', { value1: settled.length, value2: <button type="button" className="link-button" disabled={clearable.length === 0} onClick={() => clearable.forEach(clearSchedules)}>{t('SchedulesPanel.clearHistory')}</button> })}</h3>
          {listsOf(settled, byHost).map(({ host: of, rows }) => <Fragment key={of ?? ''}>
            {of && <LaterHostHeading host={of} count={rows.length} />}
            <ul className="worktree-list">{rows.map(({ host, item: run }) => <HostScope key={run.id} host={host}><SettledRow run={run} mark={markOf(host)} now={now} /></HostScope>)}</ul>
          </Fragment>)}
        </section>
      )}
    </>
  )
}
