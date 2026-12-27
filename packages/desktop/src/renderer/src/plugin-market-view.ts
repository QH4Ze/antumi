import { isPinnedPluginEntry, PLUGIN_PLATFORM_NAMES, PLUGIN_PLATFORMS, pluginEntryAuthor, pluginRunsOn, type PluginDisplayIcon, type PluginFlag, type PluginInfo, type PluginMarketEntry, type PluginMarketStats, type PluginPlatform } from '@antumi/protocol'
import { contentText, getLanguage, t } from './i18n'
import { FEATURED_PLUGIN, RECOMMENDED_PLUGINS } from './plugin-market-picks'

// Kinds as the index spells them (the manifest's contributes keys). One this version does not know
// is left out of the list rather than shown as a raw key.
const KIND_TEXT: Record<string, () => string> = {
  sources: () => t('PluginMarket.kindSources'),
  pages: () => t('PluginMarket.kindPages'),
  fileViewers: () => t('PluginMarket.kindFileViewers'),
  skills: () => t('PluginMarket.kindSkills'),
  chatCommands: () => t('PluginMarket.kindChatCommands'),
  mcpServers: () => t('PluginMarket.kindMcpServers'),
  tools: () => t('PluginMarket.kindTools'),
  pets: () => t('PluginMarket.kindPets')
}

export function contributesLabels(kinds: readonly string[]): string[] {
  return kinds.flatMap((kind) => {
    const label = Object.hasOwn(KIND_TEXT, kind) ? KIND_TEXT[kind] : undefined
    return label ? [label()] : []
  })
}

// Scanned means this exact version was scanned on that day; an unpinned entry never was.
export type MarketStatus = { kind: 'scanned'; version: string; at: string } | { kind: 'unscanned' }

export function marketStatus(entry: PluginMarketEntry): MarketStatus {
  return isPinnedPluginEntry(entry) ? { kind: 'scanned', version: entry.version, at: entry.scanned.at } : { kind: 'unscanned' }
}

export function statusText(status: MarketStatus): string {
  return status.kind === 'scanned' ? t('PluginMarket.scanned', { version: status.version }) : t('PluginMarket.unscanned')
}

// What a plugin is for, told from the kinds the index lists for it. The first that fits: a memory
// brings tools and settings too.
export const MARKET_CATEGORIES = ['tasks', 'memory', 'tools', 'checkins'] as const
export type MarketCategory = (typeof MARKET_CATEGORIES)[number]

export function marketCategory(entry: PluginMarketEntry): MarketCategory | null {
  // An unscanned entry names no kinds, so nothing can be said of it.
  if (!isPinnedPluginEntry(entry)) return null
  const brings = (...kinds: string[]) => kinds.some((kind) => entry.contributes.includes(kind))
  if (brings('sources')) return 'tasks'
  if (brings('memory')) return 'memory'
  if (brings('checkins', 'quotas')) return 'checkins'
  return 'tools'
}

export type MarketRow = {
  id: string
  name: string
  author: string
  description: string
  kinds: string[]
  // Only a scanned entry says whether it holds code.
  code: boolean | null
  status: MarketStatus
  category: MarketCategory | null
  // The scanned release's; an unscanned entry has none.
  version: string | null
  installed: boolean
  // The version an installed one can go to; null when there is none.
  update: string | null
  // Null when not known (an older core, or never read).
  downloads: number | null
  // When the listed version came out: its release, or the day it was scanned when that is not known.
  updatedAt: number | null
  // The manifest's own, as the index copied it; absent from entries the app's snapshot holds.
  icon: PluginDisplayIcon | null
  // The systems it is limited to, by name; null when it runs on all of them.
  platforms: string | null
  // Set when core's system is not one of those: that system's name.
  unsupportedOn: string | null
  entry: PluginMarketEntry
}

export const MARKET_SORTS = ['recommended', 'updated', 'name'] as const
export type MarketSort = (typeof MARKET_SORTS)[number]

export const updatedText = (at: number): string => t('PluginMarket.updatedOn', { date: new Date(at).toLocaleDateString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric' }) })

function updatedAt(entry: PluginMarketEntry, stats: PluginMarketStats | undefined): number | null {
  if (stats?.releasedAt) return Date.parse(stats.releasedAt)
  return isPinnedPluginEntry(entry) ? new Date(`${entry.scanned.at}T00:00:00`).getTime() : null
}

function platformLimit(entry: PluginMarketEntry, platform: PluginPlatform | undefined): Pick<MarketRow, 'platforms' | 'unsupportedOn'> {
  const limited = isPinnedPluginEntry(entry) ? entry.platforms : undefined
  if (!limited || limited.length === PLUGIN_PLATFORMS.length) return { platforms: null, unsupportedOn: null }
  return {
    platforms: limited.map((each) => PLUGIN_PLATFORM_NAMES[each]).join(t('labels.listSeparator')),
    unsupportedOn: platform && !pluginRunsOn(limited, platform) ? PLUGIN_PLATFORM_NAMES[platform] : null
  }
}

export type MarketView = { stats?: Readonly<Record<string, PluginMarketStats>> | undefined; sort?: MarketSort; platform?: PluginPlatform | undefined; category?: MarketCategory | null; updates?: ReadonlyMap<string, string> }

const place = (id: string): number => {
  const at = RECOMMENDED_PLUGINS.indexOf(id)
  return at < 0 ? RECOMMENDED_PLUGINS.length : at
}

function compareRows(sort: MarketSort, a: MarketRow, b: MarketRow): number {
  if (sort === 'updated') return (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
  // One that cannot run here is no recommendation.
  if (sort === 'recommended') return Number(a.unsupportedOn !== null) - Number(b.unsupportedOn !== null) || place(a.id) - place(b.id)
  return 0
}

// Sorted by name, by what came out last, or in Antumi's own order (plugin-market-picks.ts); never by
// downloads, which would rank the market. A query matches name, description
// (in the interface language) and author; installedOnly keeps what is installed.
export function marketRows(entries: readonly PluginMarketEntry[], installedIds: ReadonlySet<string>, query = '', installedOnly = false, { stats = {}, sort = 'name', platform, category = null, updates }: MarketView = {}): MarketRow[] {
  const needle = query.trim().toLocaleLowerCase()
  return entries
    .map((entry): MarketRow => ({
      id: entry.id, name: entry.name, author: pluginEntryAuthor(entry), description: contentText({ zh: entry.description, en: entry.descriptionEn }),
      kinds: isPinnedPluginEntry(entry) ? contributesLabels(entry.contributes) : [], code: isPinnedPluginEntry(entry) ? entry.code : null, status: marketStatus(entry),
      category: marketCategory(entry), version: isPinnedPluginEntry(entry) ? entry.version : null, installed: installedIds.has(entry.id), update: updates?.get(entry.id) ?? null,
      downloads: stats[entry.id]?.downloads ?? null, updatedAt: updatedAt(entry, stats[entry.id]), icon: isPinnedPluginEntry(entry) ? entry.icon ?? null : null, ...platformLimit(entry, platform), entry
    }))
    .filter((row) => !installedOnly || row.installed)
    .filter((row) => category === null || row.category === category)
    .filter((row) => !needle || [row.name, row.description, row.author].some((text) => text.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => compareRows(sort, a, b) || a.name.localeCompare(b.name, getLanguage()) || a.id.localeCompare(b.id))
}

// The plugin the market opens on, while the index lists it, it runs here and nothing is reported
// against it; else none, and the page starts with the list.
export function featuredRow(rows: readonly MarketRow[], flagged: readonly PluginFlag[]): MarketRow | null {
  const row = rows.find((each) => each.id === FEATURED_PLUGIN)
  if (!row || row.version === null || row.unsupportedOn !== null) return null
  return flagged.some((flag) => flag.id === row.id && row.version !== null && flag.versions.includes(row.version)) ? null : row
}

// What the user has narrowed or reordered the market to. The banner stands only over the market as it
// opens: over a search, a category or another order it would be in the way of what was asked for.
export type MarketFilters = { query: string; category: MarketCategory | null; installedOnly: boolean; sort: MarketSort }
export const MARKET_UNFILTERED: MarketFilters = { query: '', category: null, installedOnly: false, sort: 'recommended' }
export const marketFiltered = ({ query, category, installedOnly, sort }: MarketFilters): boolean =>
  query.trim() !== '' || category !== null || installedOnly || sort !== MARKET_UNFILTERED.sort

// The categories to offer: those that hold something, and the one being looked at.
export function shownCategories(rows: readonly MarketRow[], chosen: MarketCategory | null): MarketCategory[] {
  return MARKET_CATEGORIES.filter((category) => category === chosen || rows.some((row) => row.category === category))
}

// Installed plugins with a newer version, and which: what their market card then offers.
export function marketUpdates(plugins: readonly Pick<PluginInfo, 'id' | 'dev' | 'update'>[]): Map<string, string> {
  return new Map(plugins.flatMap(({ id, dev, update }) => !dev && update?.availability === 'available' ? [[id, update.latestVersion ?? '']] : []))
}

// An installed plugin's mark: scanned when it runs the market's scanned release, else unscanned,
// whatever it holds, as the install dialog said. One loaded from its author's directory is the
// author's own and is marked as in development instead.
export function installedStatus(plugin: Pick<PluginInfo, 'scanned' | 'dev'>): MarketStatus | null {
  if (plugin.scanned) return { kind: 'scanned', version: plugin.scanned.version, at: plugin.scanned.at }
  return plugin.dev ? null : { kind: 'unscanned' }
}

export function flagReason(plugin: Pick<PluginInfo, 'flagged'>): string | null {
  if (!plugin.flagged) return null
  return contentText({ zh: plugin.flagged.reason, en: plugin.flagged.reasonEn })
}
