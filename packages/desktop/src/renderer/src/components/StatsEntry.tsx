import { keepsStats } from '../core-store'
import { useFrontHost } from '../front-host'
import { useHosts } from '../host-scope'
import { t } from '../i18n'
import { openStats, useStatsOpen } from '../window-store'
import { ChartIcon } from './icons'

// Whether the host in front keeps them, asked from outside any host's scope.
function useStatsSupported(): boolean {
  const front = useFrontHost()
  return useHosts(keepsStats).find((each) => each.host === front)?.value ?? false
}

// Whether the statistics page is what shows: a host that keeps none gets the overview in its place.
export function useStatsShown(): boolean {
  const open = useStatsOpen()
  return useStatsSupported() && open
}

export function StatsEntry() {
  const supported = useStatsSupported()
  const open = useStatsShown()
  if (!supported) return null
  return (
    <button type="button" className="inbox-entry" aria-current={open} title={t('OverviewView.statistics')} aria-label={t('OverviewView.statistics')} onClick={openStats}>
      <ChartIcon />
      <span className="sidebar-navigation-label">{t('OverviewView.statistics')}</span>
    </button>
  )
}
