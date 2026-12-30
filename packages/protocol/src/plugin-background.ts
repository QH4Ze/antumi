import { z } from 'zod'
import { translationsOf } from './localization'

// A process of the plugin's that core keeps running while the plugin is on, for what no event or
// schedule can bring it: a port to listen on, a folder to watch (docs/PLUGINS.md, 一直运行的后台).
// What it listens to is the plugin's own business; core only starts, bounds and stops it.
export const PluginBackgroundDeclaration = z.object({
  // What it is for, as the user reads it before installing and in the plugin's settings.
  label: z.string().min(1).max(64),
  translations: translationsOf(z.object({ label: z.string().min(1).max(64).optional() })).optional()
})
export type PluginBackgroundDeclaration = z.infer<typeof PluginBackgroundDeclaration>

// Across all plugins; each is a Node process of 50 MB or more that never goes away by itself.
export const MAX_PLUGIN_BACKGROUNDS = 3
// Its JavaScript heap, past which Node ends it.
export const PLUGIN_BACKGROUND_HEAP_MB = 256
// In place of a call's own total (MAX_PLUGIN_HOST_PER_CALL), which a process that never ends would run out of.
export const MAX_PLUGIN_BACKGROUND_HOST_PER_MINUTE = 120
// How long it may tidy up once told to stop, by its SDK's clock; core allows a little more before killing it.
export const PLUGIN_BACKGROUND_STOP_MS = 2000

// waiting: MAX_PLUGIN_BACKGROUNDS others run already. restarting: it ended by itself and is started
// again shortly. paused: that happened too many times in a row, until plugins.resumeBackground.
export const PluginBackgroundState = z.object({
  state: z.enum(['running', 'restarting', 'paused', 'waiting']),
  // How it last ended, for restarting and paused.
  error: z.string().max(500).optional(),
  // When it came to this state.
  at: z.number()
})
export type PluginBackgroundState = z.infer<typeof PluginBackgroundState>
