import { useEffect, useRef, useState } from 'react'
import type { PluginInfo, PluginMarket, PluginMarketEntry, RpcConnection } from '@antumi/protocol'
import { installFromMarket, updateAfterReview } from './components/PluginAccessConfirm'
import { receivePlugins, useCore, useHostKey, usePerform } from './core-store'
import { onHost } from './host-links'
import { t } from './i18n'
import { showError } from './window-store'

// How the last install or update went, and whose it was: another entry's details do not show it.
export type MarketOutcome = { id: string; kind: 'done' | 'refused'; text: string }

// The market of the host in scope, and installing from it and updating what came from it.
export function usePluginMarket() {
  const host = useHostKey()
  const perform = usePerform()
  const plugins = useCore((state) => state.plugins)
  const [market, setMarket] = useState<PluginMarket | null>(null)
  const [loading, setLoading] = useState(false)
  // Why the market itself could not be read; one read from the cache says so in market.error.
  const [failure, setFailure] = useState<string | null>(null)
  // The entry being installed or updated.
  const [pending, setPending] = useState<string | null>(null)
  const [outcome, setOutcome] = useState<MarketOutcome | null>(null)
  const shown = useRef(false)
  useEffect(() => {
    shown.current = true
    return () => { shown.current = false }
  }, [])

  const load = async (refresh: boolean) => {
    setLoading(true)
    setFailure(null)
    const found = await perform((rpc) => rpc.call('plugins.market', refresh ? { refresh } : {}), setFailure)
    if (found) setMarket(found)
    setLoading(false)
  }
  // Declining what a plugin reaches is no outcome.
  const change = async (id: string, action: (rpc: RpcConnection) => Promise<PluginInfo | null>, done: string) => {
    if (pending !== null) return
    setPending(id)
    setOutcome(null)
    const changed = await perform(action, (reason) => {
      // Left while it ran: only a toast can say it now.
      if (shown.current) setOutcome({ id, kind: 'refused', text: reason })
      else showError(onHost(host, reason))
    })
    if (changed) {
      setOutcome({ id, kind: 'done', text: done })
      const listed = await perform((rpc) => rpc.call('plugins.list', {}))
      if (listed) receivePlugins(host, listed)
    }
    setPending(null)
  }
  return {
    market, setMarket, loading, failure, pending, outcome, load, plugins,
    install: (entry: PluginMarketEntry) => change(entry.id, (rpc) => installFromMarket(rpc, entry), t('PluginSettings.pluginInstalled')),
    update: (plugin: PluginInfo) => change(plugin.id, (rpc) => updateAfterReview(rpc, plugin), t('PluginSettings.checkedAndAppliedAvailableUpdates')),
    installedIds: new Set(plugins?.map((plugin) => plugin.id))
  }
}
