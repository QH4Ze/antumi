import { z } from 'zod'

// A plugin page's id. Pages, frame views and file viewers share one namespace of ids.
export const PluginPageId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/)

export const MAX_PLUGIN_PAGE_BADGE_COUNT = 9999

// What a plugin puts on its own sidebar page's entry: how many things wait there, that reading or
// refreshing it failed, or both. Pushed by the plugin, never fetched by drawing the entry. Counts
// start at one: zero hides the count, and a badge with neither a count nor an error is removed.
export const PluginPageBadge = z.object({
  plugin: z.string().max(120),
  page: PluginPageId,
  count: z.number().int().min(1).max(MAX_PLUGIN_PAGE_BADGE_COUNT).optional(),
  error: z.boolean().optional(),
  at: z.number()
}).refine((badge) => badge.count !== undefined || badge.error === true, { message: 'A page badge has a count or an error' })
export type PluginPageBadge = z.infer<typeof PluginPageBadge>

// plugins.pageBadgesChanged: what was set or replaced, and what went, never the whole set.
export const PluginPageBadgesChange = z.object({
  set: z.array(PluginPageBadge),
  cleared: z.array(z.object({ plugin: z.string().max(120), page: PluginPageId }))
})
export type PluginPageBadgesChange = z.infer<typeof PluginPageBadgesChange>

// The host methods pages' badges bring (docs/PLUGINS.md, 侧栏页面徽标): a plugin updates only the
// sidebar pages its own manifest declares, with no extra access scope.
export const pluginPageBadgeHostMethods = {
  'ui.setPageBadge': {
    params: z.object({
      page: PluginPageId,
      count: z.number().int().min(0).max(MAX_PLUGIN_PAGE_BADGE_COUNT).optional(),
      error: z.boolean().optional()
    }).refine((params) => params.count !== undefined || params.error !== undefined, { message: 'count or error' }),
    result: z.object({}),
    scope: null
  },
  'ui.clearPageBadge': { params: z.object({ page: PluginPageId }), result: z.object({ cleared: z.boolean() }), scope: null }
} as const
