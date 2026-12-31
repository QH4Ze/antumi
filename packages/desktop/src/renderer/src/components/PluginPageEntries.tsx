import { HostScope, useHosts } from '../host-scope'
import { openPluginPage, useWindow } from '../window-store'
import { useConfigurationHost } from '../front-host'
import { t, useLocale } from '../i18n'
import { availablePluginPages, pluginPageLabel } from '../plugin-pages'
import { pageBadgeOf, usePluginPageBadges } from '../plugin-page-badges'
import { PluginIconMark } from './PluginIconMark'
import { CountBadge } from './CountBadge'
import type { HostKey } from '../../../shared/backend-location'

type PageEntry = ReturnType<typeof availablePluginPages>[number]
type PageSummary = { key: string; entry: PageEntry; hosts: HostKey[] }

function PluginPageEntry({ entry, hosts, open, label }: { entry: PageEntry; hosts: HostKey[]; open: { plugin: string; page: string } | null; label: string }) {
  const wanted = useConfigurationHost()
  const host = hosts.includes(wanted) ? wanted : hosts[0] ?? wanted
  const badge = usePluginPageBadges.of(host)((s) => pageBadgeOf(s.index, entry.plugin, entry.page))
  const count = badge?.count ?? 0
  const failed = badge?.error === true
  const name = failed && count > 0 ? t('PluginPageEntries.countError', { label, count })
    : failed ? t('PluginPageEntries.error', { label })
      : count > 0 ? t('PluginPageEntries.count', { label, count }) : label
  const openIt = () => openPluginPage(host, entry.plugin, entry.page)
  return <HostScope host={host}>
    <button type="button" className="inbox-entry sidebar-plugin-page" aria-current={open?.plugin === entry.plugin && open.page === entry.page} aria-label={name} title={name} onClick={openIt}>
      <PluginIconMark icon={entry.info.icon} />
      <span className="sidebar-navigation-label">{label}</span>
      {/* Another host's count is no change of this one's, so it is not marked as one. */}
      <CountBadge key={host} count={count} aria-hidden="true" />
      {failed && <span className="inbox-entry-alert" aria-hidden="true">!</span>}
    </button>
  </HostScope>
}

// One entry per page of each enabled plugin. afterInbox puts a page right after the inbox; the rest
// stand beside the routines and agents. A page two hosts have is one entry, opening on the host the
// window's other pages show, else on one that has it, and showing that host's badge alone.
export function PluginPageEntries({ afterInbox = false }: { afterInbox?: boolean }) {
  const pages = useHosts((s) => s.rpc?.features.includes('plugin-pages') ? s.plugins : null)
  const open = useWindow((s) => s.section === 'plugin' && !s.settingsOpen && !s.marketOpen && !s.overviewOpen && !s.inboxOpen && !s.worktreesOpen && !s.routinesOpen ? s.pluginPage : null)
  const language = useLocale((s) => s.language)
  const entries = new Map<string, PageSummary>()
  for (const { host, value } of pages) {
    for (const entry of availablePluginPages(value)) {
      const key = `${entry.plugin}/${entry.page}`
      const known = entries.get(key)
      if (known) known.hosts.push(host)
      else entries.set(key, { key, entry, hosts: [host] })
    }
  }
  const shown = [...entries.values()].filter(({ entry }) => Boolean(entry.info.afterInbox) === afterInbox)
  // The rest keep the order core lists them in, which the user already knows.
  if (afterInbox) shown.sort((a, b) => a.entry.plugin.localeCompare(b.entry.plugin) || a.entry.page.localeCompare(b.entry.page))
  return <>{shown.map(({ key, entry, hosts }) => <PluginPageEntry key={key} entry={entry} hosts={hosts} open={open} label={pluginPageLabel(entry.info, language)} />)}</>
}
