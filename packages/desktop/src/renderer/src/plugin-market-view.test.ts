import { afterEach, describe, expect, it } from 'vitest'
import type { PluginMarketEntry } from '@antumi/protocol'
import { setLocale } from './i18n'
import { contributesLabels, featuredRow, flagReason, installedStatus, MARKET_UNFILTERED, marketCategory, marketFiltered, marketRows, marketStatus, marketUpdates, shownCategories, statusText } from './plugin-market-view'

afterEach(() => setLocale('zh-CN'))

const unpinned = (id: string, name: string, patch: Partial<PluginMarketEntry> = {}): PluginMarketEntry => ({ id, name, description: `${name}的说明`, descriptionEn: `About ${name}`, repository: `acme/${id}`, ...patch })
const pinned = (id: string, name: string): PluginMarketEntry => ({
  ...unpinned(id, name), author: 'acme', tag: 'v1.4.0', version: '1.4.0', asset: `${id}-1.4.0.zip`, sha256: 'a'.repeat(64), code: true,
  contributes: ['sources', 'skills', 'future-kind'], access: { antumi: [], network: [], files: [], processes: [] }, scanned: { at: '2026-12-12', rules: 3 }
} as PluginMarketEntry)

describe('market status', () => {
  it('marks a pinned entry scanned with its version and an unpinned one not scanned', () => {
    expect(marketStatus(pinned('a', 'A'))).toEqual({ kind: 'scanned', version: '1.4.0', at: '2026-12-12' })
    expect(marketStatus(unpinned('b', 'B'))).toEqual({ kind: 'unscanned' })
    expect(statusText(marketStatus(pinned('a', 'A')))).toBe('已扫描 v1.4.0')
    expect(statusText({ kind: 'unscanned' })).toBe('未经扫描')
    setLocale('en')
    expect(statusText({ kind: 'unscanned' })).toBe('Not scanned')
  })
})

describe('market rows', () => {
  const entries = [unpinned('zed', 'Zed'), pinned('alpha', 'Alpha'), unpinned('mid', 'Mid')]

  it('takes a pinned entry\'s icon and leaves the rest to the generic one', () => {
    const icon = { path: 'M4 10h12' }
    const rows = marketRows([{ ...pinned('alpha', 'Alpha'), icon }, pinned('beta', 'Beta'), unpinned('zed', 'Zed')], new Set())
    expect(rows.map((row) => row.icon)).toEqual([icon, null, null])
  })

  it('passes a shipped logo on as the index gives it', () => {
    const logo = { data: 'data:image/svg+xml;base64,PHN2Zy8+' }
    expect(marketRows([{ ...pinned('alpha', 'Alpha'), icon: logo }], new Set())[0]?.icon).toEqual(logo)
  })

  it('names the systems a plugin is limited to, and core\'s when it is not one of them', () => {
    const limited = (platforms?: string[], platform?: 'windows' | 'macos') => {
      const row = marketRows([{ ...pinned('alpha', 'Alpha'), ...(platforms ? { platforms } : {}) } as PluginMarketEntry], new Set(), '', false, { platform })[0]
      return [row?.platforms, row?.unsupportedOn]
    }
    expect(limited(['windows'], 'macos')).toEqual(['Windows', 'macOS'])
    expect(limited(['windows', 'macos'], 'macos')).toEqual(['Windows、macOS', null])
    // An older core does not say where it runs.
    expect(limited(['windows'])).toEqual(['Windows', null])
    expect(limited(undefined, 'macos')).toEqual([null, null])
    expect(limited(['windows', 'macos', 'linux'], 'macos')).toEqual([null, null])
  })

  it('sorts by name only and tells installed ones', () => {
    const rows = marketRows(entries, new Set(['mid']))
    expect(rows.map((row) => row.name)).toEqual(['Alpha', 'Mid', 'Zed'])
    expect(rows.map((row) => row.installed)).toEqual([false, true, false])
  })

  it('puts the latest release first on request, by name where dates agree, and never by downloads', () => {
    const stats = { zed: { downloads: 5, releasedAt: '2026-12-22T10:00:00Z' }, alpha: { downloads: 9000 } }
    const rows = marketRows([...entries, pinned('beta', 'Beta')], new Set(), '', false, { stats, sort: 'updated' })
    // Alpha and Beta fall back to the day they were scanned; Mid has no date at all.
    expect(rows.map((row) => row.name)).toEqual(['Zed', 'Alpha', 'Beta', 'Mid'])
    expect(rows.map((row) => row.downloads)).toEqual([5, 9000, null, null])
    expect(rows[3]?.updatedAt).toBeNull()
  })

  it('shows the repository owner for an unpinned entry and the author for a pinned one', () => {
    const rows = marketRows(entries, new Set())
    expect(rows.find((row) => row.id === 'zed')?.author).toBe('acme')
    expect(rows.find((row) => row.id === 'alpha')?.author).toBe('acme')
  })

  it('filters by name, description in the interface language, and author', () => {
    expect(marketRows(entries, new Set(), 'mid').map((row) => row.id)).toEqual(['mid'])
    expect(marketRows(entries, new Set(), '的说明').length).toBe(3)
    expect(marketRows(entries, new Set(), 'About zed').length).toBe(0)
    setLocale('en')
    expect(marketRows(entries, new Set(), 'about zed').map((row) => row.id)).toEqual(['zed'])
    expect(marketRows([pinned('p', 'P'), { ...unpinned('q', 'Q'), repository: 'other/q' }], new Set(), 'OTHER').map((row) => row.id)).toEqual(['q'])
  })

  it('gives the description in the interface language', () => {
    expect(marketRows(entries, new Set())[0]?.description).toBe('Alpha的说明')
    setLocale('en')
    expect(marketRows(entries, new Set())[0]?.description).toBe('About Alpha')
  })

  it('lists contributed kinds for pinned entries only, skipping kinds it does not know', () => {
    const rows = marketRows(entries, new Set())
    expect(rows.find((row) => row.id === 'alpha')?.kinds).toEqual(['来源', '技能'])
    expect(rows.find((row) => row.id === 'zed')?.kinds).toEqual([])
  })

  it('keeps only installed entries on request, and says whether a scanned one holds code', () => {
    expect(marketRows(entries, new Set(['mid', 'alpha']), '', true).map((row) => row.id)).toEqual(['alpha', 'mid'])
    expect(marketRows(entries, new Set(['mid']), 'zed', true)).toEqual([])
    const rows = marketRows(entries, new Set())
    expect(rows.find((row) => row.id === 'alpha')?.code).toBe(true)
    expect(rows.find((row) => row.id === 'zed')?.code).toBeNull()
  })
})

describe('the market page', () => {
  const kinds = (id: string, contributes: string[], patch: object = {}) => ({ ...pinned(id, id), contributes, ...patch }) as PluginMarketEntry
  const office = kinds('pixel-office.ai', ['events', 'pages'])
  const entries = [kinds('antumi.gitlab', ['sources']), kinds('aaa.unpicked', ['views']), kinds('antumi.mem0', ['memory', 'settings', 'tools']), kinds('antumi.github', ['sources']), office]

  it('tells what a plugin is for from the kinds the index lists', () => {
    expect(entries.map(marketCategory)).toEqual(['tasks', 'tools', 'memory', 'tasks', 'tools'])
    expect(marketCategory(kinds('checkin', ['checkins', 'commands', 'quotas', 'schedules', 'settings']))).toBe('checkins')
    // Nothing was read of an unscanned one.
    expect(marketCategory(unpinned('b', 'B'))).toBeNull()
  })

  it('narrows to a category, with the search and the installed ones', () => {
    const ids = (query: string, installedOnly: boolean) => marketRows(entries, new Set(['antumi.github', 'antumi.mem0']), query, installedOnly, { category: 'tasks' }).map((row) => row.id)
    expect(ids('', false)).toEqual(['antumi.github', 'antumi.gitlab'])
    expect(ids('gitlab', false)).toEqual(['antumi.gitlab'])
    expect(ids('', true)).toEqual(['antumi.github'])
    expect(ids('mem0', false)).toEqual([])
  })

  it('offers only the categories that hold something, and the one being looked at', () => {
    const rows = marketRows(entries, new Set())
    expect(shownCategories(rows, null)).toEqual(['tasks', 'memory', 'tools'])
    expect(shownCategories(rows, 'checkins')).toEqual(['tasks', 'memory', 'tools', 'checkins'])
  })

  it('recommends its own picks first, then the rest by name, and last what cannot run here', () => {
    const windowsOnly = kinds('antumi.linear', ['sources'], { platforms: ['windows'] })
    const rows = marketRows([...entries, windowsOnly, kinds('zzz.unpicked', ['views'])], new Set(), '', false, { sort: 'recommended', platform: 'macos', stats: { 'zzz.unpicked': { downloads: 99999 } } })
    expect(rows.map((row) => row.id)).toEqual(['antumi.github', 'antumi.gitlab', 'antumi.mem0', 'pixel-office.ai', 'aaa.unpicked', 'zzz.unpicked', 'antumi.linear'])
  })

  it('features the pick, and nothing where it is missing, flagged, unscanned or cannot run', () => {
    const featured = (listed: PluginMarketEntry[], versions: string[] = []) => featuredRow(marketRows(listed, new Set(), '', false, { platform: 'macos' }), versions.length ? [{ id: office.id, versions, reason: '坏', reasonEn: 'Bad' }] : [])?.id
    expect(featured(entries)).toBe('pixel-office.ai')
    expect(featured(entries, ['1.3.0'])).toBe('pixel-office.ai')
    expect(featured(entries, ['1.4.0'])).toBeUndefined()
    expect(featured(entries.filter((entry) => entry !== office))).toBeUndefined()
    expect(featured([unpinned('pixel-office.ai', 'Office')])).toBeUndefined()
    expect(featured([{ ...office, platforms: ['windows'] } as PluginMarketEntry])).toBeUndefined()
    expect(featured([])).toBeUndefined()
  })

  it('puts the banner away for any search, category, order or the installed ones', () => {
    expect(marketFiltered(MARKET_UNFILTERED)).toBe(false)
    expect(marketFiltered({ ...MARKET_UNFILTERED, query: '  ' })).toBe(false)
    for (const change of [{ query: 'git' }, { category: 'tasks' as const }, { installedOnly: true }, { sort: 'updated' as const }, { sort: 'name' as const }]) {
      expect(marketFiltered({ ...MARKET_UNFILTERED, ...change })).toBe(true)
    }
  })

  it('offers an installed plugin its newer version, but not one its author is running from a folder', () => {
    const update = { availability: 'available' as const, latestVersion: '1.5.0', checkedAt: 1, error: null }
    const updates = marketUpdates([{ id: 'antumi.github', update }, { id: 'antumi.gitlab', update, dev: true }, { id: 'antumi.mem0', update: { ...update, availability: 'current' as const } }])
    const rows = marketRows(entries, new Set(['antumi.github', 'antumi.mem0']), '', true, { updates })
    expect(rows.map((row) => [row.id, row.update])).toEqual([['antumi.github', '1.5.0'], ['antumi.mem0', null]])
  })
})

describe('contributes labels', () => {
  it('names every kind in both languages', () => {
    const kinds = ['sources', 'pages', 'skills', 'chatCommands', 'mcpServers', 'pets']
    expect(contributesLabels(kinds)).toEqual(['来源', '页面', '技能', '斜杠命令', 'MCP 服务', '宠物'])
    setLocale('en')
    expect(contributesLabels(kinds)).toEqual(['Sources', 'Pages', 'Skills', 'Slash commands', 'MCP servers', 'Pets'])
  })
})

describe('installed plugins', () => {
  it('is scanned when the running version was, else unscanned (a dev plugin has no mark)', () => {
    expect(installedStatus({ scanned: { version: '1.0.0', at: '2026-12-01' } })).toEqual({ kind: 'scanned', version: '1.0.0', at: '2026-12-01' })
    expect(installedStatus({})).toEqual({ kind: 'unscanned' })
    expect(installedStatus({ dev: true })).toBeNull()
  })

  it('gives a flag reason in the interface language', () => {
    const flagged = { flagged: { reason: '读取了不该读的文件', reasonEn: 'Reads files it should not' } }
    expect(flagReason(flagged)).toBe('读取了不该读的文件')
    setLocale('en')
    expect(flagReason(flagged)).toBe('Reads files it should not')
    expect(flagReason({})).toBeNull()
  })
})
