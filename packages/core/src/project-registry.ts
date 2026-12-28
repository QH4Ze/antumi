import { realpath } from 'node:fs/promises'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './sqlite-database'
import { z } from 'zod'
import { ProjectChoice } from '@antumi/protocol'
import { describeProjects, type KnownChoice } from './project-choices'
import { ProjectKeys } from './project-keys'
import { normalizeRepoPath } from './workspace'

const RECENT_LIMIT = 50

const StoredChoice = ProjectChoice.extend({ keyReadAt: z.number().optional() })

// The projects tasks and conversations have used, most recent first, offered again when
// picking one. Rows live in known_repos, which TaskStore's migrations create and seed.
// A worktree is never one of them: it belongs to its repository, which is offered in its place.
export class ProjectRegistry {
  private readonly db: DatabaseSync
  private refreshing = false

  constructor(
    file: string,
    private readonly now: () => number = Date.now,
    private readonly keys = new ProjectKeys(now)
  ) {
    this.db = openDatabase(file)
  }

  close(): void {
    this.db.close()
  }

  recent(): string[] {
    return this.db
      .prepare('SELECT path FROM known_repos ORDER BY used_at DESC LIMIT ?')
      .all(RECENT_LIMIT)
      .map((row) => z.object({ path: z.string() }).parse(row).path)
  }

  // Cached identities only: opening a picker never needs to inspect a checkout.
  suggestions(): { paths: string[]; choices: ProjectChoice[] } {
    return { paths: this.recent(), choices: this.recentChoices().map((choice) => ProjectChoice.parse(choice)) }
  }

  private recentChoices(): KnownChoice[] {
    return this.db.prepare(`SELECT c.data FROM known_repos r
      JOIN project_choices c ON c.path = r.path
      WHERE r.path IN (SELECT path FROM known_repos ORDER BY used_at DESC LIMIT ?)
      ORDER BY r.used_at DESC`).all(RECENT_LIMIT).map((row) => StoredChoice.parse(JSON.parse(String(row.data))))
  }

  async describe(paths: readonly string[]): Promise<ProjectChoice[]> {
    const read = this.db.prepare('SELECT data FROM project_choices WHERE path = ?')
    const previous = paths.flatMap((projectPath) => {
      const row = path.isAbsolute(projectPath) ? read.get(normalizeRepoPath(projectPath)) : undefined
      return row ? [{ ...StoredChoice.parse(JSON.parse(String(row.data))), path: projectPath }] : []
    })
    const described = await describeProjects(paths, (choice) => this.rememberChoices([choice]), previous, this.keys)
    return described.map((choice) => ProjectChoice.parse(choice))
  }

  // Clients describe only the suggestions they have no project for, so the keys of the others are
  // brought up to date here, for the next ask: suggestions wait for nothing.
  async refreshKeys(): Promise<void> {
    if (this.refreshing) return
    const stale = this.recentChoices().filter((choice) => !choice.worktree && !this.keys.current(choice)).map((choice) => choice.path)
    if (stale.length === 0) return
    this.refreshing = true
    try { await this.describe(stale) }
    finally { this.refreshing = false }
  }

  rememberChoices(choices: readonly KnownChoice[]): void {
    const write = this.db.prepare('INSERT INTO project_choices (path, data) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data')
    for (const choice of choices) write.run(normalizeRepoPath(choice.path), JSON.stringify(choice))
  }

  remember(paths: readonly string[]): void {
    if (paths.length === 0) return
    const upsert = this.db.prepare(
      'INSERT INTO known_repos (path, used_at) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET used_at = excluded.used_at'
    )
    const at = this.now()
    this.db.exec('BEGIN')
    try {
      paths.forEach((projectPath) => upsert.run(normalizeRepoPath(projectPath), at))
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
    // In the background: nothing that remembers a project waits for git. A closed registry ends it.
    void this.settle(paths.map(normalizeRepoPath)).catch(() => {})
  }

  known(): Set<string> {
    return new Set(this.db.prepare('SELECT path FROM known_repos').all().map((row) => z.object({ path: z.string() }).parse(row).path))
  }

  // Offers projects brought in from elsewhere at the time they were last used there, so they do not
  // push the ones in use here off the list; one already known keeps its place.
  adopt(entries: readonly { path: string; usedAt: number }[]): void {
    const insert = this.db.prepare('INSERT INTO known_repos (path, used_at) VALUES (?, ?) ON CONFLICT(path) DO NOTHING')
    for (const entry of entries) insert.run(normalizeRepoPath(entry.path), Math.min(entry.usedAt, this.now()))
    void this.settle(entries.map((entry) => normalizeRepoPath(entry.path))).catch(() => {})
  }

  // Gives each worktree's place to the repository it belongs to, at the time the worktree was last
  // used. A path already known as a project of its own is not inspected again; one that cannot be
  // inspected and was never known as a worktree is left alone. Core runs this as it starts, so it
  // reads no keys: those wait until a client asks.
  async settle(paths: readonly string[] = this.recent()): Promise<void> {
    const cached = this.recentChoices()
    const settled = new Set(cached.filter((choice) => !choice.worktree).map((choice) => choice.path))
    const unknown = paths.filter((projectPath) => !settled.has(projectPath))
    if (unknown.length === 0) return
    const inspected: KnownChoice[] = []
    const described = await describeProjects(unknown, (choice) => inspected.push(choice), cached)
    this.rememberChoices(inspected)
    const copies = described.filter((choice) => choice.worktree)
    if (copies.length === 0) return
    // Git names the repository by its real path; the user may have picked it through a link.
    const listed = new Map<string, string>()
    for (const projectPath of this.recent()) listed.set(await realpath(projectPath).catch(() => projectPath), projectPath)
    for (const choice of copies) this.replace(choice.path, choice.source && (listed.get(choice.source) ?? choice.source))
  }

  private replace(projectPath: string, source: string | null): void {
    this.db.exec('BEGIN')
    try {
      const row = this.db.prepare('DELETE FROM known_repos WHERE path = ? RETURNING used_at').get(projectPath)
      if (row && source) {
        this.db.prepare('INSERT INTO known_repos (path, used_at) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET used_at = max(used_at, excluded.used_at)')
          .run(normalizeRepoPath(source), Number(row.used_at))
      }
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  // Only stops offering it: tasks and conversations that use it keep it.
  forget(projectPath: string): void {
    this.db.prepare('DELETE FROM known_repos WHERE path = ?').run(normalizeRepoPath(projectPath))
  }
}
