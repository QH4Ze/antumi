import { z } from 'zod'

// The systems a plugin can be limited to, as manifests and the market's index write them. What counts
// is where core runs, since plugins run there, not the computer the client is on.
export const PLUGIN_PLATFORMS = ['windows', 'macos', 'linux'] as const
export const PluginPlatform = z.enum(PLUGIN_PLATFORMS)
export type PluginPlatform = z.infer<typeof PluginPlatform>
export const PluginPlatforms = z.array(PluginPlatform).min(1).max(PLUGIN_PLATFORMS.length).refine((platforms) => new Set(platforms).size === platforms.length, { message: 'platforms repeats a system' })
export const PLUGIN_PLATFORM_NAMES: Record<PluginPlatform, string> = { windows: 'Windows', macos: 'macOS', linux: 'Linux' }

// Node's name for a system (process.platform); undefined for one plugins cannot name.
export function pluginPlatform(node: string): PluginPlatform | undefined {
  return node === 'win32' ? 'windows' : node === 'darwin' ? 'macos' : node === 'linux' ? 'linux' : undefined
}

// Without a list a plugin runs anywhere; without a known system (an older core does not say) nothing is ruled out.
export function pluginRunsOn(platforms: readonly PluginPlatform[] | undefined, platform: PluginPlatform | undefined): boolean {
  return !platforms || !platform || platforms.includes(platform)
}
