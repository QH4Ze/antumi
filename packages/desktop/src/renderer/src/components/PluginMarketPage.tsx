import { useEffect, useMemo, useRef, useState } from 'react'
import { PLUGIN_MARKET_OFFICIAL_REPOSITORY, PROJECT_GITHUB_URL } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { openHostSettings } from '../front-host'
import { t } from '../i18n'
import { modalOverlayOpen } from '../panel-shortcuts'
import { usePluginMarket } from '../plugin-market'
import { featuredRow, MARKET_SORTS, MARKET_UNFILTERED, marketFiltered, marketRows, marketUpdates, shownCategories, type MarketRow, type MarketSort } from '../plugin-market-view'
import { setMarketFocused, useWindow } from '../window-store'
import { ChatPicker } from './ChatPicker'
import { HostedTitle } from './HostPicker'
import { BlocksIcon, DashboardIcon, ExternalIcon, MaximizeIcon, PackageCheckIcon, RefreshIcon, RestoreIcon, SearchIcon, SortIcon } from './icons'
import { CategoryIcon, categoryLabel, PluginMarketCard } from './PluginMarketCard'
import { PluginMarketDetailDialog } from './PluginMarketDetail'
import { PluginMarketFeatured } from './PluginMarketFeatured'
import { PluginRecordsUnreadable } from './PluginRecordsUnreadable'
import './plugin-market.css'

// Where an author lists a plugin (the index repository's issue form) and learns to write one.
const SUBMIT_URL = `https://github.com/${PLUGIN_MARKET_OFFICIAL_REPOSITORY}/issues/new?template=submit-plugin.yml`
const GUIDE_URL = `${PROJECT_GITHUB_URL}/blob/main/docs/PLUGINS.md`

function sortLabel(sort: MarketSort): string {
  if (sort === 'recommended') return t('PluginMarket.sortRecommended')
  return sort === 'updated' ? t('PluginMarket.sortUpdated') : t('PluginMarket.sortName')
}

// The plugin market as a page of the window. It asks for the index when it opens and when the user
// refreshes it, never on a timer; a card opens the entry in full over the page.
export function PluginMarketPage() {
  const host = useHostKey()
  const rpc = useCore((state) => state.rpc)
  const unreadable = useCore((state) => state.pluginsState?.unreadable)
  const focused = useWindow((s) => s.marketFocused)
  const { market, loading, failure, pending, outcome, load, install, update, plugins, installedIds } = usePluginMarket()
  const [filters, setFilters] = useState(MARKET_UNFILTERED)
  const { query, category, installedOnly, sort } = filters
  const filter = (change: Partial<typeof filters>) => setFilters((now) => ({ ...now, ...change }))
  const [openId, setOpenId] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const served = rpc?.features.includes('plugin-market') ?? false

  const asked = useRef(load)
  asked.current = load
  // Again after a reconnect, which may be to a newer core.
  useEffect(() => { if (served) void asked.current(false) }, [rpc, served])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || modalOverlayOpen()) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], .xterm')) return
      event.preventDefault()
      search.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const updates = useMemo(() => marketUpdates(plugins ?? []), [plugins])
  const known = { stats: market?.stats, platform: market?.platform, updates }
  const all = marketRows(market?.entries ?? [], installedIds, '', false, known)
  const rows = marketRows(market?.entries ?? [], installedIds, query, installedOnly, { ...known, sort, category })
  const featured = marketFiltered(filters) ? null : featuredRow(all, market?.flagged ?? [])
  const open = all.find((row) => row.id === openId) ?? null
  // Before the list of plugins is known, nothing can tell what is installed.
  const busy = pending !== null || plugins === null
  const change = (row: MarketRow) => {
    const plugin = row.update === null ? undefined : plugins?.find((each) => each.id === row.id)
    void (plugin ? update(plugin) : install(row.entry))
  }
  const manage = () => openHostSettings(host, 'plugins')

  return <section className="market-page" aria-label={t('PluginMarket.title')}>
    {focused && <div className="titlebar-drag" />}
    <div className="market-inner">
      <header className="market-header">
        <span className="market-header-mark" aria-hidden="true"><BlocksIcon /></span>
        <HostedTitle>{t('PluginMarket.title')}</HostedTitle>
        <label className="market-search">
          <SearchIcon />
          <input ref={search} type="search" value={query} onChange={(event) => filter({ query: event.target.value })} placeholder={t('PluginMarket.search')} aria-label={t('PluginMarket.search')} />
          <kbd aria-hidden="true">/</kbd>
        </label>
        <button type="button" className="market-installed" aria-pressed={installedOnly} onClick={() => filter({ installedOnly: !installedOnly, category: null })}>
          <PackageCheckIcon />{t('PluginSettings.installed')}<span className="market-count">{all.filter((row) => row.installed).length}</span>
        </button>
        <button type="button" className="icon-button market-focus" aria-pressed={focused} aria-label={focused ? t('PluginMarket.unfocus') : t('PluginMarket.focus')} data-tooltip={focused ? t('PluginMarket.unfocus') : t('PluginMarket.focus')} data-tooltip-align="end" onClick={() => setMarketFocused(!focused)}>
          {focused ? <RestoreIcon /> : <MaximizeIcon />}
        </button>
      </header>

      {unreadable ? <PluginRecordsUnreadable unreadable={unreadable} />
        : rpc && !served ? <p className="market-note">{t('PluginMarket.notServed')}</p>
        : <>
          <div className="market-messages">
            {market?.error && <p className={market.from === 'network' ? 'update-error' : 'update-hint'} role="status">{t('PluginMarket.failed', { error: market.error })}{market.from !== 'network' ? ` ${market.from === 'cache' ? t('PluginMarket.fromCache') : t('PluginMarket.fromSnapshot')}` : ''}</p>}
            {failure && <p className="update-error" role="alert">{t('PluginMarket.failed', { error: failure })}</p>}
            {outcome && open === null && (outcome.kind === 'refused' ? <p className="modal-error" role="alert">{outcome.text}</p> : <p className="settings-status" role="status" data-ok>{outcome.text}</p>)}
          </div>
          {featured && <PluginMarketFeatured row={featured} onOpen={() => setOpenId(featured.id)} />}
          <div className="market-filters">
            <div className="market-categories" role="group" aria-label={t('PluginMarket.categories')}>
              <button type="button" aria-pressed={category === null} onClick={() => filter({ category: null })}><DashboardIcon />{t('PluginMarket.categoryAll')}</button>
              {shownCategories(all, category).map((each) => <button key={each} type="button" aria-pressed={category === each} onClick={() => filter({ category: each })}><CategoryIcon category={each} />{categoryLabel(each)}</button>)}
            </div>
            <div className="market-order">
              <button type="button" className="icon-button" aria-label={loading ? t('PluginMarket.refreshing') : t('PluginMarket.refresh')} data-tooltip={loading ? t('PluginMarket.refreshing') : t('PluginMarket.refresh')} disabled={loading || !served} aria-busy={loading} onClick={() => void load(true)}><RefreshIcon /></button>
              <ChatPicker label={t('PluginMarket.sort')} value={sort} placeholder="" align="end" placement="below" buttonIcon={<SortIcon />}
                options={MARKET_SORTS.map((each) => ({ value: each, label: sortLabel(each) }))}
                onChange={(value) => filter({ sort: MARKET_SORTS.find((each) => each === value) ?? MARKET_UNFILTERED.sort })} />
            </div>
          </div>
          {market !== null && <p className="visually-hidden" role="status">{t('PluginMarket.shown', { count: rows.length })}</p>}
          {market === null ? !failure && <p className="market-note">{rpc ? t('PluginMarket.loading') : t('coreStore.notConnectedToAntumiCore')}</p>
            : market.entries.length === 0 ? <p className="market-note">{t('PluginMarket.empty')}</p>
            : rows.length === 0 ? <div className="market-note"><p>{t('PluginSettings.noMatchingPlugins')}</p><button type="button" className="button" onClick={() => setFilters(MARKET_UNFILTERED)}>{t('PluginMarket.showAll')}</button></div>
            : <div className="market-grid">{rows.map((row) => <PluginMarketCard key={row.id} row={row} busy={busy} working={pending === row.id} onOpen={() => setOpenId(row.id)} onInstall={() => change(row)} onUpdate={() => change(row)} />)}</div>}
          {/* What came from a file or a repository is not the market's to list. */}
          {installedOnly && <p className="market-elsewhere">{t('PluginMarket.elsewhere')} <button type="button" className="link-button" onClick={manage}>{t('PluginMarket.manage')}</button></p>}
        </>}

      <footer className="market-footer">
        <a href={GUIDE_URL} target="_blank" rel="noopener noreferrer">{t('IntegrationHelp.developmentGuide')}<ExternalIcon /></a>
        <a href={SUBMIT_URL} target="_blank" rel="noopener noreferrer">{t('PluginMarket.submit')}<ExternalIcon /></a>
      </footer>
    </div>
    {open && <PluginMarketDetailDialog row={open} busy={busy} working={pending === open.id}
      status={outcome?.id === open.id && outcome.kind === 'done' ? outcome.text : null} refusal={outcome?.id === open.id && outcome.kind === 'refused' ? outcome.text : null}
      onInstall={() => change(open)} onUpdate={() => change(open)} onManage={manage} onClose={() => setOpenId(null)} />}
  </section>
}
