import { useLayoutEffect, useRef } from 'react'
import { useAnsweredRows } from '../answered-rows'
import { closeBringOutcome, useBringOver, useBringSources } from '../bring-over-controller'
import { refreshAttentionSummaries, useCore, useHostKey, useOverview } from '../core-store'
import { canOpenOverviewWindow, openOverviewWindow } from '../desktop-bridge'
import { HostScope, useHostKeys, useHosts } from '../host-scope'
import { useHostPlace } from '../host-place'
import type { CoreState } from '../host-store'
import { t, tr } from '../i18n'
import { agoText, chatDayAndTime, dayWithWeekday } from '../labels'
import type { HostRow } from '../overview'
import { leaveOverview } from '../overview-leave'
import { rowChat, streamRows } from '../overview-stream'
import { inOverviewWindow } from '../overview-window-kind'
import { usePreferences } from '../preferences'
import { useFirstThings } from '../use-first-things'
import { setOverviewScroll, showError, useWindow } from '../window-store'
import { BringOverButton, BringOverList, BringOverOutcome, bringOutcomeTitle } from './BringOver'
import { SupportActions } from './ContactAuthor'
import { FirstThingsPanel } from './FirstThings'
import { HostMark, RowHostMark } from './HostMark'
import { OverviewAway } from './OverviewAway'
import { EachHost, FrontScope, NewScope } from './HostScopes'
import { CheckIcon, PopOutIcon } from './icons'
import { OverviewChatDialog } from './OverviewChatDialog'
import { Panel } from './OverviewPanel'
import { OverviewQuickStart } from './OverviewQuickStart'
import { OverviewGroup, useOpenRow, useRowKeys } from './OverviewStream'
import { OverviewTimeline } from './OverviewTimeline'
import { OverviewTodos } from './OverviewTodos'
import { OverviewWho, useRowActivity } from './OverviewWho'
import { WorkingSummary } from './WorkingSummary'
import './overview-view.css'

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
      <div className="overview-bring-over"><BringOverOutcome outcome={outcome} onOpen={(id) => leaveOverview({ to: 'chat', id })} /></div>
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

// Nothing waits. With nothing here at all, things to start with say more than that, as they do for a
// newcomer whatever else is here. They fill in pages of the main window, so the overview's own has none.
function Quiet({ quiet, empty }: { quiet: boolean; empty: boolean }) {
  const { things, newcomer } = useFirstThings()
  if (things.length > 0 && (empty || newcomer) && !inOverviewWindow()) return <FirstThingsPanel things={things} />
  if (!quiet) return null
  return (
    <div className="overview-quiet">
      <span className="overview-quiet-mark" aria-hidden="true"><CheckIcon /></span>
      <h3>{t('OverviewStream.nothingWaiting')}</h3>
      <p className="muted">{empty ? t('OverviewView.noWorkInProgress') : t('OverviewStream.nothingWaitingHint')}</p>
    </div>
  )
}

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

// Someone at work, to look in on: nothing here waits on the user.
function RunningRow({ row }: { row: HostRow }) {
  const activity = useRowActivity(row)
  const open = useOpenRow(row)
  return (
    <li>
      <button type="button" className="overview-run" data-chat={rowChat(row) ?? undefined} aria-label={t('OverviewView.open', { value1: row.title })} onClick={open}>
        <OverviewWho row={row} glyph="running" state={t('OverviewView.running')} />
        <span className="overview-run-main">
          <span className="overview-run-title" title={row.title}>{row.title}</span>
          {activity ? <WorkingSummary activity={activity} /> : <span className="overview-run-idle">{row.detail || t('OverviewView.starting')}</span>}
        </span>
        <span className="overview-run-end">
          <time className="overview-time" dateTime={new Date(row.at).toISOString()} title={chatDayAndTime(row.at)}>{agoText(row.at)}</time>
          <RowHostMark />
        </span>
      </button>
    </li>
  )
}

export function OverviewView() {
  // Never set in the overview's own window: only the main one is told of it.
  return useWindow((s) => s.overviewAway) ? <OverviewAway /> : <OverviewPage />
}

function OverviewPage() {
  const data = useOverview()
  const read = useHosts(reachedAndRead)
  const unheard = useHosts(neverAnswered)
  const reached = read.some(({ value }) => value) && read.every(({ value }, index) => value || unheard[index]?.value)
  const { answered, answerOf } = useAnsweredRows(data)
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (page.current) page.current.scrollTop = useWindow.getState().overviewScroll
  }, [])
  useRowKeys()
  const now = Date.now()
  const { counts } = data
  const mine = streamRows(data.mine, answered, 'mine')
  const unread = streamRows(data.unread, answered, 'unread')
  const quiet = mine.length === 0 && unread.length === 0
  const empty = Object.values(counts).every((count) => count === 0)
  // Nothing to lay out in lanes: not even a row still saying what was just done.
  const bare = empty && quiet
  const summary = [
    dayWithWeekday(new Date(now)),
    counts.mine > 0 && t('OverviewStream.waiting', { count: counts.mine }),
    counts.unread > 0 && t('RequestPopup.newReplies', { count: counts.unread }),
    counts.running > 0 && t('OverviewStream.running', { count: counts.running })
  ].filter(Boolean).join(' · ')
  return (
    <section ref={page} className="worktrees-page overview-page" aria-label={t('OverviewEntry.overview_1276')} onScroll={(event) => setOverviewScroll(event.currentTarget.scrollTop)}>
      <header className="worktrees-header">
        <div className="worktrees-heading">
          <h2>{t('OverviewEntry.overview_1276')}</h2>
          <p className="muted">{summary}</p>
        </div>
        {canOpenOverviewWindow() && !inOverviewWindow() && <button type="button" className="tool-button" aria-label={t('OverviewStream.ownWindow')} data-tooltip={t('OverviewStream.ownWindow')}
          onClick={() => void openOverviewWindow().then((opened) => { if (!opened) showError(t('PanelWindow.openFailed')) })}><PopOutIcon /></button>}
      </header>
      <EachHost><HostReading empty={empty} /></EachHost>
      {bare && reached && <FrontScope><BringOverPanel /></FrontScope>}
      {reached && <FrontScope><Quiet quiet={quiet} empty={bare} /></FrontScope>}
      {/* Lanes, from what the user acts on to what goes on without them. */}
      {!bare && <div className="overview-lanes">
        <OverviewGroup lane="mine" title={t('OverviewView.waitingOnMe')} count={counts.mine} rows={mine} section="mine" answerOf={answerOf} empty={t('OverviewStream.nothingWaiting')} />
        <OverviewGroup lane="unread" title={t('OverviewStream.newReplies')} count={counts.unread} rows={unread} section="unread" answerOf={answerOf} empty={t('OverviewStream.nothingNew')} />
        <div className="overview-side">
          <section className="overview-group" data-lane="running" aria-label={t('ChatTodos.inProgress')}>
            <h3>{t('ChatTodos.inProgress')}{counts.running > 0 && <span className="overview-count">{counts.running}</span>}</h3>
            {data.running.length === 0 ? <p className="overview-lane-empty">{t('OverviewStream.nothingRunning')}</p>
              : <ul className="overview-runs">{data.running.map((row) => <HostScope key={`${row.host} ${row.key}`} host={row.host}><RunningRow row={row} /></HostScope>)}</ul>}
          </section>
          <section className="overview-group" data-lane="later" aria-label={t('OverviewView.upNext')}>
            <h3>{t('OverviewView.upNext')}{counts.next > 0 && <span className="overview-count">{counts.next}</span>}</h3>
            {counts.next > 0 ? <div className="overview-panel"><OverviewTimeline next={data.next} now={now} /></div> : <p className="overview-lane-empty">{t('OverviewStream.nothingNext')}</p>}
            <OverviewTodos now={now} />
          </section>
        </div>
      </div>}
      {bare && <OverviewTodos now={now} />}
      {/* One place in the tree whatever the page holds, so what is being typed stays. */}
      <div className="overview-dock"><NewScope key="start"><OverviewQuickStart /></NewScope></div>
      <OverviewChatDialog mine={data.mine} />
    </section>
  )
}
