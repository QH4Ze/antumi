import { openPluginPage, useWindow } from '../window-store'
import { configurationHost } from '../front-host'
import { useHosts } from '../host-scope'
import { useLocale } from '../i18n'
import { availablePluginPages, pluginPageLabel } from '../plugin-pages'
import { PluginIconMark } from './PluginIconMark'
import type { HostKey } from '../../../shared/backend-location'

// One entry per page of each enabled plugin, beside the routines and agents. A page two hosts have is
// one entry, which opens it on the host the window's other pages show, else on one that has it.
export function PluginPageEntries() {
  const pages = useHosts((s) => s.rpc?.features.includes('plugin-pages') ? s.plugins : null)
  const open = useWindow((s) => s.section === 'plugin' && !s.settingsOpen && !s.marketOpen && !s.overviewOpen && !s.inboxOpen && !s.worktreesOpen && !s.routinesOpen && !s.codeReviewOpen ? s.pluginPage : null)
  const language = useLocale((s) => s.language)
  const entries = new Map<string, { entry: ReturnType<typeof availablePluginPages>[number]; hosts: HostKey[] }>()
  for (const { host, value } of pages) {
    for (const entry of availablePluginPages(value)) {
      const key = `${entry.plugin}/${entry.page}`
      const known = entries.get(key)
      if (known) known.hosts.push(host)
      else entries.set(key, { entry, hosts: [host] })
    }
  }
  return <>{[...entries].map(([key, { entry, hosts }]) => {
    const label = pluginPageLabel(entry.info, language)
    const openIt = () => {
      const wanted = configurationHost()
      const host = hosts.includes(wanted) ? wanted : hosts[0]
      if (host) openPluginPage(host, entry.plugin, entry.page)
    }
    return <button key={key} type="button" className="inbox-entry sidebar-plugin-page" aria-current={open?.plugin === entry.plugin && open.page === entry.page} aria-label={label} title={label} onClick={openIt}>
      <PluginIconMark icon={entry.info.icon} />
      <span className="sidebar-navigation-label">{label}</span>
    </button>
  })}</>
}
