import path from 'node:path'
import { z } from 'zod'
import { readJsonIfExists, writePrivateJson } from '@antumi/protocol/node'
import { fetchAuthorAvatar } from './plugin-package'

const FRESH = 7 * 24 * 60 * 60_000
const RETRY_AFTER_FAILURE = 5 * 60_000
const LANES = 4
const Avatar = z.object({ at: z.number(), image: z.string().max(100_000).regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/) })
type Avatar = z.infer<typeof Avatar>

// The GitHub pictures of the market's authors, as data URLs: core asks for them, so no client's page
// reaches GitHub or needs a wider CSP. Fetched when a client shows an author, then kept for a week.
export class PluginAuthorAvatars {
  private readonly kept = new Map<string, Avatar>()
  private readonly failedAt = new Map<string, number>()
  private readonly asking = new Map<string, Promise<string | null>>()
  private readonly lanes: Promise<unknown>[] = Array.from({ length: LANES }, () => Promise.resolve())
  private nextLane = 0
  private cacheRead: Promise<void> | null = null

  // authors: who the market lists now; nobody else is asked about, or kept.
  constructor(private readonly root: string, private readonly authors: () => string[]) {}

  private get file(): string { return path.join(this.root, '.market-avatars.json') }

  // Null when there is none to show, which is never an error: the client draws a letter.
  async avatar(author: string): Promise<string | null> {
    const key = author.toLowerCase()
    if (!this.listed().has(key)) return null
    await (this.cacheRead ??= this.readCache())
    const kept = this.kept.get(key)
    const now = Date.now()
    if (kept && now - kept.at < FRESH) return kept.image
    if (now - (this.failedAt.get(key) ?? 0) < RETRY_AFTER_FAILURE) return kept?.image ?? null
    let asked = this.asking.get(key)
    if (!asked) {
      const lane = this.nextLane++ % LANES
      asked = (this.lanes[lane] ?? Promise.resolve()).then(() => this.fetch(key))
      this.lanes[lane] = asked
      this.asking.set(key, asked)
    }
    return asked
  }

  private listed(): Set<string> { return new Set(this.authors().map((author) => author.toLowerCase())) }

  private async readCache(): Promise<void> {
    const raw = z.record(z.string(), z.unknown()).safeParse(await readJsonIfExists(this.file).catch(() => undefined)).data ?? {}
    for (const [key, value] of Object.entries(raw)) {
      const avatar = Avatar.safeParse(value).data
      if (avatar) this.kept.set(key, avatar)
    }
  }

  private async fetch(key: string): Promise<string | null> {
    let fetched = false
    try {
      this.kept.set(key, { at: Date.now(), image: await fetchAuthorAvatar(key) })
      this.failedAt.delete(key)
      fetched = true
    } catch {
      this.failedAt.set(key, Date.now())
    }
    this.asking.delete(key)
    if (fetched) await this.save()
    return this.kept.get(key)?.image ?? null
  }

  // A copy that cannot be saved costs only a fetch at the next start.
  private async save(): Promise<void> {
    const listed = this.listed()
    for (const key of this.kept.keys()) if (!listed.has(key)) this.kept.delete(key)
    await writePrivateJson(this.file, Object.fromEntries(this.kept)).catch((error: unknown) => console.error(`[plugins] the market's author pictures could not be cached: ${error instanceof Error ? error.message : String(error)}`))
  }
}
