import { describe, expect, it } from 'vitest'
import { accessCovered, pluginAccessAdded } from './plugin-access'
import { PluginManifest } from './plugin'

const manifest = { id: 'demo.stays', version: '1.0.0', engines: { antumi: '>=0.27.0 <1.0.0' }, entry: { runtime: 'node', main: 'main.js' }, contributes: { background: { label: 'Inbox' } } }

describe('contributes.background', () => {
  it('is a contribution of its own, which needs an entry and an Antumi that has it', () => {
    expect(PluginManifest.safeParse(manifest).success).toBe(true)
    expect(PluginManifest.safeParse({ ...manifest, entry: undefined }).success).toBe(false)
    expect(PluginManifest.safeParse({ ...manifest, engines: { antumi: '>=0.26.0 <1.0.0' } }).success).toBe(false)
  })

  it('counts as more access when a version starts to have it', () => {
    const before = { id: 'demo.stays', entry: {}, contributes: {} }
    const after = { ...before, contributes: { background: { label: 'Inbox' } } }
    const added = pluginAccessAdded(before, after)
    expect(added).toMatchObject({ background: true })
    expect(pluginAccessAdded(after, after)).toBeNull()
    expect(added && accessCovered(added, { antumi: [], network: [], files: [], processes: [] })).toBe(false)
    expect(added && accessCovered(added, added)).toBe(true)
  })
})
