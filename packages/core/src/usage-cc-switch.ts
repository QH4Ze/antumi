import { z } from 'zod'
import { AgentKind, type UsageEvent } from '@antumi/protocol'
import { openTranscriptDb, transcriptTables } from './sqlite-transcripts'
import { usageEvent } from './usage-events'

// What CC Switch calls an agent, and whether the input it writes down for it holds cached tokens.
export const CcSwitchApp = z.object({ agent: AgentKind, app: z.string(), inputIncludesCache: z.boolean() })
export type CcSwitchApp = z.infer<typeof CcSwitchApp>

const amount = z.number().int().nonnegative()
const Row = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), app: z.string(), model: z.string().nullable(), semantics: z.number(), copied: z.number(),
  requests: amount, input: amount, output: amount, read: amount, written: amount })
type Row = z.infer<typeof Row>
// input_token_semantics: absent or 0, as each app reports it (reads inside, writes not); 1, both inside; 2, neither.
const BOTH = 1, NEITHER = 2

// CC Switch's ledger, a row for each day and model: its request log, and the daily sums it rolls
// that up into after a month. Null where it holds neither. Its costs are its own estimates.
export function scanCcSwitch(file: string, apps: readonly CcSwitchApp[]): UsageEvent[] | null {
  const db = openTranscriptDb(file)
  try {
    const tables = transcriptTables(db)
    const found: Row[] = []
    for (const [table, day, requests] of [['usage_daily_rollups', 'date', 'SUM(request_count)'], ['proxy_request_logs', "date(created_at,'unixepoch','localtime')", 'COUNT(*)']] as const) {
      if (!tables.has(table)) continue
      const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name)))
      const rows = db.prepare(`SELECT ${day} AS day, app_type AS app, model, ${columns.has('input_token_semantics') ? 'input_token_semantics' : '0'} AS semantics,
        ${columns.has('data_source') ? "COALESCE(data_source,'proxy') <> 'proxy'" : '0'} AS copied, ${requests} AS requests,
        SUM(input_tokens) AS input, SUM(output_tokens) AS output, SUM(cache_read_tokens) AS read, SUM(cache_creation_tokens) AS written
        FROM ${table} WHERE input_tokens + output_tokens + cache_read_tokens + cache_creation_tokens > 0 GROUP BY 1,2,3,4,5`).all()
      const parsed = rows.flatMap((raw) => { const row = Row.safeParse(raw); return row.success ? [row.data] : [] })
      // Its log also copies in the agents' own logs, often the requests it passed on: a day keeps the larger set.
      const sums = new Map<string, number>()
      const key = (row: Row, copied = row.copied) => `${row.day}/${row.app}/${copied}`
      for (const row of parsed) sums.set(key(row), (sums.get(key(row)) ?? 0) + row.input + row.output)
      found.push(...parsed.filter((row) => {
        const own = sums.get(key(row)) ?? 0, other = sums.get(key(row, row.copied ? 0 : 1)) ?? 0
        return own > other || (own === other && !row.copied)
      }))
    }
    if (!tables.has('usage_daily_rollups') && !tables.has('proxy_request_logs')) return null
    const events = new Map<string, UsageEvent>()
    for (const row of found) {
      const known = apps.find((each) => each.app === row.app)
      if (!known) continue
      const inside = known.inputIncludesCache && row.semantics !== NEITHER
      const input = Math.max(row.input + (inside ? 0 : row.read) + (inside && row.semantics === BOTH ? 0 : row.written), row.read + row.written)
      const id = `cc-switch:${row.day}/${row.model ?? ''}`, key = `${known.agent}/${id}`
      const before = events.get(key)
      const event = usageEvent(known.agent, id, new Date(`${row.day}T12:00:00`).getTime(), { session: null, cwd: null, turn: null, model: row.model || null }, {
        input: input + (before?.input ?? 0), output: row.output + (before?.output ?? 0), cacheRead: row.read + (before?.cacheRead ?? 0), cacheWrite: row.written + (before?.cacheWrite ?? 0)
      }, { proxied: { day: row.day, requests: row.requests + (before?.proxied?.requests ?? 0) } })
      events.set(key, event)
    }
    return [...events.values()]
  } finally { db.close() }
}
