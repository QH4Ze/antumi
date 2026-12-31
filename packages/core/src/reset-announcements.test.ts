import { describe, expect, it } from 'vitest'
import type { AgentKind, GlobalResets } from '@antumi/protocol'
import { UsageFetchError } from './usage-source'
import { codexNewsStale, parseResetStatus, parseSiteStatus, ResetAnnouncements } from './reset-announcements'

const HOUR = 60 * 60_000
const now = Date.parse('2026-10-18T04:00:00Z')
const event = (kind: string, at: string, extra: Record<string, unknown> = {}) => ({
  kind, announcedAt: at, text: 'Done', sourceUrl: 'https://x.com/thsottiaux/status/1', metadata: { scheduledFor: null, resetType: 'regular' }, ...extra
})
const codexSource = { name: 'Codex Resets', url: 'https://codex-resets.com' }
const fresh = { lastSuccessAt: '2026-10-18T03:50:00Z', failing: false }
const status = (codex: Record<string, unknown>, discovery: Record<string, unknown> = fresh) => ({
  products: { codex, claude: { latestEvent: null, upcomingEvent: null, forecast: { p48: 0, basis: 'insufficient-data' } } },
  discovery
})
const codexResets = (latest: Record<string, unknown> | null, scheduled: Record<string, unknown> | null = null) => ({ data: { latest_reset: latest, scheduled_reset: scheduled, active_watch: null, stats: {} } })
const cr = (at: string, extra: Record<string, unknown> = {}) => ({ id: '1', reset_type: 'regular', announced_at: at, text: 'Done', source: { type: 'x_post', author: 'thsottiaux', url: 'https://x.com/thsottiaux/status/2' }, ...extra })

describe('parseResetStatus', () => {
  it('reads the latest reset, an announcement still to land, and the odds of another', () => {
    const body = status({
      latestEvent: event('reset', '2026-10-15T06:28:13Z'),
      upcomingEvent: event('upcoming', '2026-10-17T16:21:13Z', { text: 'Landing sometime today by EOD PST', metadata: { scheduledFor: '2026-10-18T07:00:00Z' } }),
      forecast: { p48: 0.22, basis: 'empirical' }
    })
    expect(parseResetStatus(body, 'codex', now)).toEqual({
      latest: { kind: 'reset', resetType: 'reset', at: Date.parse('2026-10-15T06:28:13Z'), text: 'Done', sourceUrl: 'https://x.com/thsottiaux/status/1', scheduledFor: null },
      upcoming: { kind: 'upcoming', resetType: null, at: Date.parse('2026-10-17T16:21:13Z'), text: 'Landing sometime today by EOD PST', sourceUrl: 'https://x.com/thsottiaux/status/1', scheduledFor: Date.parse('2026-10-18T07:00:00Z') },
      chance48h: 0.22,
      checkedAt: now,
      sources: [{ name: 'LimitReset', url: 'https://limitreset.net' }, codexSource]
    })
  })

  it('drops an announcement that has landed since, or gone stale', () => {
    const landed = status({ latestEvent: event('reset', '2026-10-17T21:00:00Z'), upcomingEvent: event('upcoming', '2026-10-17T16:00:00Z') })
    expect(parseResetStatus(landed, 'codex', now)?.upcoming).toBeNull()
    const stale = status({ latestEvent: null, upcomingEvent: event('upcoming', '2026-10-10T00:00:00Z') })
    expect(parseResetStatus(stale, 'codex', now)).toBeNull()
  })

  it('tells a reset credit for everyone from a reset, and keeps only web links', () => {
    const banked = parseResetStatus(status({ latestEvent: event('banked', '2026-10-07T19:19:17Z', { sourceUrl: 'javascript:alert(1)' }) }), 'codex', now)
    expect(banked?.latest).toMatchObject({ kind: 'banked', sourceUrl: null })
    const typed = parseResetStatus(status({ latestEvent: event('reset', '2026-10-07T19:19:17Z', { metadata: { resetType: 'banked' } }) }), 'codex', now)
    expect(typed?.latest?.kind).toBe('banked')
    const announced = parseResetStatus(status({ upcomingEvent: event('upcoming', '2026-10-17T16:21:13Z', { metadata: { resetType: 'banked', scheduledFor: '2026-10-18T07:00:00Z' } }) }), 'codex', now)
    expect(announced?.upcoming).toMatchObject({ kind: 'upcoming', resetType: 'banked' })
  })

  it('has nothing for a product the tracker knows nothing of, or a reply it cannot read', () => {
    const body = status({ latestEvent: null })
    expect(parseResetStatus(body, 'claude', now)).toBeNull()
    expect(parseResetStatus(body, 'cursor', now)).toBeNull()
    expect(parseResetStatus('nope', 'codex', now)).toBeNull()
  })
})

describe('codexNewsStale', () => {
  it('trusts the tracker while its checks of Codex Resets succeed', () => {
    expect(codexNewsStale(status({}), now)).toBe(false)
  })

  it('calls it stale when those checks fail, stopped hours ago, or are not reported', () => {
    expect(codexNewsStale(status({}, { ...fresh, failing: true }), now)).toBe(true)
    expect(codexNewsStale(status({}, { lastSuccessAt: '2026-10-17T20:00:00Z', failing: false }), now)).toBe(true)
    expect(codexNewsStale({ products: {} }, now)).toBe(true)
  })
})

describe('parseSiteStatus', () => {
  it('reads the latest reset and one scheduled, with no odds', () => {
    const body = codexResets(cr('2026-10-15T06:28:13Z'), cr('2026-10-17T16:21:13Z', { status: 'scheduled', text: 'Landing today', scheduled_for: '2026-10-18T07:00:00Z' }))
    expect(parseSiteStatus(body, codexSource, now)).toEqual({
      latest: { kind: 'reset', resetType: 'reset', at: Date.parse('2026-10-15T06:28:13Z'), text: 'Done', sourceUrl: 'https://x.com/thsottiaux/status/2', scheduledFor: null },
      upcoming: { kind: 'upcoming', resetType: 'reset', at: Date.parse('2026-10-17T16:21:13Z'), text: 'Landing today', sourceUrl: 'https://x.com/thsottiaux/status/2', scheduledFor: Date.parse('2026-10-18T07:00:00Z') },
      chance48h: null,
      checkedAt: now,
      sources: [codexSource]
    })
  })

  it('tells a banked reset apart, and keeps a banked one announced as announced', () => {
    expect(parseSiteStatus(codexResets(cr('2026-10-07T19:19:17Z', { reset_type: 'banked' })), codexSource, now)?.latest?.kind).toBe('banked')
    const scheduled = codexResets(null, cr('2026-10-17T16:21:13Z', { reset_type: 'banked' }))
    expect(parseSiteStatus(scheduled, codexSource, now)?.upcoming).toMatchObject({ kind: 'upcoming', resetType: 'banked' })
  })

  // As claude-reset.com and gemini-resets.com answer.
  it('reads the other sites: a full reset, and one scheduled under names of its own', () => {
    const scheduled = { scheduled_for: '2026-10-18T07:00:00Z', reset_type: 'full', status: 'pending', observed_at: '2026-10-17T16:21:13Z', tweet_id: '3', tweet_url: 'https://x.com/ClaudeDevs/status/3', author: 'ClaudeDevs', text: 'Landing today' }
    const resets = parseSiteStatus(codexResets(cr('2026-10-15T06:28:13Z', { reset_type: 'full', scope: 'all users' }), scheduled), codexSource, now)
    expect(resets?.latest).toMatchObject({ kind: 'reset', resetType: 'reset' })
    expect(resets?.upcoming).toEqual({ kind: 'upcoming', resetType: 'reset', at: Date.parse('2026-10-17T16:21:13Z'), text: 'Landing today', sourceUrl: 'https://x.com/ClaudeDevs/status/3', scheduledFor: Date.parse('2026-10-18T07:00:00Z') })
  })

  it("never takes a partial reset for everyone's", () => {
    expect(parseSiteStatus(codexResets(cr('2026-10-15T06:28:13Z', { reset_type: 'partial', scope: 'affected users' })), codexSource, now)).toBeNull()
  })

  it('has nothing for a reply it cannot read', () => {
    expect(parseSiteStatus({ data: null }, codexSource, now)).toBeNull()
  })
})

describe('ResetAnnouncements', () => {
  const latestEvent = event('reset', '2026-10-17T21:12:21Z')
  const board = (codex: Record<string, unknown> = { latestEvent }, claude: Record<string, unknown> = { latestEvent }, discovery = fresh) =>
    ({ products: { codex, claude, cursor: { latestEvent: null } }, discovery })
  const offline = () => Promise.reject(new Error('offline'))

  function setup(options: { enabled?: () => boolean; tracker?: () => Promise<unknown>; site?: (host: string) => Promise<unknown> } = {}) {
    let clock = now
    const asked: string[] = []
    const published = new Map<AgentKind, GlobalResets | null>()
    const announcements = new ResetAnnouncements(
      options.enabled ?? (() => true),
      (agent, resets) => published.set(agent, resets),
      (url) => {
        const { host } = new URL(url)
        asked.push(host)
        if (host === 'limitreset.net') return options.tracker ? options.tracker() : Promise.resolve(board())
        return options.site ? options.site(host) : Promise.resolve(codexResets(cr('2026-10-17T21:12:21Z', { text: `From ${host}` })))
      },
      () => clock
    )
    const shown = () => Object.fromEntries([...published].map(([agent, resets]) => [agent, resets?.latest?.text ?? null]))
    return { announcements, published, asked, shown, advance: (ms: number) => { clock += ms } }
  }

  it('hands each tracked agent what the tracker says of its service, asking a site only for what it does not follow', async () => {
    const { announcements, shown, asked } = setup()
    await announcements.refresh()
    expect(shown()).toEqual({ claude: 'Done', codex: 'Done', cursor: null, antigravity: 'From gemini-resets.com' })
    expect(asked).toEqual(['limitreset.net', 'gemini-resets.com'])
  })

  it("asks each product's own site when the tracker is down, crediting it, and leaves the others as they were", async () => {
    const { announcements, shown, published, asked } = setup({ tracker: offline })
    await announcements.refresh()
    expect(asked[0]).toBe('limitreset.net')
    expect(asked.slice(1).sort()).toEqual(['claude-reset.com', 'codex-resets.com', 'gemini-resets.com'])
    expect(shown()).toEqual({ claude: 'From claude-reset.com', codex: 'From codex-resets.com', antigravity: 'From gemini-resets.com' })
    expect(published.get('claude')?.sources?.map((source) => source.name)).toEqual(['Claude Reset'])
  })

  it('asks Claude Reset when the tracker has nothing on Claude', async () => {
    const { announcements, shown } = setup({ tracker: () => Promise.resolve(board({ latestEvent }, { latestEvent: null })) })
    await announcements.refresh()
    expect(shown()).toMatchObject({ claude: 'From claude-reset.com', codex: 'Done' })
  })

  it("asks Codex Resets for Codex when the tracker's Codex news is stale", async () => {
    const { announcements, shown } = setup({ tracker: () => Promise.resolve(board(undefined, undefined, { ...fresh, failing: true })) })
    await announcements.refresh()
    expect(shown()).toMatchObject({ claude: 'Done', codex: 'From codex-resets.com' })
  })

  it("keeps the tracker's stale word on Codex when Codex Resets cannot answer either", async () => {
    const { announcements, shown } = setup({ tracker: () => Promise.resolve(board(undefined, undefined, { ...fresh, failing: true })), site: offline })
    await announcements.refresh()
    expect(shown()).toEqual({ claude: 'Done', codex: 'Done', cursor: null })
  })

  it('shows what the other sites say when one cannot be reached', async () => {
    const { announcements, shown } = setup({
      tracker: offline,
      site: (host) => host === 'gemini-resets.com' ? offline() : Promise.resolve(codexResets(cr('2026-10-17T21:12:21Z')))
    })
    await announcements.refresh()
    expect(shown()).toEqual({ claude: 'Done', codex: 'Done' })
  })

  it('asks nothing while off, and clears what was shown when turned off', async () => {
    let on = false
    const { announcements, published, asked } = setup({ enabled: () => on })
    await announcements.refresh()
    expect(asked).toEqual([])
    on = true
    announcements.settingsChanged()
    await announcements.refresh()
    expect(asked).toContain('limitreset.net')
    on = false
    published.clear()
    announcements.settingsChanged()
    expect([...published.keys()].sort()).toEqual(['antigravity', 'claude', 'codex', 'cursor'])
    expect([...published.values()].every((resets) => resets === null)).toBe(true)
  })

  it('asks no more than every few minutes, however often it is asked', async () => {
    const { announcements, asked, advance } = setup()
    const rounds = () => asked.filter((host) => host === 'limitreset.net').length
    await announcements.refresh()
    await announcements.refresh()
    expect(rounds()).toBe(1)
    advance(HOUR)
    await announcements.refresh()
    expect(rounds()).toBe(2)
  })

  it('rests a day from a tracker whose API is off, asking the sites meanwhile', async () => {
    let off = true
    const { announcements, asked, shown, advance } = setup({
      tracker: () => off ? Promise.reject(new UsageFetchError('request-failed', 'answered 404', { httpStatus: 404 })) : Promise.resolve(board())
    })
    const rounds = (name: string) => asked.filter((host) => host === name).length
    await announcements.refresh()
    advance(HOUR)
    await announcements.refresh()
    expect(rounds('limitreset.net')).toBe(1)
    expect(rounds('claude-reset.com')).toBe(2)
    expect(shown()).toMatchObject({ claude: 'From claude-reset.com' })
    off = false
    advance(23 * HOUR)
    await announcements.refresh()
    expect(rounds('limitreset.net')).toBe(2)
    expect(shown()).toMatchObject({ claude: 'Done' })
  })

  it('keeps what was shown when none can be reached', async () => {
    const { announcements, published } = setup({ tracker: offline, site: offline })
    await announcements.refresh()
    expect(published.size).toBe(0)
  })
})
