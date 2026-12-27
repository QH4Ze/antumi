import { isPinnedPluginEntry, pluginRunsOn, type PluginInfo, type PluginMarketEntry, type PluginPlatform } from '@antumi/protocol'
import type { FileViewerRef } from './file-tabs'
import { pluginName } from './plugin-name'
import { fileViewerTitle } from './plugin-pages'

// A viewer that can open a file, by the name to offer it under where several can.
export type FileViewerOption = FileViewerRef & { label: string }

export const fileName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

// Lowercase and without the dot, as manifests write them; empty for a name without one.
export function fileExtension(path: string): string {
  return /\.([^.]+)$/.exec(fileName(path))?.[1]?.toLowerCase() ?? ''
}

// The enabled plugins' viewers that claim the file's extension, in the order core lists plugins.
export function fileViewersFor(plugins: readonly PluginInfo[] | null, path: string, language: string): FileViewerOption[] {
  const extension = fileExtension(path)
  return (plugins ?? []).filter((plugin) => plugin.enabled).flatMap((plugin) => (plugin.fileViewers ?? [])
    .filter((viewer) => viewer.extensions.includes(extension))
    .map((viewer) => ({ plugin: plugin.id, viewer: viewer.id, label: `${fileViewerTitle(viewer, language)} · ${pluginName(plugin)}` })))
}

// The one the user switched this tab to, while it is there, else the first.
export function chosenFileViewer(viewers: readonly FileViewerOption[], picked: FileViewerRef | undefined): FileViewerOption | null {
  return viewers.find((each) => each.plugin === picked?.plugin && each.viewer === picked.viewer) ?? viewers[0] ?? null
}

// The market's plugin to offer for a file nothing installed opens.
export function marketFileViewer(entries: readonly PluginMarketEntry[], installed: readonly PluginInfo[], path: string, platform?: PluginPlatform): PluginMarketEntry | null {
  const extension = fileExtension(path)
  return entries.find((entry) => isPinnedPluginEntry(entry) && entry.fileExtensions?.includes(extension) && pluginRunsOn(entry.platforms, platform) && !installed.some((plugin) => plugin.id === entry.id)) ?? null
}
