import { describe, expect, it } from 'vitest'
import { PluginManifest } from './plugin'
import { PluginIndexEntry } from './plugin-market'
import { pluginPlatform, pluginRunsOn } from './plugin-platforms'

const manifest = (platforms?: unknown) => PluginManifest.safeParse({ id: 'demo.plugin', version: '1.0.0', engines: { antumi: '*' }, contributes: { chatCommands: [{ name: 'hi', description: 'Hi', prompt: 'Hi' }] }, ...(platforms === undefined ? {} : { platforms }) })
const entry = (platforms: unknown) => PluginIndexEntry.parse({
  id: 'demo.plugin', name: 'Demo', description: 'd', descriptionEn: 'd', author: 'demo', repository: 'demo/plugins', tag: 'v1.0.0', version: '1.0.0', asset: 'a-1.0.0.zip',
  sha256: '0'.repeat(64), code: false, contributes: ['chatCommands'], access: {}, scanned: { at: '2026-12-25', rules: 19 }, platforms
})

describe('the systems a plugin runs on', () => {
  it('are a list of distinct known names, needing no particular Antumi', () => {
    expect(manifest(['windows']).data?.platforms).toEqual(['windows'])
    expect(manifest(['linux', 'macos', 'windows']).success).toBe(true)
    for (const bad of [[], ['windows', 'windows'], ['win32'], 'windows', null]) expect([bad, manifest(bad).success]).toEqual([bad, false])
  })

  it('leave a manifest without them as it was', () => {
    const { data } = manifest()
    expect(data && 'platforms' in data).toBe(false)
  })

  it('never cost the market an entry when this version cannot read them', () => {
    expect(entry(['windows'])).toMatchObject({ platforms: ['windows'] })
    expect(entry(['freebsd'])).toMatchObject({ id: 'demo.plugin', platforms: undefined })
  })

  it('rule a system out only when both are known', () => {
    expect(['win32', 'darwin', 'linux', 'freebsd'].map(pluginPlatform)).toEqual(['windows', 'macos', 'linux', undefined])
    expect(pluginRunsOn(['windows'], 'windows')).toBe(true)
    expect(pluginRunsOn(['windows'], 'macos')).toBe(false)
    expect(pluginRunsOn(undefined, 'macos')).toBe(true)
    expect(pluginRunsOn(['windows'], undefined)).toBe(true)
  })
})
