import type { DatabaseSync } from 'node:sqlite'
import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { datedModel, type AgentKind, type AnnualReview, type AnnualReviewParams, type AnnualWords, type ModelPrice } from '@antumi/protocol'
import { YearWords } from './annual-words'
import { usageProjects, type ProjectLookup } from './usage-projects'
import { usageEvents, zonedDays, zonedMinutes } from './usage-report'

const DAY_MS = 86_400_000
// Read past each end of a month: its days in the user's time zone, and the turns and requests that
// are only told apart beside each other.
const MARGIN_MS = 3 * DAY_MS
const PROJECTS = 8
const MONTH_MODELS = 5
// A day's use before this hour is the night before going on.
const DAWN = 5

export type AnnualSources = {
  routed: ReadonlySet<string>; prices: readonly ModelPrice[]; lookup: ProjectLookup; folders: ReadonlyMap<string, string>
}

const add = <K>(sums: Map<K, number>, key: K, value: number) => sums.set(key, (sums.get(key) ?? 0) + value)
const ranked = <K>(sums: ReadonlyMap<K, number>) => [...sums].filter(([, tokens]) => tokens > 0).sort((a, b) => b[1] - a[1])
// One model by whichever route: without the provider before its name or the snapshot date after it.
const modelName = (model: string | null) => model === null ? null : datedModel(model.slice(model.lastIndexOf('/') + 1)).name

type Day = { tokens: number; hours: number[]; night: number | null; sessions: Set<string>; projects: Set<string>; agents: Map<AgentKind, number> }

// Read a month at a time, so that a long year takes no more memory than its busiest month.
export async function annualReview(db: DatabaseSync, { year, timeZone }: AnnualReviewParams, sources: AnnualSources): Promise<{ review: AnnualReview; folders: Map<string, string> }> {
  const dayOf = zonedDays(timeZone), minuteOf = zonedMinutes(timeZone)
  const days = new Map<string, Day>(), agents = new Map<AgentKind, number>(), projects = new Map<string, number>()
  const sessions = new Set<string>()
  const folders = new Map(sources.folders)
  const months: AnnualReview['months'] = []
  let tokens = 0, cacheRead = 0, insideTokens = 0, costUsd: number | null = null, partCost = false
  for (let index = 0; index < 12; index++) {
    const month = `${year}-${String(index + 1).padStart(2, '0')}`
    const all = usageEvents(db, Date.UTC(year, index, 1) - MARGIN_MS, sources.routed, sources.prices, Date.UTC(year, index + 1, 1) + MARGIN_MS)
    const events = all.filter((event) => event.precision === 'request' && dayOf(event.at).startsWith(month))
    if (events.length === 0) continue
    const { project, found } = await usageProjects(events, sources.lookup, folders)
    for (const [folder, name] of found) folders.set(folder, name)
    const models = new Map<string | null, number>()
    let used = 0
    for (const event of events) {
      const spent = event.input + event.output
      used += spent
      cacheRead += event.cacheRead ?? 0
      if (event.source === 'antumi') insideTokens += spent
      if (event.costUsd === null) partCost ||= spent > 0
      else costUsd = (costUsd ?? 0) + event.costUsd
      if (event.session !== null) sessions.add(`${event.agent}/${event.session}`)
      const name = dayOf(event.at), minute = minuteOf(event.at), hour = Math.floor(minute / 60)
      let day = days.get(name)
      if (!day) days.set(name, day = { tokens: 0, hours: Array.from({ length: 24 }, () => 0), night: null, sessions: new Set(), projects: new Set(), agents: new Map() })
      day.tokens += spent
      day.hours[hour] = (day.hours[hour] ?? 0) + spent
      if (spent > 0 && hour < DAWN) day.night = Math.max(day.night ?? 0, minute)
      if (event.session !== null) day.sessions.add(`${event.agent}/${event.session}`)
      add(day.agents, event.agent, spent)
      add(agents, event.agent, spent)
      add(models, modelName(event.model), spent)
      const home = project(event)
      if (home !== null) { add(projects, home, spent); day.projects.add(home) }
    }
    if (used === 0) continue
    tokens += used
    const named = ranked(models).flatMap(([model, spent]) => model === null ? [] : [{ model, tokens: spent }])
    months.push({ month, tokens: used, model: named[0]?.model ?? null, modelTokens: named[0]?.tokens ?? 0, models: named.slice(0, MONTH_MODELS) })
  }
  const active = [...days].filter(([, { tokens: spent }]) => spent > 0).sort(([a], [b]) => a.localeCompare(b)).map(([day, use]) => ({ day, ...use }))
  const latest = active.reduce<{ day: string; minute: number } | null>((last, { day, night }) => night !== null && night >= (last?.minute ?? 0) ? { day, minute: night } : last, null)
  const most = active.reduce<(typeof active)[number] | null>((top, day) => top && top.tokens >= day.tokens ? top : day, null)
  return {
    folders,
    review: {
      year, first: active[0]?.day ?? null, last: active.at(-1)?.day ?? null, tokens, cacheRead, insideTokens, costUsd, partCost, sessions: sessions.size,
      days: active.map(({ day, tokens: spent }) => ({ day, tokens: spent })), months,
      firstAgent: active[0] ? ranked(active[0].agents)[0]?.[0] ?? null : null,
      hours: Array.from({ length: 24 }, (_, hour) => active.filter(({ hours }) => (hours[hour] ?? 0) > 0).length),
      nights: { count: active.filter(({ night }) => night !== null).length, latest },
      busiest: most && { day: most.day, tokens: most.tokens, hours: most.hours, sessions: most.sessions.size, projects: most.projects.size },
      agents: ranked(agents).map(([agent, spent]) => ({ agent, tokens: spent })),
      projects: ranked(projects).slice(0, PROJECTS).map(([project, spent]) => ({ project, tokens: spent })),
      antumi: inAntumi(db, year, dayOf)
    }
  }
}

const At = z.object({ at: z.number() })
const Turn = At.extend({ ms: z.number().nullable() })

function inAntumi(db: DatabaseSync, year: number, dayOf: (at: number) => string): AnnualReview['antumi'] {
  const from = Date.UTC(year, 0, 1) - DAY_MS, to = Date.UTC(year + 1, 0, 1) + DAY_MS
  const during = (sql: string) => db.prepare(sql).all(from, to).map((row) => At.parse(row)).filter(({ at }) => dayOf(at).startsWith(`${year}-`)).length
  const row = db.prepare('SELECT at FROM first_use WHERE id = 1').get()
  const since = row ? At.parse(row).at : null
  // As the letters count them (MilestoneStore): what an imported session did elsewhere is not Antumi's.
  const turns = db.prepare(`SELECT ended_at AS at, duration_ms AS ms FROM chat_turns WHERE ended_at >= max(?, ?) AND ended_at < ? AND NOT EXISTS
    (SELECT 1 FROM session_imports i WHERE i.conversation_id = chat_turns.conversation_id AND chat_turns.ended_at <= i.imported_through)`)
    .all(from, since ?? 0, to).map((turn) => Turn.parse(turn)).filter(({ at }) => dayOf(at).startsWith(`${year}-`))
  return {
    since: since !== null && dayOf(since) < `${year + 1}` ? dayOf(since) : null,
    workedMs: turns.reduce((sum, { ms }) => sum + (ms ?? 0), 0), turns: turns.length,
    tasksDone: during("SELECT updated_at AS at FROM tasks WHERE status = 'done' AND updated_at >= ? AND updated_at < ?"),
    delegations: during("SELECT json_extract(data, '$.createdAt') AS at FROM agent_calls WHERE json_extract(data, '$.state') = 'completed' AND at >= ? AND at < ?"),
    teamRuns: during("SELECT json_extract(data, '$.createdAt') AS at FROM squad_runs WHERE at >= ? AND at < ?")
  }
}

const Message = At.extend({ text: z.string() })
// Claude Code's line, then Codex's, whose clock counts seconds.
const Prompt = z.union([
  z.object({ display: z.string(), timestamp: z.number() }).transform(({ display, timestamp }) => ({ text: display, at: timestamp })),
  z.object({ text: z.string(), ts: z.number() }).transform(({ text, ts }) => ({ text, at: ts * 1000 }))
])

// `prompts`: files in which agents keep what was typed to them in a terminal, a JSON object a line.
export async function annualWords(db: DatabaseSync, { year, timeZone }: AnnualReviewParams, prompts: readonly string[]): Promise<AnnualWords> {
  const dayOf = zonedDays(timeZone)
  const words = new YearWords()
  const take = ({ at, text }: z.infer<typeof Message>) => { const day = dayOf(at); if (day.startsWith(`${year}-`)) words.add(day, text) }
  // The user's own words only: what one agent asked of another, a routine sent or a chat platform's
  // people wrote is not, nor what core sent in a conversation of theirs, whose key names its kind
  // before the turn (chat:agent-result:…).
  for (const row of db.prepare(`SELECT m.created_at AS at, m.text FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE m.role = 'user' AND c.parent_conversation_id IS NULL AND c.routine_id IS NULL AND c.squad_run_id IS NULL AND c.channel IS NULL AND c.discussion_id IS NULL
      AND c.source IS NULL AND c.task_id IS NULL AND c.plugin_id IS NULL AND m.event_key NOT GLOB 'chat:*:*:user'
      AND m.created_at >= ? AND m.created_at < ?`)
    .iterate(Date.UTC(year, 0, 1) - DAY_MS, Date.UTC(year + 1, 0, 1) + DAY_MS)) take(Message.parse(row))
  for (const file of prompts) {
    try {
      for await (const line of createInterface({ input: createReadStream(file, 'utf8'), crlfDelay: Infinity })) {
        let value: unknown
        try { value = JSON.parse(line) } catch { continue }
        const prompt = Prompt.safeParse(value)
        if (prompt.success) take(prompt.data)
      }
    } catch { /* Not there, or not to be read: the words are Antumi's own then. */ }
  }
  return words.result()
}
