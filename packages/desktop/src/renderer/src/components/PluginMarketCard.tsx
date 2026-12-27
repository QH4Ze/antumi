import { t } from '../i18n'
import type { MarketCategory, MarketRow } from '../plugin-market-view'
import { BoltIcon, BrainIcon, CalendarCheckIcon, CheckIcon, PullRequestIcon } from './icons'
import { PluginAuthorAvatar } from './PluginAuthorAvatar'
import { PluginIconMark } from './PluginIconMark'

export function categoryLabel(category: MarketCategory): string {
  if (category === 'tasks') return t('PluginMarket.categoryTasks')
  if (category === 'memory') return t('PluginMarket.categoryMemory')
  if (category === 'checkins') return t('PluginMarket.categoryCheckins')
  return t('PluginMarket.categoryTools')
}

export function CategoryIcon({ category }: { category: MarketCategory }) {
  if (category === 'tasks') return <PullRequestIcon />
  if (category === 'memory') return <BrainIcon />
  if (category === 'checkins') return <CalendarCheckIcon />
  return <BoltIcon />
}

// One entry as the grid shows it: what it is, what it is for and its one action. What it reaches and
// whether it was scanned are in the details, and in what installing asks; only what sets it apart
// from the others (not scanned, some systems only) is said here too. The name opens the details and
// stretches over the whole card; the action sits above that.
export function PluginMarketCard({ row, busy, working, onOpen, onInstall, onUpdate }: {
  row: MarketRow
  busy: boolean
  working: boolean
  onOpen: () => void
  onInstall: () => void
  onUpdate: () => void
}) {
  const { icon } = row
  return <div className="market-card">
    <div className="market-card-head">
      <span className="market-logo" data-image={icon && 'data' in icon ? '' : undefined}><PluginIconMark icon={icon} /></span>
      <span className="market-card-who">
        <button type="button" className="market-card-name" aria-haspopup="dialog" onClick={onOpen}>{row.name}</button>
        <span className="market-card-author"><PluginAuthorAvatar author={row.author} /><span className="market-card-author-name">{row.author}</span></span>
      </span>
      {row.update !== null
        ? <button type="button" className="market-get" disabled={busy} aria-label={t('PluginMarket.actionOn', { action: t('PluginMarket.update'), name: row.name })} onClick={onUpdate}>{working ? t('PluginSettings.processing') : t('PluginMarket.update')}</button>
        : row.installed ? <span className="market-got"><CheckIcon />{t('PluginSettings.installed')}</span>
        : row.unsupportedOn !== null ? <span className="market-got">{t('PluginMarket.unsupported')}</span>
        : <button type="button" className="market-get" disabled={busy} aria-label={t('PluginMarket.actionOn', { action: t('PluginMarket.install'), name: row.name })} onClick={onInstall}>{working ? t('PluginSettings.processing') : t('PluginMarket.install')}</button>}
    </div>
    <p className="market-card-description">{row.description}</p>
    <div className="market-card-foot">
      {row.category !== null && <span className="market-card-category"><CategoryIcon category={row.category} />{categoryLabel(row.category)}</span>}
      {row.platforms !== null && <span className="plugin-tag" data-warn={row.unsupportedOn !== null ? '' : undefined}>{t('PluginMarket.platformsOnly', { platforms: row.platforms })}</span>}
      <span className="market-card-version">{row.version === null ? t('PluginMarket.unscanned') : `v${row.version}`}</span>
    </div>
  </div>
}
