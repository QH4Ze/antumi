import { isPinnedPluginEntry, type PluginDisplayIcon, type PluginInfo, type PluginMarketEntry, type PluginMarketStats } from '@antumi/protocol'
import { contentText, getLanguage, t } from './i18n'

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

export type MarketRow = {
  id: string
  name: string
  author: string
  description: string
  kinds: string[]
  // Only a scanned entry says whether it holds code.
  code: boolean | null
  status: MarketStatus
  installed: boolean
  // Null when not known (an older core, or never read).
  downloads: number | null
  // When the listed version came out: its release, or the day it was scanned when that is not known.
  updatedAt: number | null
  // The manifest's own, as the index copied it; absent from entries the app's snapshot holds.
  icon: PluginDisplayIcon | null
  entry: PluginMarketEntry
}

const entryAuthor = (entry: PluginMarketEntry): string => isPinnedPluginEntry(entry) ? entry.author : entry.repository.split('/')[0] ?? entry.repository

export type MarketSort = 'name' | 'updated'

// A small number beside an established plugin's puts its author off, so a card waits for this many;
// the details always show it.
const CARD_DOWNLOADS = 100
export const cardDownloads = (row: Pick<MarketRow, 'downloads'>): number | null => row.downloads !== null && row.downloads >= CARD_DOWNLOADS ? row.downloads : null

export const updatedText = (at: number): string => t('PluginMarket.updatedOn', { date: new Date(at).toLocaleDateString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric' }) })

function updatedAt(entry: PluginMarketEntry, stats: PluginMarketStats | undefined): number | null {
  if (stats?.releasedAt) return Date.parse(stats.releasedAt)
  return isPinnedPluginEntry(entry) ? new Date(`${entry.scanned.at}T00:00:00`).getTime() : null
}

export type MarketView = { stats?: Readonly<Record<string, PluginMarketStats>> | undefined; sort?: MarketSort }

// Sorted by name, or by what came out last; never by downloads, which would rank the market. A query matches name, description
// (in the interface language) and author; installedOnly keeps what is installed.
export function marketRows(entries: readonly PluginMarketEntry[], installedIds: ReadonlySet<string>, query = '', installedOnly = false, { stats = {}, sort = 'name' }: MarketView = {}): MarketRow[] {
  const needle = query.trim().toLocaleLowerCase()
  return entries
    .map((entry): MarketRow => ({
      id: entry.id, name: entry.name, author: entryAuthor(entry), description: contentText({ zh: entry.description, en: entry.descriptionEn }),
      kinds: isPinnedPluginEntry(entry) ? contributesLabels(entry.contributes) : [], code: isPinnedPluginEntry(entry) ? entry.code : null, status: marketStatus(entry), installed: installedIds.has(entry.id),
      downloads: stats[entry.id]?.downloads ?? null, updatedAt: updatedAt(entry, stats[entry.id]), icon: isPinnedPluginEntry(entry) ? entry.icon ?? null : null, entry
    }))
    .filter((row) => !installedOnly || row.installed)
    .filter((row) => !needle || [row.name, row.description, row.author].some((text) => text.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => (sort === 'updated' ? (b.updatedAt ?? 0) - (a.updatedAt ?? 0) : 0) || a.name.localeCompare(b.name, getLanguage()) || a.id.localeCompare(b.id))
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
