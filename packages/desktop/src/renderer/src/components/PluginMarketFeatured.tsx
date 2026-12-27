import office from '../assets/market-office.png'
import { t } from '../i18n'
import type { MarketRow } from '../plugin-market-view'
import { ArrowRightIcon, SparkIcon } from './icons'

// The market's banner: Antumi's pick (plugin-market-picks.ts) under a drawing of what it shows. The
// name is the listed plugin's own; the line under it and the drawing go with that one plugin.
export function PluginMarketFeatured({ row, onOpen }: { row: MarketRow; onOpen: () => void }) {
  return <section className="market-featured">
    <img className="market-featured-art" src={office} alt="" draggable={false} />
    <p className="market-featured-mark"><SparkIcon />{t('PluginMarket.featured')}</p>
    <h3>{row.name}</h3>
    <p className="market-featured-line">{t('PluginMarket.featuredLine')}</p>
    <button type="button" className="market-featured-open" aria-haspopup="dialog" onClick={onOpen}>{t('PluginMarket.viewPlugin')}<ArrowRightIcon /></button>
  </section>
}
