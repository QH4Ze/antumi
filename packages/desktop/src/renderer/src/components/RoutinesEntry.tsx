import { t } from '../i18n'
import { useHosts, type OfHost } from '../host-scope'
import { setRoutinesOpen, useWindow } from '../window-store'
import { CountBadge } from './CountBadge'
import { ClockIcon } from './icons'

const total = (each: readonly OfHost<number>[]) => each.reduce((sum, { value }) => sum + value, 0)

// The way to what runs later, at the top of the sidebar beside the overview: the routines, whose
// conversations are kept out of the list below, with how many runs are unread; and the reservations,
// marked when one could not start, as the status bar marks it. Gone on a core without routines.
export function RoutinesEntry() {
  const open = useWindow((s) => s.routinesOpen && !s.marketOpen)
  const unread = total(useHosts((s) => s.routines.reduce((sum, routine) => sum + routine.unread, 0)))
  // A routine's runs are the routine's, counted above.
  const failed = total(useHosts((s) => s.schedules.filter((run) => run.status === 'failed' && run.target.kind !== 'routine').length))
  const supported = useHosts((s) => s.rpc?.features.includes('routines') ?? false).some(({ value }) => value)
  if (!supported) return null
  return (
    <button type="button" className="inbox-entry sidebar-routines" aria-current={open} data-tour-target="routines" aria-label={t('RoutinesEntry.scheduled')} title={t('RoutinesEntry.scheduled')} onClick={() => setRoutinesOpen(true)}>
      <ClockIcon />
      <span className="sidebar-navigation-label">{t('RoutinesEntry.scheduled')}</span>
      <CountBadge count={unread} aria-label={t('RoutinesEntry.unreadRuns', { unread: unread })} />
      {failed > 0 && <span className="inbox-entry-alert" role="img" aria-label={t('RoutinesEntry.schedulesFailedToStart', { failed: failed })} title={t('RoutinesEntry.schedulesFailedToStart', { failed: failed })}>!</span>}
    </button>
  )
}
