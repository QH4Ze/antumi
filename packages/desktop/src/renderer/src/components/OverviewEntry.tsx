import { t } from '../i18n'
import { useOverview } from '../core-store'
import { openOverview, useWindow } from '../window-store'
import { CountBadge } from './CountBadge'
import { DashboardIcon } from './icons'
import { useStatsShown } from './StatsEntry'

export function OverviewEntry() {
  const stats = useStatsShown()
  const open = useWindow((s) => s.overviewOpen && !s.marketOpen) && !stats
  const count = useOverview().counts.mine
  return (
    <button type="button" className="inbox-entry overview-entry" aria-current={open} data-tour-target="overview"
      title={t('OverviewEntry.overview', { value1: count ? t('OverviewEntry.itemsNeedYourResponse', { count: count }) : '' })}
      aria-label={t('OverviewEntry.overview', { value1: count ? t('OverviewEntry.itemsNeedYourResponse', { count: count }) : '' })} onClick={openOverview}>
      <DashboardIcon />
      <span className="sidebar-navigation-label">{t('OverviewEntry.overview_1276')}</span>
      <CountBadge count={count} data-waiting />
    </button>
  )
}
