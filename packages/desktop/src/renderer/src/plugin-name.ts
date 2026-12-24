import type { PluginInfo, PluginInspection } from '@antumi/protocol'
import { getLanguage, t, translation } from './i18n'
import { fileViewerTitle, isSettingsPage, pluginPageLabel } from './plugin-pages'

type Named = Pick<PluginInfo | PluginInspection, 'id' | 'name' | 'translations' | 'sources' | 'pages' | 'fileViewers'>

// The name the plugin gives itself, in the interface language; older plugins have none and are
// called by what they provide; a settings page is typically labelled just "Settings", so not by it.
export function pluginName(plugin: Named): string {
  const own = translation(plugin.translations)?.name ?? plugin.name
  if (own) return own
  const pages = plugin.pages.filter((page) => !isSettingsPage(page))
  const names = plugin.sources.length > 0 ? plugin.sources.map((source) => source.name)
    : pages.length > 0 ? pages.map((page) => pluginPageLabel(page, getLanguage()))
    : (plugin.fileViewers ?? []).map((viewer) => fileViewerTitle(viewer, getLanguage()))
  return names.join(t('labels.listSeparator')) || plugin.id
}

export function pluginDescription(plugin: Pick<PluginInfo, 'description' | 'translations'>): string | undefined {
  return (translation(plugin.translations)?.description ?? plugin.description) || undefined
}
