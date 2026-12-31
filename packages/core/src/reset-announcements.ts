import { z } from 'zod'
import { AGENT_KINDS, agentDescriptor, type AgentKind, type GlobalReset, type GlobalResets, type ResetSource } from '@antumi/protocol'
import { fetchUsageJson, UsageFetchError } from './usage-source'

// limitreset.net: a free, keyless community API that gathers the resets services announce for
// everyone (OpenAI's on X, for Codex), every product in one reply. It asks to be credited.
const STATUS_URL = 'https://limitreset.net/api/v1/status'
const LIMIT_RESET: ResetSource = { name: 'LimitReset', url: 'https://limitreset.net' }
// Sites that each follow one product, asked when limitreset.net is down or has nothing current on
// it: likewise free and keyless, and credited. They answer alike. limitreset.net gets Codex's from
// Codex Resets, and does not follow Antigravity.
const SITES = new Map<string, { source: ResetSource; statusUrl: string }>([
  ['codex', { source: { name: 'Codex Resets', url: 'https://codex-resets.com' }, statusUrl: 'https://codex-resets.com/api/v1/status' }],
  ['claude', { source: { name: 'Claude Reset', url: 'https://claude-reset.com/?ref=gh-antumi' }, statusUrl: 'https://claude-reset.com/api/v1/status?ref=gh-antumi' }],
  ['antigravity', { source: { name: 'Gemini Resets', url: 'https://gemini-resets.com/?ref=gh-antumi' }, statusUrl: 'https://gemini-resets.com/api/v1/status?ref=gh-antumi' }]
])
// limitreset.net checks Codex Resets often; this long without a success, its Codex news is stale.
const SOURCE_STALE_MS = 6 * 60 * 60_000
// limitreset.net answers 404 while its owner has the API off: asked once a day then, to notice it return.
const OFF_MS = 24 * 60 * 60_000
const HEADERS = { 'User-Agent': 'Antumi (+https://github.com/flyhero/antumi)' }
// Announcements come every few days, and land hours after; an hour apart misses nothing worth having.
const POLL_MS = 60 * 60_000
// Asking by hand (the usage card's 立即刷新) goes no faster than this.
const MIN_REFRESH_MS = 5 * 60_000
// An announcement the tracker never saw land is dropped after this, rather than promised forever.
const UPCOMING_STALE_MS = 3 * 24 * 60 * 60_000

const Event = z.object({
  kind: z.string(),
  announcedAt: z.string(),
  text: z.string().nullish(),
  sourceUrl: z.string().nullish(),
  metadata: z.object({ scheduledFor: z.string().nullish(), resetType: z.string().nullish() }).nullish().catch(null)
})
const Product = z.object({
  latestEvent: Event.nullish().catch(null),
  upcomingEvent: Event.nullish().catch(null),
  forecast: z.object({ p48: z.number().nullish(), basis: z.string().nullish() }).nullish().catch(null)
})
const Status = z.object({ products: z.record(z.string(), z.unknown()) })
const Discovery = z.object({ discovery: z.object({ lastSuccessAt: z.string().nullish(), failing: z.boolean().nullish() }) })

// The single-product sites' shape. One scheduled comes as Codex Resets gives it (announced_at,
// source.url) or as the other two do (observed_at, tweet_url).
const SiteReset = z.object({
  reset_type: z.string().nullish(),
  announced_at: z.string().nullish(),
  observed_at: z.string().nullish(),
  scheduled_for: z.string().nullish(),
  text: z.string().nullish(),
  source: z.object({ url: z.string().nullish() }).nullish().catch(null),
  tweet_url: z.string().nullish()
})
const SiteStatus = z.object({
  data: z.object({ latest_reset: SiteReset.nullish().catch(null), scheduled_reset: SiteReset.nullish().catch(null) })
})

const time = (value: string | null | undefined) => {
  const parsed = value ? Date.parse(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

function globalReset(event: z.infer<typeof Event> | null | undefined): GlobalReset | null {
  const at = time(event?.announcedAt)
  if (!event || at === null) return null
  // Announced comes first: a banked reset can be announced before it lands too.
  const kind = event.kind === 'upcoming' ? 'upcoming' : event.kind === 'banked' || event.metadata?.resetType === 'banked' ? 'banked' : event.kind === 'reset' ? 'reset' : null
  if (!kind) return null
  return {
    kind,
    at,
    text: event.text?.trim() || null,
    // Shown as a link: nothing but a web address.
    sourceUrl: event.sourceUrl?.startsWith('https://') ? event.sourceUrl : null,
    scheduledFor: time(event.metadata?.scheduledFor),
    resetType: event.metadata?.resetType === 'banked' || kind === 'banked' ? 'banked'
      : ['regular', 'reset', 'full'].includes(event.metadata?.resetType ?? '') || kind === 'reset' ? 'reset' : null
  }
}

// One product's resets out of the status reply; null when the tracker has nothing on it.
export function parseResetStatus(body: unknown, product: string, now: number): GlobalResets | null {
  const status = Status.safeParse(body)
  const entry = status.success ? Product.safeParse(status.data.products[product]) : null
  if (!entry?.success) return null
  const latest = globalReset(entry.data.latestEvent)
  const announced = globalReset(entry.data.upcomingEvent)
  // An announcement that has since landed, or gone stale, is no longer coming.
  const upcoming = announced && (!latest || announced.at > latest.at) && now - announced.at < UPCOMING_STALE_MS ? announced : null
  const forecast = entry.data.forecast
  const chance48h = forecast && forecast.basis !== 'insufficient-data' && typeof forecast.p48 === 'number' ? Math.min(1, Math.max(0, forecast.p48)) : null
  if (!latest && !upcoming && chance48h === null) return null
  // It asks that Codex Resets be credited beside it wherever Codex's are shown.
  const origin = product === 'codex' ? SITES.get(product)?.source : undefined
  return { latest, upcoming, chance48h, checkedAt: now, sources: origin ? [LIMIT_RESET, origin] : [LIMIT_RESET] }
}

// Whether limitreset.net's Codex news has stopped coming: its checks of Codex Resets fail, or have
// not succeeded for hours.
export function codexNewsStale(body: unknown, now: number): boolean {
  const parsed = Discovery.safeParse(body)
  if (!parsed.success) return true
  const last = time(parsed.data.discovery.lastSuccessAt)
  return parsed.data.discovery.failing === true || last === null || now - last > SOURCE_STALE_MS
}

// A single-product site's status as the same resets; none gives odds of one within 48 hours.
export function parseSiteStatus(body: unknown, source: ResetSource, now: number): GlobalResets | null {
  const parsed = SiteStatus.safeParse(body)
  if (!parsed.success) return null
  // A partial reset was for some accounts only, never to be shown as everyone's.
  const event = (reset: z.infer<typeof SiteReset> | null | undefined, kind: 'reset' | 'upcoming') => reset && reset.reset_type !== 'partial' ? globalReset({
    kind,
    announcedAt: reset.announced_at ?? reset.observed_at ?? '',
    text: reset.text,
    sourceUrl: reset.source?.url ?? reset.tweet_url,
    metadata: { scheduledFor: reset.scheduled_for, resetType: reset.reset_type }
  }) : null
  const latest = event(parsed.data.data.latest_reset, 'reset')
  const announced = event(parsed.data.data.scheduled_reset, 'upcoming')
  const upcoming = announced && announced.kind === 'upcoming' && (!latest || announced.at > latest.at) && now - announced.at < UPCOMING_STALE_MS ? announced : null
  if (!latest && !upcoming) return null
  return { latest, upcoming, chance48h: null, checkedAt: now, sources: [source] }
}

// Asks the tracker hourly about every agent whose descriptor names a product there, while the
// user has it on (ChatSettings.resetAnnouncements), and hands each answer to the usage readings.
// Where the tracker cannot be reached, or has nothing current on a product, the product's own site
// answers instead. A request that fails both ways keeps what was last shown.
export class ResetAnnouncements {
  private timer: ReturnType<typeof setInterval> | undefined
  private last = Number.NEGATIVE_INFINITY
  private inFlight: Promise<void> | null = null
  private offUntil = Number.NEGATIVE_INFINITY

  constructor(
    private readonly enabled: () => boolean,
    private readonly publish: (agent: AgentKind, resets: GlobalResets | null) => void,
    private readonly fetchJson: (url: string) => Promise<unknown> = (url) => fetchUsageJson(url, HEADERS),
    private readonly now: () => number = Date.now
  ) {}

  start(): void {
    void this.refresh()
    this.timer = setInterval(() => void this.refresh(), POLL_MS)
    this.timer.unref()
  }

  stop(): void {
    clearInterval(this.timer)
  }

  // Turned off, what was shown goes at once; turned on, it is asked for at once.
  settingsChanged(): void {
    if (this.enabled()) {
      if (this.last === Number.NEGATIVE_INFINITY) void this.refresh()
      return
    }
    this.last = Number.NEGATIVE_INFINITY
    for (const agent of tracked()) this.publish(agent, null)
  }

  refresh(): Promise<void> {
    if (!this.enabled()) return Promise.resolve()
    if (this.inFlight) return this.inFlight
    if (this.now() - this.last < MIN_REFRESH_MS) return Promise.resolve()
    this.last = this.now()
    this.inFlight = this.read().finally(() => { this.inFlight = null })
    return this.inFlight
  }

  private async read(): Promise<void> {
    const body = this.now() < this.offUntil ? null : await this.fetchJson(STATUS_URL).catch((error: unknown) => {
      if (error instanceof UsageFetchError && error.details?.httpStatus === 404) this.offUntil = this.now() + OFF_MS
      return failed('limitreset.net', error)
    })
    await Promise.all(tracked().map(async (agent) => {
      const product = agentDescriptor(agent).resetTracker ?? ''
      const told = body === null ? null : parseResetStatus(body, product, this.now())
      const current = told !== null && !(product === 'codex' && codexNewsStale(body, this.now()))
      // undefined: not asked, or no answer; then the tracker's word stands, or nothing changes.
      const site = current ? undefined : await this.askSite(product)
      if (!this.enabled()) return
      if (site !== undefined) this.publish(agent, site)
      else if (body !== null && (told !== null || !SITES.has(product))) this.publish(agent, told)
    }))
  }

  private async askSite(product: string): Promise<GlobalResets | null | undefined> {
    const site = SITES.get(product)
    if (!site) return undefined
    return this.fetchJson(site.statusUrl).then(
      (reply) => parseSiteStatus(reply, site.source, this.now()),
      (error: unknown) => failed(new URL(site.statusUrl).host, error) ?? undefined
    )
  }
}

const tracked = (): AgentKind[] => AGENT_KINDS.filter((agent) => agentDescriptor(agent).resetTracker)

function failed(source: string, error: unknown): null {
  console.error(`[antumi-core] reading reset announcements from ${source} failed:`, error instanceof Error ? error.message : error)
  return null
}
