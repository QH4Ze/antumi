import { describe, expect, it } from 'vitest'
import { CORE_FEATURES, PluginPageBadge, PluginPageBadgesChange, pluginHostSchemas, rpcNotificationSchemas, rpcSchemas } from './index'

describe('plugin page badges', () => {
  it('takes a count, an error or both, and counts at least one', () => {
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', count: 3, at: 1 }).success).toBe(true)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', count: 3, error: true, at: 1 }).success).toBe(true)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', error: true, at: 1 }).success).toBe(true)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', count: 0, at: 1 }).success).toBe(false)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', count: 10000, at: 1 }).success).toBe(false)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'todo', error: false, at: 1 }).success).toBe(false)
    expect(PluginPageBadge.safeParse({ plugin: 'acme.todo', page: 'Todo', count: 1, at: 1 }).success).toBe(false)
    expect(PluginPageBadgesChange.safeParse({
      set: [{ plugin: 'acme.todo', page: 'todo', count: 2, at: 1 }],
      cleared: [{ plugin: 'acme.todo', page: 'done' }]
    }).success).toBe(true)
  })

  it('offers the plugin host methods to set and clear only its own page badge', () => {
    expect(pluginHostSchemas['ui.setPageBadge'].scope).toBeNull()
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo', count: 0 }).success).toBe(true)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo', error: false }).success).toBe(true)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo', count: 3, error: true }).success).toBe(true)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo' }).success).toBe(false)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo', count: -1 }).success).toBe(false)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'todo', count: 10000 }).success).toBe(false)
    expect(pluginHostSchemas['ui.setPageBadge'].params.safeParse({ page: 'Todo', count: 1 }).success).toBe(false)
    expect(pluginHostSchemas['ui.clearPageBadge'].params.safeParse({ page: 'todo' }).success).toBe(true)
    expect(pluginHostSchemas['ui.clearPageBadge'].params.safeParse({}).success).toBe(false)
  })

  it('is offered as a core feature with its own listing and push', () => {
    expect(CORE_FEATURES).toContain('plugin-page-badges')
    expect(rpcSchemas['plugins.pageBadges'].params.safeParse({}).success).toBe(true)
    expect(rpcSchemas['plugins.pageBadges'].result.safeParse({ badges: [{ plugin: 'acme.todo', page: 'todo', count: 1, at: 1 }] }).success).toBe(true)
    expect(rpcNotificationSchemas['plugins.pageBadgesChanged'].safeParse({ set: [], cleared: [{ plugin: 'acme.todo', page: 'todo' }] }).success).toBe(true)
  })
})
