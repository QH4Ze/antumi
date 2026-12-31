import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PLUGIN_PAGE_BADGES_READ, PluginManifest, type PluginPageBadgesChange } from '@antumi/protocol'
import { PluginPageBadges, pluginPageBadgeMethods } from './plugin-badges'
import { pluginFixture, systemFixture } from './plugin-fixtures'
import { PluginHost } from './plugin-host'
import { PLUGIN_RATE_LIMITS, PluginRateLimits } from './plugin-rate-limits'
import { pluginFeatureReady } from './plugin-rpc-handlers'

const manifest = (id = 'acme.todo') => PluginManifest.parse({
  id, version: '1.0.0', engines: { antumi: '>=0.27.0 <1.0.0' }, entry: { runtime: 'node', main: 'main.mjs' },
  contributes: {
    sources: [],
    pages: [
      { id: 'todo', label: '待办', entry: 'todo/index.html', afterInbox: true },
      { id: 'setup', label: '设置', entry: 'setup/index.html', placement: 'settings' }
    ]
  },
  access: { antumi: [] }
})
const call = (id?: string) => ({ manifest: manifest(id), signal: new AbortController().signal })

describe('page badges', () => {
  let root: string
  let changes: PluginPageBadgesChange[]
  let now: number
  let opened: PluginPageBadges[]
  const open = async () => {
    const badges = new PluginPageBadges(path.join(root, 'plugin-page-badges.json'), (change) => changes.push(change), () => ++now)
    opened.push(badges)
    await badges.load()
    return badges
  }
  beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), 'antumi-plugin-page-badges-')); changes = []; now = 0; opened = [] })
  afterEach(async () => {
    await Promise.all(opened.map((badges) => badges.close()))
    await rm(root, { recursive: true, force: true })
  })

  it('keeps a count, an error or both on the plugin\'s own sidebar pages, and only says what changed', async () => {
    const badges = await open()
    const host = new PluginHost()
    host.register(pluginPageBadgeMethods({ badges, limits: new PluginRateLimits() }))
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'todo', count: 3 })).toEqual({ result: {} })
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'todo', count: 3, error: true })).toEqual({ result: {} })
    expect(await host.call(call('acme.other'), 'ui.setPageBadge', { page: 'todo', count: 7 })).toEqual({ result: {} })
    expect(badges.list().map((badge) => [badge.plugin, badge.page, badge.count, badge.error])).toEqual([
      ['acme.todo', 'todo', 3, true],
      ['acme.other', 'todo', 7, undefined]
    ])
    expect(changes[1]).toEqual({ set: [{ plugin: 'acme.todo', page: 'todo', count: 3, error: true, at: 2 }], cleared: [] })

    // A count of zero hides the count; with no error left the badge is gone.
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'todo', count: 3, error: false })).toEqual({ result: {} })
    expect(badges.list().find((badge) => badge.plugin === 'acme.todo')).toMatchObject({ count: 3 })
    expect(badges.list().find((badge) => badge.plugin === 'acme.todo')?.error).toBeUndefined()
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'todo', count: 0 })).toEqual({ result: {} })
    expect(badges.list().map((badge) => badge.plugin)).toEqual(['acme.other'])
    expect(changes.at(-1)).toEqual({ set: [], cleared: [{ plugin: 'acme.todo', page: 'todo' }] })

    // Only its own sidebar pages; settings pages have no sidebar entry, and one plugin's badge is its own.
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'setup', count: 1 })).toMatchObject({ error: { code: 'not-found' } })
    expect(await host.call(call(), 'ui.setPageBadge', { page: 'unknown', count: 1 })).toMatchObject({ error: { code: 'not-found' } })
    expect(await host.call(call(), 'ui.clearPageBadge', { page: 'todo' })).toEqual({ result: { cleared: false } })
    expect(badges.list().map((badge) => badge.plugin)).toEqual(['acme.other'])

    // Clearing is free; each set counts against the shared badge hourly limit.
    const limited = new PluginHost()
    limited.register(pluginPageBadgeMethods({ badges, limits: new PluginRateLimits(Date.now, { ...PLUGIN_RATE_LIMITS, badge: 1 }) }))
    expect(await limited.call(call(), 'ui.setPageBadge', { page: 'todo', error: true })).toEqual({ result: {} })
    expect(await limited.call(call(), 'ui.setPageBadge', { page: 'todo', count: 2 })).toMatchObject({ error: { code: 'rate-limited' } })
    expect(await limited.call(call(), 'ui.clearPageBadge', { page: 'todo' })).toEqual({ result: { cleared: true } })
  })

  it('keeps them across a restart and drops unreadable entries', async () => {
    const badges = await open()
    badges.set('acme.todo', 'todo', 2, false)
    badges.set('acme.todo', 'other', undefined, true)
    await badges.close()
    expect(JSON.parse(await readFile(path.join(root, 'plugin-page-badges.json'), 'utf8'))).toMatchObject({ version: 1 })
    const again = await open()
    expect(again.list()).toEqual(badges.list())
    expect(changes).toHaveLength(2)

    await writeFile(path.join(root, 'plugin-page-badges.json'), JSON.stringify({
      version: 1,
      badges: [
        { plugin: 'acme.todo', page: 'todo', count: 0, at: 1 },
        { plugin: 'acme.todo', page: 'todo', count: 4, at: 2 },
        { plugin: 'acme.todo', page: 'Bad', count: 1, at: 3 }
      ]
    }))
    const filtered = await open()
    expect(filtered.list()).toEqual([{ plugin: 'acme.todo', page: 'todo', count: 4, at: 2 }])
  })

  it('drops a page\'s badge when its plugin or page is turned off, removed or moved to settings', async () => {
    const badges = await open()
    badges.set('acme.todo', 'todo', 3, false)
    badges.set('acme.todo', 'done', undefined, true)
    badges.set('acme.other', 'todo', 1, false)
    changes = []
    badges.retain(new Map([['acme.todo', new Set(['todo'])]]))
    expect(changes).toEqual([{ set: [], cleared: [{ plugin: 'acme.todo', page: 'done' }, { plugin: 'acme.other', page: 'todo' }] }])
    expect(badges.list().map((badge) => [badge.plugin, badge.page])).toEqual([['acme.todo', 'todo']])
    badges.retain(new Map([['acme.todo', new Set()]]))
    expect(changes.at(-1)).toEqual({ set: [], cleared: [{ plugin: 'acme.todo', page: 'todo' }] })
    expect(badges.list()).toEqual([])
  })

  it('keeps them while every plugin is off, and drops them with the page or the plugin\'s own switch', async () => {
    const file = path.join(root, 'plugin-page-badges.json')
    const saved = async () => JSON.parse(await readFile(file, 'utf8')).badges.map((badge: { page: string }) => badge.page)
    const input = path.join(root, 'input')
    await pluginFixture(input, { id: 'acme.todo', source: null, pages: [{ id: 'todo', label: 'Todo', entry: 'todo/index.html' }] })
    const first = await systemFixture(root)
    await first.plugins.install({ kind: 'local', path: input })
    await first.close()

    await writeFile(file, JSON.stringify({ version: 1, badges: [{ plugin: 'acme.todo', page: 'todo', count: 2, at: 1 }, { plugin: 'acme.todo', page: 'gone', count: 1, at: 2 }] }))
    const second = await systemFixture(root)
    await second.plugins.setAllOff(true)
    await second.close()
    expect(await saved()).toEqual(['todo'])

    const third = await systemFixture(root)
    await third.plugins.setAllOff(false)
    await third.plugins.setEnabled('acme.todo', false)
    await third.close()
    expect(await saved()).toEqual([])
  })

  it('advertises the feature only while the page badge store exists', () => {
    expect(PLUGIN_PAGE_BADGES_READ).toBe('plugin-page-badges')
    const plugins = { hostReady: () => true, enabledManifest: () => null } as never
    expect(pluginFeatureReady('plugin-page-badges', plugins, { pageBadges: { list: () => [] } })).toBe(true)
    expect(pluginFeatureReady('plugin-page-badges', plugins, {})).toBe(false)
  })
})
