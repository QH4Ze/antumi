import { z } from 'zod'
import { InterfaceLanguage, PluginBrowserSite, PluginInfo, PluginManifest, PluginMarketScan, PluginVersion, UiLocale, pluginAccessAdded, pluginContributions, pluginHasCode, type PluginDisplayIcon, type PluginIconImage, type PluginInspection } from '@antumi/protocol'
import type { PluginProcess } from './plugin-process'
import type { SourceProvider } from './source-provider'

// handshakeVersion: the version whose handshake last passed, so core need not start it again at
// startup to know it speaks the protocol. Absent in records from before it, which start once to set it.
// verified: the kept versions installed from the market's index, with the hash their ZIP matched.
const Verified = z.object({ version: PluginVersion, sha256: z.string().regex(/^[0-9a-f]{64}$/), scanned: PluginMarketScan })
export const Installed = z.object({ manifest: PluginManifest, enabled: z.boolean(), versions: z.array(PluginVersion), origin: PluginInfo.shape.origin, update: PluginInfo.shape.update, handshakeVersion: PluginVersion.optional(), verified: z.array(Verified).optional() })
// dev: loaded in place from origin's directory (plugins.installDev), nothing copied.
export type Installed = z.infer<typeof Installed> & { dev?: true }
// A dev record is saved without versions, which an older core requires: it cannot read the record,
// keeps it as it was and never touches the directory it names.
export const DevStored = z.object({ dev: z.literal(true), manifest: PluginManifest, enabled: z.boolean(), origin: z.object({ kind: z.literal('local'), path: z.string().min(1).max(4096) }) })
  .transform((record): Installed => ({ ...record, versions: [], update: undefined }))
// allOff: the switch over every plugin (PluginRegistry.setAllOff), which a core before it drops.
// language: the interface language a client last used (see PluginRegistry.rememberLocale); locale:
// its Chinese or English, all a core before language reads. Either being one this version does not
// know costs only that, not the whole file.
export const Registry = z.object({ version: z.literal(1), plugins: z.array(Installed), owners: z.record(z.string(), z.string()),
  // Where an uninstalled plugin whose sources keep their sign-in came from, by its id: only a package
  // from there is given it again (PluginRegistry.partFromLast).
  departed: z.record(z.string(), Installed.shape.origin).optional(),
  // The sites an uninstalled plugin could be signed in to in the built-in browser, by its id.
  departedSites: z.record(z.string(), z.array(PluginBrowserSite)).optional(),
  // By plugin id, once one from elsewhere took the id: what sets its browser sessions apart from
  // those of the plugins before it (PluginRegistry.browserNamespace).
  browserSessions: z.record(z.string(), z.string()).optional(),
  allOff: z.boolean().optional(), locale: UiLocale.optional().catch(undefined), language: InterfaceLanguage.optional().catch(undefined) })
export type Registry = Omit<z.infer<typeof Registry>, 'plugins'> & { plugins: Installed[] }
// process is absent for a package of data alone; handshaken, when preparing it called the plugin.
// icon: the logo the manifest's icon file names, read with it.
export type Loaded = { manifest: PluginManifest; process?: PluginProcess; providers: SourceProvider[]; handshaken: boolean; icon?: PluginIconImage }

// image: the checked logo, for a manifest naming an icon file; clients never see the file form.
function displayIcon(manifest: PluginManifest, image: PluginIconImage | undefined): PluginDisplayIcon | undefined {
  const icon = manifest.icon
  if (!icon) return undefined
  return icon.file === undefined ? { path: icon.path, ...(icon.fill !== undefined ? { fill: icon.fill } : {}) } : image
}

export function described(manifest: PluginManifest, image?: PluginIconImage) {
  const icon = displayIcon(manifest, image)
  return {
    ...(manifest.name !== undefined ? { name: manifest.name } : {}),
    ...(manifest.description !== undefined ? { description: manifest.description } : {}),
    ...(manifest.translations ? { translations: manifest.translations } : {}),
    ...(icon ? { icon } : {}),
    ...(manifest.access ? { access: manifest.access } : {}),
    code: pluginHasCode(manifest)
  }
}

// added: over the version of it installed now (current), which installing or switching would replace.
export function inspection({ manifest, icon }: { manifest: PluginManifest; icon?: PluginIconImage }, current: Installed | undefined): PluginInspection {
  const installed = current && !current.dev ? current.manifest : null
  const added = pluginAccessAdded(installed ?? { id: manifest.id, contributes: {} }, manifest)
  return { id: manifest.id, version: manifest.version, ...described(manifest, icon), sources: manifest.contributes.sources, pages: manifest.contributes.pages, contributions: pluginContributions(manifest), ...(manifest.contributes.fileViewers?.length ? { fileViewers: manifest.contributes.fileViewers } : {}), ...(added && installed ? { added } : {}), ...(added?.mcpServers && !installed ? { mcpServers: added.mcpServers } : {}), ...(manifest.contributes.background ? { background: manifest.contributes.background } : {}), env: manifest.env }
}
