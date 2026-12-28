import { useEffect, useState } from 'react'
import type { ResolvedFile } from '@antumi/protocol'
import { useCore, useHostKey } from '../core-store'
import { canOpenFile } from '../desktop-bridge'
import { browseResolvedFile, openResolvedFile, useOpensInBrowser } from '../file-actions'
import { t } from '../i18n'
import { marketFileViewer } from '../plugin-file-viewers'
import { usePluginMarket } from '../plugin-market'
import { marketRows } from '../plugin-market-view'
import { PluginMarketDetailDialog } from './PluginMarketDetail'
import './file-unavailable.css'

// The market's entry for a file nothing here opens. The market is asked for only by this: a file of
// that kind on screen, with no viewer for it.
function MarketOffer({ path }: { path: string }) {
  const rpc = useCore((state) => state.rpc)
  const { market, setMarket, pending, outcome, install, plugins, installedIds } = usePluginMarket()
  const served = rpc?.features.includes('plugin-market') ?? false
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!rpc || !served) return
    let current = true
    // An offer, so one that cannot be made says nothing.
    void rpc.call('plugins.market', {}).then((found) => { if (current) setMarket(found) }, () => {})
    return () => { current = false }
  }, [rpc, served])
  const entry = market && plugins ? marketFileViewer(market.entries, plugins, path, market.platform) : null
  if (!entry || !market) return null
  const row = marketRows([entry], installedIds, '', false, { stats: market.stats, platform: market.platform })[0]

  // Once core lists it, the file is shown by it and this offer is gone.
  return <>
    <button type="button" className="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{t('FileViewer.install', { name: entry.name })}</button>
    {open && row && <PluginMarketDetailDialog row={row} busy={pending !== null} working={pending !== null} status={null} refusal={outcome?.kind === 'refused' ? outcome.text : null}
      onInstall={() => { void install(entry) }} onClose={() => setOpen(false)} />}
  </>
}

// A file that is there but cannot be shown: why, and what else opens it. offer: a plugin could too.
export function FileUnavailable({ file, reason, offer = false, conversationId = null }: { file: ResolvedFile; reason: string; offer?: boolean; conversationId?: string | null }) {
  const host = useHostKey()
  const browsable = useOpensInBrowser(file.path)
  return <div className="inspector-empty file-unavailable">
    <p className="muted" role="status">{reason}</p>
    <div className="file-unavailable-actions">
      {offer && <MarketOffer path={file.path} />}
      {browsable && <button type="button" className="button" onClick={() => { void browseResolvedFile(host, file, conversationId) }}>{t('FileMenu.openInBrowser')}</button>}
      {canOpenFile() && <button type="button" className="button" onClick={() => { void openResolvedFile(host, file) }}>{t('FileMenu.openWithSystemDefaultApp')}</button>}
    </div>
  </div>
}
