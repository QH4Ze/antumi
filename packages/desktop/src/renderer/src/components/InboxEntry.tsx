import { t } from '../i18n'
import { setInboxOpen } from '../core-store'
import { useEachHost, useHosts } from '../host-scope'
import { useWindow } from '../window-store'
import { useHostPreferences, type HostPreferences } from '../host-preferences'
import { hasFreshIssues } from '../inbox-news'
import { CountBadge } from './CountBadge'
import { InboxIcon } from './icons'
import { inboxLocked } from '../sidebar-entries'

const inboxSeen = (state: HostPreferences) => state.inboxSeen

// The way to the inbox, at the top of the sidebar beside the overview: an issue may become a task
// or be looked into in a conversation, so it belongs to neither list. Always there once a plugin
// brings a source (before it is signed in, the inbox says how). A failed sync shows in place of
// the count; once the user has looked the issues over, the count turns grey.
export function InboxEntry() {
  const open = useWindow((s) => s.inboxOpen && !s.marketOpen)
  const inboxes = useHosts((s) => s.inboxes)
  const locked = useHosts((s) => s.sources).some(({ value }) => inboxLocked(value))
  const active = inboxes.flatMap(({ value }) => Object.values(value)).filter((inbox) => inbox.active)
  const seen = useEachHost(useHostPreferences.of, inboxSeen)
  const fresh = inboxes.some(({ value }, i) => hasFreshIssues(value, seen[i]?.value ?? {}))
  if (!locked) return null
  const waiting = active.reduce((sum, inbox) => sum + inbox.items.length, 0)
  const failed = active.some((inbox) => inbox.problem)
  return (
    <button type="button" className="inbox-entry" aria-current={open}
      title={t('InboxEntry.inbox', { value1: failed ? t('InboxEntry.syncFailed') : waiting ? t(fresh ? 'InboxEntry.pendingFresh' : 'InboxEntry.pending', { waiting: waiting }) : '' })}
      aria-label={t('InboxEntry.inbox', { value1: failed ? t('InboxEntry.syncFailed') : waiting ? t(fresh ? 'InboxEntry.pendingFresh' : 'InboxEntry.pending', { waiting: waiting }) : '' })} onClick={() => setInboxOpen(true)}>
      <InboxIcon />
      <span className="sidebar-navigation-label">{t('InboxEntry.inbox_1125')}</span>
      {failed
        ? <span className="inbox-entry-alert" aria-hidden="true">!</span>
        : <CountBadge count={waiting} data-quiet={!fresh || undefined} />}
    </button>
  )
}
