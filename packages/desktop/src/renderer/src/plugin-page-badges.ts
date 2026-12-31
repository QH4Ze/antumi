import type { PluginPageBadge, PluginPageBadgesChange } from '@antumi/protocol'
import { createPerHostStore } from './per-host-store'
import type { HostKey } from '../../shared/backend-location'

// The counts and errors plugins put on their own sidebar pages, as core pushed them: loaded once
// after connecting, then changed by what plugins.pageBadgesChanged says. Drawing an entry never
// asks a plugin or a remote host anything.
export const PLUGIN_PAGE_BADGES_FEATURE = 'plugin-page-badges'
export type PageBadgeIndex = Record<string, PluginPageBadge>

export const pageBadgeKey = (plugin: string, page: string): string => `${plugin}/${page}`
const EMPTY: readonly never[] = []

export function indexPageBadges(badges: readonly PluginPageBadge[]): PageBadgeIndex {
  const index: PageBadgeIndex = {}
  for (const badge of badges) index[pageBadgeKey(badge.plugin, badge.page)] = badge
  return index
}

// A plugin has one badge per page: a set replaces its earlier one, a clear removes it.
export function applyPageBadgesChange(index: PageBadgeIndex, change: PluginPageBadgesChange): PageBadgeIndex {
  if (change.set.length === 0 && change.cleared.length === 0) return index
  const next = { ...index }
  for (const { plugin, page } of change.cleared) delete next[pageBadgeKey(plugin, page)]
  for (const badge of change.set) next[pageBadgeKey(badge.plugin, badge.page)] = badge
  return next
}

export const pageBadgeOf = (index: PageBadgeIndex, plugin: string, page: string): PluginPageBadge | null => index[pageBadgeKey(plugin, page)] ?? null

export const usePluginPageBadges = createPerHostStore<{ index: PageBadgeIndex }>(() => ({ index: {} }))
export const receivePageBadges = (host: HostKey, badges: readonly PluginPageBadge[]): void => usePluginPageBadges.of(host).setState({ index: indexPageBadges(badges) })
export const receivePageBadgesChange = (host: HostKey, change: PluginPageBadgesChange): void => usePluginPageBadges.of(host).setState((state) => {
  const index = applyPageBadgesChange(state.index, change)
  return index === state.index ? state : { index }
})
export const forgetPageBadges = (host: HostKey): void => usePluginPageBadges.of(host).setState({ index: {} })
