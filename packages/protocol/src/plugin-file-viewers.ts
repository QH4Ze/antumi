import { z } from 'zod'
import { translationsOf } from './localization'
import { PluginViewId } from './plugin-views'

// contributes.fileViewers: a frame of the plugin's own HTML showing files Antumi cannot show itself
// (docs/PLUGINS.md, 文件查看器). It has no backend and no network: it is handed the file's bytes and
// can only draw them. Its files go through plugins.pageFiles with its id where a page's goes, so
// viewers, pages and views share one namespace of ids.
export const MAX_PLUGIN_FILE_VIEWERS = 8
const MAX_VIEWER_EXTENSIONS = 32
const DeclaredTitle = z.string().min(1).max(64)
// Lowercase and without the dot, as a file's own is compared.
export const PluginFileExtension = z.string().regex(/^[a-z0-9][a-z0-9_+-]{0,15}$/)
export const PluginFileViewer = z.object({
  id: PluginViewId,
  title: DeclaredTitle,
  translations: translationsOf(z.object({ title: DeclaredTitle.optional() })).optional(),
  extensions: z.array(PluginFileExtension).min(1).max(MAX_VIEWER_EXTENSIONS).refine((extensions) => new Set(extensions).size === extensions.length, { message: 'A viewer names each extension once' }),
  // Its HTML, in a directory of its own inside the package (as a page's entry).
  entry: z.string().min(1).max(240)
})
export type PluginFileViewer = z.infer<typeof PluginFileViewer>
// As a listing carries them: one a newer core allows and this version cannot read is left out.
export const readableFileViewers = z.array(z.unknown()).transform((viewers) => viewers.flatMap((viewer) => {
  const parsed = PluginFileViewer.safeParse(viewer)
  return parsed.success ? [parsed.data] : []
}))
// Every extension a plugin's viewers claim, as the market's index lists them.
export const PluginFileExtensions = z.array(PluginFileExtension).max(MAX_PLUGIN_FILE_VIEWERS * MAX_VIEWER_EXTENSIONS)
