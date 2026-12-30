import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useCore, useHostKey } from '../core-store'
import { HostScope } from '../host-scope'
import { t, tr } from '../i18n'
import { timeOfDay } from '../labels'
import { laterByDay, type HostRow, type Overview, type OverviewRow } from '../overview'
import { openRowConversation, rowConversation } from '../overview-conversation'
import { runRoutineNow } from '../routines'
import { rescheduleRun, runScheduleNow } from '../schedules'
import { RowHostMark } from './HostMark'
import { KIND_ICON, KIND_LABEL } from './OverviewWho'
import { primaryProjectName } from './ProjectPicker'
import { SchedulePicker } from './SchedulePicker'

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

function Meta({ row, reason }: { row: OverviewRow; reason: boolean }) {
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

// Something coming up, at its time on a line, the next of them marked.
function TimelineItem({ row, time, next }: { row: OverviewRow; time: string; next: boolean }) {
  const { busy, runNow } = useRunNow(row)
  const host = useHostKey()
  const conversation = useCore((s) => rowConversation(row, s))
  const Icon = KIND_ICON[row.kind]
  return (
    <li className="overview-timeline-item" data-next={next ? '' : undefined}>
      <time dateTime={new Date(row.at).toISOString()}>{time}</time>
      <span className="overview-timeline-dot" aria-hidden="true" />
      <div className="overview-row-main">
        <div className="overview-row-title"><span className="overview-kind" role="img" aria-label={KIND_LABEL[row.kind]}><Icon /></span><h4 title={row.title}>{row.title}</h4></div>
        <Meta row={row} reason={!time} />
      </div>
      <div className="overview-actions overview-secondary">
        {conversation && <button type="button" className="button ghost" aria-label={t('agentCli.openConversation', { title: row.title })} onClick={() => openRowConversation(host, row)}>{t('RoutinesSection.openConversation')}</button>}
        {row.scheduleId && row.kind === 'schedule' && <Reschedule id={row.scheduleId} />}
        {(row.kind === 'schedule' ? row.scheduleId : row.routineId) && <button type="button" className="button ghost" disabled={busy} aria-label={t('OverviewView.runNow_1294', { value1: row.title })} onClick={() => void runNow()}>{t('OverviewView.runNow')}</button>}
      </div>
    </li>
  )
}

function Timeline({ rows, time, next }: { rows: HostRow[]; time: (row: OverviewRow) => string; next?: string }): ReactNode {
  return <ol className="overview-timeline">{rows.map((row) => <HostScope key={`${row.host} ${row.key}`} host={row.host}><TimelineItem row={row} time={time(row)} next={row.key === next} /></HostScope>)}</ol>
}

// What comes up by itself: today at its time, later days folded, then what waits for something else.
export function OverviewTimeline({ next, now }: { next: Overview<HostRow>['next']; now: number }) {
  const [laterOpen, setLaterOpen] = useState(false)
  const nextUp = (next.byTime[0] ?? next.later[0])?.key
  return <>
    {next.byTime.length > 0 && <><h4 className="overview-day">{t('OverviewView.today')}</h4><Timeline rows={next.byTime} time={(row) => timeOfDay(row.at)} next={nextUp} /></>}
    {next.later.length > 0 && <>
      <button type="button" className="overview-day overview-disclosure" aria-expanded={laterOpen} onClick={() => setLaterOpen(!laterOpen)}>{tr('OverviewView.itemsTomorrowOrLater', { value1: next.later.length })}</button>
      {laterOpen && laterByDay(next.later, now).map(({ day, rows }) => <div key={day}>
        <h4 className="overview-day">{day}</h4>
        <Timeline rows={rows} time={(row) => timeOfDay(row.at)} next={nextUp} />
      </div>)}
    </>}
    {next.byCondition.length > 0 && <><h4 className="overview-day">{t('OverviewView.waitingForConditions_1328')}</h4><Timeline rows={next.byCondition} time={() => ''} /></>}
  </>
}
