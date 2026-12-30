import { t } from '../i18n'
import { openOverview } from '../window-store'
import { DashboardPanel } from './DashboardPanel'
import { FrontScope } from './HostScopes'
import { CloseIcon } from './icons'

export function StatsView() {
  return (
    <section className="worktrees-page stats-page" aria-label={t('OverviewView.statistics')}>
      <header className="worktrees-header">
        <div className="worktrees-heading">
          <h2>{t('OverviewView.statistics')}</h2>
        </div>
        <button type="button" className="tool-button" aria-label={t('BackdropPicker.close')} data-tooltip={t('BackdropPicker.close')} data-tooltip-side="top-end" onClick={openOverview}>
          <CloseIcon />
        </button>
      </header>
      <FrontScope><DashboardPanel /></FrontScope>
    </section>
  )
}
