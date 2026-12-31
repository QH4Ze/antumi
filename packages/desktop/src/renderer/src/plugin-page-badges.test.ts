import { describe, expect, it } from 'vitest'
import type { PluginPageBadge } from '@antumi/protocol'
import { registerHost } from './hosts'
import { applyPageBadgesChange, forgetPageBadges, indexPageBadges, pageBadgeKey, pageBadgeOf, receivePageBadges, receivePageBadgesChange, usePluginPageBadges } from './plugin-page-badges'

registerHost('local')
registerHost('ssh:box')

const badge = (plugin: string, page: string, count: number, at = 1): PluginPageBadge => ({ plugin, page, count, at })

describe('plugin page badges', () => {
  it('keeps one badge per plugin and page, replacing and clearing changes', () => {
    let index = indexPageBadges([badge('acme.todo', 'todo', 2), badge('acme.other', 'todo', 5)])
    expect(pageBadgeOf(index, 'acme.todo', 'todo')).toMatchObject({ count: 2 })
    expect(pageBadgeOf(index, 'acme.other', 'todo')).toMatchObject({ count: 5 })
    index = applyPageBadgesChange(index, { set: [badge('acme.todo', 'todo', 4, 2)], cleared: [] })
    expect(pageBadgeOf(index, 'acme.todo', 'todo')).toMatchObject({ count: 4 })
    index = applyPageBadgesChange(index, { set: [], cleared: [{ plugin: 'acme.todo', page: 'todo' }] })
    expect(pageBadgeOf(index, 'acme.todo', 'todo')).toBeNull()
    expect(pageBadgeOf(index, 'acme.other', 'todo')).toMatchObject({ count: 5 })
  })

  it('returns the same index when nothing changes, and does not mutate the old one', () => {
    const index = indexPageBadges([badge('acme.todo', 'todo', 1)])
    expect(applyPageBadgesChange(index, { set: [], cleared: [] })).toBe(index)
    const next = applyPageBadgesChange(index, { set: [], cleared: [{ plugin: 'acme.todo', page: 'missing' }] })
    expect(next).toEqual(index)
    expect(next).not.toBe(index)
    const replaced = applyPageBadgesChange(index, { set: [badge('acme.todo', 'todo', 1, 2)], cleared: [] })
    expect(replaced).toEqual({ [pageBadgeKey('acme.todo', 'todo')]: badge('acme.todo', 'todo', 1, 2) })
    expect(index).toEqual({ [pageBadgeKey('acme.todo', 'todo')]: badge('acme.todo', 'todo', 1) })
  })

  it('keeps each host\'s badges apart, so a switch never mixes or adds them', () => {
    receivePageBadges('local', [badge('acme.todo', 'todo', 2)])
    receivePageBadges('ssh:box', [badge('acme.todo', 'todo', 9)])
    expect(usePluginPageBadges.of('local').getState().index[pageBadgeKey('acme.todo', 'todo')]?.count).toBe(2)
    expect(usePluginPageBadges.of('ssh:box').getState().index[pageBadgeKey('acme.todo', 'todo')]?.count).toBe(9)
    receivePageBadgesChange('ssh:box', { set: [badge('acme.todo', 'todo', 3, 2)], cleared: [] })
    expect(usePluginPageBadges.of('local').getState().index[pageBadgeKey('acme.todo', 'todo')]?.count).toBe(2)
    expect(usePluginPageBadges.of('ssh:box').getState().index[pageBadgeKey('acme.todo', 'todo')]?.count).toBe(3)
    forgetPageBadges('ssh:box')
    expect(usePluginPageBadges.of('ssh:box').getState().index).toEqual({})
    expect(usePluginPageBadges.of('local').getState().index[pageBadgeKey('acme.todo', 'todo')]?.count).toBe(2)
  })
})
