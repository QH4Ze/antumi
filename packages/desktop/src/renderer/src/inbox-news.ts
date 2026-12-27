import type { SourceDescriptor, SourceInbox } from '@antumi/protocol'
import type { Notice } from './attention'
import { setHostPreference, useHostPreferences, type HostPreferences } from './host-preferences'
import { useWindow } from './window-store'
import { t } from './i18n'
import { activeInboxes, inboxTab, type ActiveInbox } from './source-inboxes'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// The issues each inbox listed while the user had it in front of them, so the sidebar can tell
// what arrived since from what they already looked over. Kept locally: without storage, every
// launch starts with nothing new.
// Each host's own (HostPreferences.inboxSeen): two may have the same tracker set up.
export type InboxSeen = HostPreferences['inboxSeen']

// Whether an active inbox lists an issue the user has not had in front of them.
export function hasFreshIssues(inboxes: Readonly<Record<string, SourceInbox>>, seen: InboxSeen): boolean {
  return Object.entries(inboxes).some(([key, inbox]) => {
    const known = seen[key]
    return inbox.active && known !== undefined && inbox.items.some((issue) => !known.includes(issue.key))
  })
}

// The inboxes on screen while the inbox page is: the chosen tab, or the one inbox there is.
export function shownInboxes(active: readonly ActiveInbox[], wanted: string | null): string[] {
  if (active.length <= 1) return active.map((entry) => entry.key)
  const chosen = inboxTab(active, wanted)
  return chosen ? [chosen] : []
}

// The record once `shown` inboxes were in front of the user. An inbox not recorded before starts
// as seen, so an upgrade does not light up with what it already held. Kept to what each inbox
// still lists, dismissed included, so it does not grow.
export function seenAfter(seen: InboxSeen, active: readonly ActiveInbox[], shown: ReadonlySet<string>): InboxSeen {
  let next: Record<string, string[]> | null = null
  for (const { key, inbox } of active) {
    const listed = [...inbox.items, ...inbox.dismissed].map((issue) => issue.key)
    const known = seen[key]
    const record = known === undefined || shown.has(key) ? listed : listed.filter((issueKey) => known.includes(issueKey))
    if (known && known.length === record.length && known.every((issueKey, i) => issueKey === record[i])) continue
    next = { ...(next ?? seen), [key]: record }
  }
  return next ?? seen
}

// A notification per inbox whose sync brought issues it did not list before. Nothing for one just
// loaded or just turned on: what it holds then is no news.
export function inboxNoticesBetween(prev: Readonly<Record<string, SourceInbox>>, active: readonly ActiveInbox[]): Notice[] {
  return active.flatMap(({ key, inbox, name }) => {
    const before = prev[key]
    if (!before?.active || before === inbox) return []
    const known = new Set([...before.items, ...before.dismissed].map((issue) => issue.key))
    const fresh = inbox.items.filter((issue) => !known.has(issue.key))
    const first = fresh[0]
    if (!first) return []
    const issue = `${first.key} ${first.title}`
    const body = fresh.length === 1 ? issue : t('inboxNews.newIssues', { count: fresh.length, issue })
    return [{ title: t('SourceInboxView.inbox', { name }), body, target: { kind: 'inbox', key } }]
  })
}

// Marks what is on screen as seen while the window is in front, as the inbox fills and when the
// user comes back to it.
export function startInboxSeen(host: HostKey): () => void {
  const update = () => {
    const { sources, inboxes } = coreOf(host).getState()
    const { inboxOpen, inboxTab, marketOpen } = useWindow.getState()
    const active = activeInboxes(sources, inboxes)
    const looking = inboxOpen && !marketOpen && (inboxTab === null || inboxTab.host === host) && !document.hidden && document.hasFocus()
    const seen = useHostPreferences.of(host).getState().inboxSeen
    const next = seenAfter(seen, active, new Set(looking ? shownInboxes(active, inboxTab?.key ?? null) : []))
    if (next !== seen) setHostPreference(host, 'inboxSeen', next)
  }
  update()
  const offCore = coreOf(host).subscribe((next, prev) => {
    if (next.inboxes !== prev.inboxes || next.sources !== prev.sources) update()
  })
  const offWindow = useWindow.subscribe((next, prev) => {
    if (next.inboxOpen !== prev.inboxOpen || next.marketOpen !== prev.marketOpen || next.inboxTab !== prev.inboxTab) update()
  })
  window.addEventListener('focus', update)
  return () => { offCore(); offWindow(); window.removeEventListener('focus', update) }
}
