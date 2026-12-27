import type { AutoInvestigationRun } from '@antumi/protocol'
import { quotaAlertText } from '@antumi/protocol'
import { getLocale, t } from './i18n'
import { attentionCount, newSquadQuestions, noticesBetween, unseenConversations, type Notice } from './attention'
import { openConversationTarget, selectTask, setInboxOpen, type CoreState } from './core-store'
import { openUsageCard, setInboxTab, setRoutinesOpen, useWindow } from './window-store'
import { pluginNotice } from './plugin-notification'
import { prNoticesBetween } from './pr-notices'
import { canNotify, canShowDesktopPet, canShowIsland, canShowRequestPopup, notify, onNotificationClick, setBadge, setRequestPopupMode, tellRequestPopupAttention, wantRequestPopup } from './desktop-bridge'
import { inboxNoticesBetween } from './inbox-news'
import { currentInstalledAgents } from './installed-agents'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { usePreferences, type Preferences } from './preferences'
import { quotaNoticesBetween } from './quota-notices'
import { newlyWaiting } from './request-popup'
import { routineNoticesBetween } from './routines'
import { scheduleNoticesBetween } from './schedules'
import { activeInboxes } from './source-inboxes'
import { REWORK_TOLD_MAX, untoldReworkNotices } from './source-automation'
import { expiredQuestion, noticeTarget, runNotice, runStopNotice } from './source-run-stop'
import { openHostSettings, rememberConfigurationHost } from './front-host'
import { onHost } from './host-links'
import { coreOf, followCores, hostKeys } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Where a notification click leads.
function openTarget(host: HostKey, target: Notice['target']): void {
  if (target.kind === 'none') return
  // A task may have gone since, and its host too.
  if (target.kind === 'task' && !coreOf(host).getState().tasks[target.id]) return
  if (target.kind === 'task') selectTask(target.id)
  else if (target.kind === 'pullRequest') {
    if (coreOf(host).getState().tasks[target.taskId]) selectTask(target.taskId, 'chat')
    else openConversationTarget(target.taskId)
    useWindow.setState({ pullRequestWanted: target.taskId })
  }
  else if (target.kind === 'conversation') openConversationTarget(target.id)
  else if (target.kind === 'providers') {
    openHostSettings(host, 'model-providers')
  } else if (target.kind === 'usage') openUsageCard(host, target.agent)
  else if (target.kind === 'inbox') {
    setInboxOpen(true)
    setInboxTab(host, target.key)
  } else {
    setRoutinesOpen(true, 'routines', host)
  }
}

// What the window does once for all its hosts: the count on the dock, the card of requests, and where
// a click on a notification leads.
export function startWindowNotifications(): void {
  startRequestPopup()
  if (!canNotify()) return
  startBadge()
  onNotificationClick(openTarget)
}

// What waits on every host together. Each host's own count is kept, so a change on one goes over no
// other's conversations.
export function startBadge(): () => void {
  const counts = new Map<HostKey, number>()
  let shown = -1
  const show = () => {
    const sum = hostKeys().reduce((total, host) => total + (counts.get(host) ?? 0), 0)
    if (sum === shown) return
    shown = sum
    setBadge(sum)
  }
  return followCores((host, next, prev) => {
    if (next.conversations === prev.conversations && next.tasks === prev.tasks && next.unseen === prev.unseen && next.routines === prev.routines && next.squadRuns === prev.squadRuns) return
    counts.set(host, attentionCount(next))
    show()
  }, () => {
    for (const host of [...counts.keys()]) if (!hostKeys().includes(host)) counts.delete(host)
    if (shown !== -1) show()
  })
}

// Tells the user what happened on a host while they were away: a system notification when the window
// is not in front; an agent held up on them, on the card at the top of the screen (request-popup.ts)
// when that is on. Reads the store from outside React, so a change is told of once however many views
// show it.
export function startNotifications(host: HostKey): () => void {
  if (!canNotify()) return () => {}
  const tell = (notice: Notice) => tellOf(host, notice)
  const toldTurns = new Set<string>()
  const toldFailures = new Set<string>()
  const toldStops = new Set<string>()
  let prev = coreOf(host).getState()
  if (prev.connection === 'connected') startReworkTold(host)
  return coreOf(host).subscribe((next) => {
    const away = usePreferences.getState().notifications && !document.hasFocus()
    if (away && next.quotaAlert && next.quotaAlert !== prev.quotaAlert && usePreferences.getState().quotaAdvice) {
      const alert = next.quotaAlert
      tell({ ...quotaAlertText(alert, getLocale() !== 'en'), target: alert.target.kind === 'agent' ? { kind: 'usage', agent: alert.target.agent } : { kind: 'providers' } })
    }
    // Only what the user allowed notifications for, and told of once however many windows are open.
    if (next.pluginNotification && next.pluginNotification !== prev.pluginNotification && usePreferences.getState().notifications) tell(pluginNotice(next.pluginNotification, next.plugins))
    const failure = next.workFailure
    if (failure && failure !== prev.workFailure && !toldFailures.has(failure.id)) {
      toldFailures.add(failure.id)
      if (toldFailures.size > 500) toldFailures.delete(toldFailures.values().next().value!)
      if (away) {
        const label = t(failure.kind === 'member' ? 'attention.teamMemberFailed' : 'attention.turnFailed')
        const reason = failure.reason === 'model-unavailable' ? t('attention.modelUnavailable')
          : failure.reason === 'credentials-invalid' ? t('attention.credentialsInvalid') : ''
        tell({ title: 'Antumi', body: reason ? `${label} · ${reason}` : label,
          target: { kind: 'conversation', id: failure.conversationId } })
      }
    }
    // Core tells of a stopped run again with each change to it while it waits: once is enough.
    const changed = next.sourceRunStopped && next.sourceRunStopped !== prev.sourceRunStopped ? next.sourceRunStopped : null
    const stopped = changed && (runStopNotice(changed) || expiredQuestion(changed)) ? runNotice(changed) : null
    if (stopped && !toldStops.has(stopped.key)) {
      toldStops.add(stopped.key)
      if (toldStops.size > 500) toldStops.delete(toldStops.values().next().value!)
      if (away) tell(stopped.notice)
    } else if (changed && !stopped) tellRework(host, [changed])
    if (next.connection === 'connected' && prev.connection !== 'connected') startReworkTold(host)
    // Back in touch with core: what it did on its own meanwhile, or while the app was closed.
    if (next.connection === 'connected' && prev.connection !== 'connected' && next.rpc?.features.includes('source-rework')) void catchUpRework(host, next)
    if ((next.conversations !== prev.conversations || next.tasks !== prev.tasks || next.squadRuns !== prev.squadRuns) && away) {
      for (const notice of noticesBetween(prev, next, !popupOn(), !islandUp())) {
        if (notice.turnKey) {
          if (toldTurns.has(notice.turnKey)) continue
          toldTurns.add(notice.turnKey)
          if (toldTurns.size > 500) toldTurns.delete(toldTurns.values().next().value!)
        }
        tell(notice)
      }
    }
    if (next.schedules !== prev.schedules && away) {
      scheduleNoticesBetween(prev.schedules, next.schedules).forEach(tell)
    }
    if (next.routines !== prev.routines && away) {
      routineNoticesBetween(prev.routines, next.routines).forEach(tell)
    }
    if (next.inboxes !== prev.inboxes && away) {
      inboxNoticesBetween(prev.inboxes, activeInboxes(next.sources, next.inboxes)).forEach(tell)
    }
    if (next.pullRequests !== prev.pullRequests && away) {
      prNoticesBetween(prev.pullRequests, next.pullRequests, next.tasks, next.conversations).forEach(tell)
    }
    // Advice seen while the window is in front counts as told: the usage bar shows it there.
    if (next.usage !== prev.usage && usePreferences.getState().quotaAdvice) {
      const told = useHostPreferences.of(host).getState().quotaAdviceSent
      const sent = new Set(told)
      const notices = quotaNoticesBetween(next.rpc?.features.includes('quota-alerts') ? null : prev.usage, next.usage, Date.now(), sent, currentInstalledAgents(host))
      if (sent.size > told.length) setHostPreference(host, 'quotaAdviceSent', [...sent].slice(-SENT_ADVICE_MAX))
      if (away) notices.forEach(tell)
    }
    prev = next
  })
}

// Which machine it happened on is news only where there are several.
function tellOf(host: HostKey, notice: Notice): void {
  notify(host, { ...notice, title: onHost(host, notice.title) })
}

// The quota advice already told of, kept across restarts so a relaunch does not tell it again.
// Only a convenience: without storage it is told again once per launch.
const SENT_ADVICE_MAX = 200

// What core did on its own after a handover (accepting, reworking, handing back, giving up), told
// once each whether or not the window is in front: nothing else on screen calls it out. Kept
// across launches, so what came while the app was closed is told once it is back; on a host met for
// the first time, from now on.
function startReworkTold(host: HostKey): void {
  if (useHostPreferences.of(host).getState().reworkTold === null) setHostPreference(host, 'reworkTold', { since: Date.now(), keys: [] })
}

function tellRework(host: HostKey, runs: readonly AutoInvestigationRun[]): void {
  if (!usePreferences.getState().notifications) return
  const told = useHostPreferences.of(host).getState().reworkTold
  if (told === null) return
  const untold = untoldReworkNotices(runs, told)
  if (untold.length === 0) return
  for (const notice of untold) {
    const run = runs.find((each) => notice.key.startsWith(`${each.id}:`))
    if (run) tellOf(host, { title: notice.title, body: notice.body, target: noticeTarget(run) })
  }
  setHostPreference(host, 'reworkTold', { since: told.since, keys: [...told.keys, ...untold.map((notice) => notice.key)].slice(-REWORK_TOLD_MAX) })
}

// The latest runs of every source with automation on, read again after a reconnect; a source that
// cannot be read is left for the next time.
async function catchUpRework(host: HostKey, state: CoreState): Promise<void> {
  const rpc = state.rpc
  if (!rpc) return
  const instances = (state.sources ?? []).flatMap((source) => source.instances.filter((entry) => entry.autoInvestigation?.config.enabled).map((entry) => ({ provider: source.provider, instance: entry.instance })))
  const pages = await Promise.all(instances.map((ref) => rpc.call('sources.autoInvestigations', { ...ref, limit: 100 }).catch(() => null)))
  tellRework(host, pages.flatMap((page) => page?.items ?? []))
}

const popupOn = () => canShowRequestPopup() && usePreferences.getState().island !== 'off'
// The island is up at the notch, showing what waits and what replied: those need no notification.
const islandUp = () => canShowIsland() && usePreferences.getState().island === 'always'

export function desktopPetHandlesPermissions(): boolean {
  const p = usePreferences.getState()
  return canShowDesktopPet() && p.petMode === 'desktop' && p.petShowPermissionBubble && !p.petDnd && p.island === 'requests'
}

// The card comes up for a request that arrives while the user is elsewhere, and goes when the
// setting is turned off; main puts it away when the window is back in front. Kept always, main
// holds the island up by itself and the card only expands it; the island hears from here which
// replies the user has not looked at, since only this window knows what it showed them.
function startRequestPopup(): void {
  if (!canShowRequestPopup()) return
  const tell = (island: Preferences['island']) => setRequestPopupMode(island === 'always' ? 'always' : 'requests')
  tell(usePreferences.getState().island)
  let told = ''
  const unseenOf = new Map<HostKey, string[]>()
  const tellUnseen = () => {
    const unseen = hostKeys().flatMap((host) => unseenOf.get(host) ?? [])
    const key = unseen.join('\n')
    if (key === told) return
    told = key
    tellRequestPopupAttention(unseen)
  }
  const readUnseen = (host: HostKey, s: CoreState) => { unseenOf.set(host, unseenConversations(s)) }
  const readAll = () => {
    unseenOf.clear()
    for (const host of hostKeys()) readUnseen(host, coreOf(host).getState())
    tellUnseen()
  }
  readAll()
  followCores((host, next, prev) => {
    if ((next.conversations !== prev.conversations || next.squadRuns !== prev.squadRuns) && popupOn() && !document.hasFocus()
      && (newlyWaiting(prev.conversations, next.conversations) || newSquadQuestions(prev, next).length > 0)) {
      if (!desktopPetHandlesPermissions()) wantRequestPopup(true)
    }
    if (next.conversations !== prev.conversations || next.unseen !== prev.unseen || next.tasks !== prev.tasks || next.squadRuns !== prev.squadRuns) {
      readUnseen(host, next)
      tellUnseen()
    }
  }, readAll)
  usePreferences.subscribe((next, prev) => {
    if (next.island === prev.island) return
    tell(next.island)
    if (next.island === 'off') wantRequestPopup(false)
  })
}
