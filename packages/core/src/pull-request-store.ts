import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './sqlite-database'
import { z } from 'zod'
import { PullRequestLink, PullRequestPause } from '@antumi/protocol'
import { PullRequestBaseline } from './pull-request-news'

const LinkRow = z.object({ data: z.string(), watch: z.string().nullable() })
const WatchRow = z.object({ owner: z.string(), repo_path: z.string(), number: z.number(), data: z.string() })
const SuppressedRow = z.object({ suppressed: z.string() })
const Suppressed = z.array(z.number().int().positive())

// What core knows of one it watches: what the agent was last told of (baseline), and what is being
// said to it, kept until it is known to have gone out so that a restart neither loses it nor says
// it twice (checks: about failing ones; talk: about comments alone). fixes, talks: wake-ups in a row for failing checks, and for comments alone. head: the
// head commit last seen to be this checkout's. turn: the branch's commit as the turn under way
// began, for telling whether it committed anything.
export const PullRequestWatchRecord = z.object({
  baseline: PullRequestBaseline,
  sending: z.object({ ref: z.string(), text: z.string(), told: PullRequestBaseline, checks: z.boolean(), talk: z.boolean() }).nullable(),
  fixes: z.number().int(),
  talks: z.number().int(),
  paused: PullRequestPause.nullable(),
  head: z.string(),
  turn: z.string().nullable(),
  unread: z.number().int(),
  autoPush: z.boolean(),
  // The commit core failed to push, and why.
  pushFailed: z.object({ at: z.string(), error: z.string() }).nullable()
})
export type PullRequestWatchRecord = z.infer<typeof PullRequestWatchRecord>
export type WatchedPullRequest = { owner: string; repoPath: string; number: number; record: PullRequestWatchRecord }

const watchOf = (row: unknown): WatchedPullRequest => {
  const { owner, repo_path: repoPath, number, data } = WatchRow.parse(row)
  return { owner, repoPath, number, record: PullRequestWatchRecord.parse(JSON.parse(data)) }
}

// The pull requests of tasks and of plain conversations, one per owner and repo, as core last knew
// them. A number the user cut loose stays on the row without a link, so that looking the branch up
// never attaches it again. The schema is migrated by TaskStore before this connection opens.
export class PullRequestStore {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = openDatabase(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000')
  }

  close(): void { this.db.close() }

  private links(where: string, ...values: string[]): PullRequestLink[] {
    return this.db.prepare(`SELECT p.data, w.data AS watch FROM owned_pull_requests p
      LEFT JOIN pull_request_watches w ON w.owner = p.owner AND w.repo_path = p.repo_path AND w.number = json_extract(p.data, '$.number')
      WHERE p.data <> '' AND ${where} ORDER BY p.owner, p.repo_path`).all(...values).map((row) => {
      const { data, watch } = LinkRow.parse(row)
      const link = PullRequestLink.parse(JSON.parse(data))
      if (watch === null) return link
      const { autoPush, paused, unread, pushFailed } = PullRequestWatchRecord.parse(JSON.parse(watch))
      return { ...link, watch: { autoPush, paused, unread, pushError: pushFailed?.error ?? null } }
    })
  }

  get(owner: string, repoPath: string): PullRequestLink | null {
    return this.links('p.owner = ? AND p.repo_path = ?', owner, repoPath)[0] ?? null
  }

  list(owner: string): PullRequestLink[] {
    return this.links('p.owner = ?', owner)
  }

  all(): PullRequestLink[] {
    return this.links('1')
  }

  // Every link whose pull request the host still has open, for the sweep that follows them.
  open(): PullRequestLink[] {
    return this.links("ifnull(json_extract(p.data, '$.status.state'), 'open') = 'open'")
  }

  put({ watch: _watch, ...link }: PullRequestLink): void {
    const [table, owner] = link.of ? ['conversation_pull_requests', 'conversation_id'] : ['pull_requests', 'task_id']
    this.db.prepare(`INSERT INTO ${table}(${owner}, repo_path, data) VALUES (?, ?, ?) ON CONFLICT(${owner}, repo_path) DO UPDATE SET data = excluded.data`)
      .run(link.taskId, link.repoPath, JSON.stringify(PullRequestLink.parse(link)))
    // Watching is for the one it was turned on for, not whatever takes its place.
    this.db.prepare('DELETE FROM pull_request_watches WHERE owner = ? AND repo_path = ? AND number <> ?').run(link.taskId, link.repoPath, link.number)
  }

  watch(owner: string, repoPath: string): WatchedPullRequest | null {
    const row = this.db.prepare('SELECT * FROM pull_request_watches WHERE owner = ? AND repo_path = ?').get(owner, repoPath)
    return row ? watchOf(row) : null
  }

  watches(): WatchedPullRequest[] {
    return this.db.prepare('SELECT * FROM pull_request_watches ORDER BY owner, repo_path').all().map(watchOf)
  }

  putWatch({ owner, repoPath, number, record }: WatchedPullRequest): void {
    this.db.prepare('INSERT INTO pull_request_watches(owner, repo_path, number, data) VALUES (?, ?, ?, ?) ON CONFLICT(owner, repo_path) DO UPDATE SET number = excluded.number, data = excluded.data')
      .run(owner, repoPath, number, JSON.stringify(record))
  }

  // One of the owner's, or all of them.
  dropWatch(owner: string, repoPath?: string): void {
    if (repoPath === undefined) this.db.prepare('DELETE FROM pull_request_watches WHERE owner = ?').run(owner)
    else this.db.prepare('DELETE FROM pull_request_watches WHERE owner = ? AND repo_path = ?').run(owner, repoPath)
  }

  suppressed(owner: string, repoPath: string): number[] {
    const row = this.db.prepare('SELECT suppressed FROM owned_pull_requests WHERE owner = ? AND repo_path = ?').get(owner, repoPath)
    return row ? Suppressed.parse(JSON.parse(SuppressedRow.parse(row).suppressed)) : []
  }

  // Forgets the link and keeps its number out of the owner's way from now on.
  unlink(owner: string, repoPath: string): void {
    const link = this.get(owner, repoPath)
    if (!link) return
    this.dropWatch(owner, repoPath)
    const suppressed = JSON.stringify([...new Set([...this.suppressed(owner, repoPath), link.number])])
    const [table, column] = link.of ? ['conversation_pull_requests', 'conversation_id'] : ['pull_requests', 'task_id']
    this.db.prepare(`UPDATE ${table} SET data = '', suppressed = ? WHERE ${column} = ? AND repo_path = ?`).run(suppressed, owner, repoPath)
  }

  // A conversation became a task's: what it had is the task's now, unless the task has one there.
  adopt(conversationId: string, taskId: string): boolean {
    const links = this.list(conversationId)
    for (const { of: _of, found: _found, watch: _watch, ...link } of links) if (!this.get(taskId, link.repoPath)) this.put({ ...link, taskId })
    this.db.prepare('UPDATE OR IGNORE pull_request_watches SET owner = ? WHERE owner = ?').run(taskId, conversationId)
    if (links.length > 0) this.db.prepare('DELETE FROM conversation_pull_requests WHERE conversation_id = ?').run(conversationId)
    return links.length > 0
  }
}
