import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './sqlite-database'
import { z } from 'zod'
import type { Milestones } from '@antumi/protocol'

// Nothing was used before Antumi was begun: an earlier date is a file system without birth times.
const ANTUMI_BEGAN = Date.UTC(2026, 8, 24)

const At = z.object({ at: z.number().nullable() })
const Counts = z.object({ turns: z.number(), activeDays: z.number() })
const Count = z.object({ count: z.number() })

// An imported session's turns up to where it was read were taken elsewhere, before or beside Antumi.
const HERE = `ended_at >= ? AND NOT EXISTS (SELECT 1 FROM session_imports i
  WHERE i.conversation_id = chat_turns.conversation_id AND chat_turns.ended_at <= i.imported_through)`

// The first_use row, which TaskStore's migrations make room for, is written once and never moved.
export class MilestoneStore {
  private readonly db: DatabaseSync

  // databaseBornAt: when the database file was made; null for one made just now.
  constructor(file: string, databaseBornAt: number | null, private readonly now: () => number = Date.now) {
    this.db = openDatabase(file)
    if (this.recorded() === null) {
      this.db.prepare('INSERT OR IGNORE INTO first_use (id, at) VALUES (1, ?)').run(this.reckoned(databaseBornAt))
    }
  }

  close(): void {
    this.db.close()
  }

  read(): Milestones {
    const startedAt = this.recorded() ?? this.now()
    const counts = Counts.parse(this.db.prepare(`SELECT count(*) AS turns,
      count(DISTINCT date(ended_at / 1000, 'unixepoch', 'localtime')) AS activeDays FROM chat_turns WHERE ${HERE}`).get(startedAt))
    const night = this.db.prepare(`SELECT ended_at AS at FROM chat_turns
      WHERE ${HERE} AND time(ended_at / 1000, 'unixepoch', 'localtime') < '05:00:00'
      ORDER BY time(ended_at / 1000, 'unixepoch', 'localtime') DESC LIMIT 1`).get(startedAt)
    const done = Count.parse(this.db.prepare("SELECT count(*) AS count FROM tasks WHERE status = 'done'").get())
    return { startedAt, ...counts, tasksDone: done.count, latestNightTurnAt: night ? At.parse(night).at : null }
  }

  private recorded(): number | null {
    const row = this.db.prepare('SELECT at FROM first_use WHERE id = 1').get()
    return row ? At.parse(row).at : null
  }

  // The earliest thing known to have happened here. A database copied to another computer is born
  // there, and old conversations may be deleted, so no one of these is enough.
  private reckoned(databaseBornAt: number | null): number {
    const { at } = At.parse(this.db.prepare(`SELECT min(at) AS at FROM (
      SELECT min(created_at) AS at FROM tasks WHERE created_at >= $began
      UNION ALL SELECT min(started_at) FROM agent_runs WHERE started_at >= $began
      UNION ALL SELECT min(created_at) FROM conversations
        WHERE created_at >= $began AND id NOT IN (SELECT conversation_id FROM session_imports))`).get({ $began: ANTUMI_BEGAN }))
    const known = [databaseBornAt, at].filter((time) => time !== null && time >= ANTUMI_BEGAN).map(Number)
    return Math.min(this.now(), ...known)
  }
}
