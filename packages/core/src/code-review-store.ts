import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { CodeReviewDraftComment, CodeReviewSide, CodeReviewSummary, PullRequestRepo } from '@antumi/protocol'

const PinRow = z.object({
  pr_key: z.string(),
  repo_json: z.string(),
  number: z.number().int().positive(),
  summary_json: z.string(),
  pinned_at: z.number()
})

const DraftRow = z.object({
  id: z.string().uuid(),
  pr_key: z.string(),
  path: z.string(),
  side: CodeReviewSide,
  line: z.number().int().positive(),
  start_line: z.number().int().positive().nullable(),
  start_side: CodeReviewSide.nullable(),
  body: z.string(),
  source: z.enum(['user', 'ai']),
  created_at: z.number(),
  updated_at: z.number()
})

const ChatRow = z.object({
  pr_key: z.string(),
  conversation_id: z.string().uuid(),
  head_sha: z.string(),
  updated_at: z.number()
})

export type PinnedCodeReview = {
  key: string
  repo: PullRequestRepo
  number: number
  summary: CodeReviewSummary
  pinnedAt: number
}

export type CodeReviewChatBinding = {
  prKey: string
  conversationId: string
  headSha: string
  updatedAt: number
}

export class CodeReviewStore {
  private readonly db: DatabaseSync

  constructor(file: string, private readonly now: () => number = Date.now) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000')
  }

  close(): void { this.db.close() }

  listPins(): PinnedCodeReview[] {
    return this.db.prepare('SELECT pr_key, repo_json, number, summary_json, pinned_at FROM code_review_pins ORDER BY pinned_at DESC').all()
      .flatMap((raw) => {
        const row = PinRow.safeParse(raw)
        if (!row.success) return []
        try {
          const repo = PullRequestRepo.parse(JSON.parse(row.data.repo_json))
          const summary = CodeReviewSummary.parse(JSON.parse(row.data.summary_json))
          return [{ key: row.data.pr_key, repo, number: row.data.number, summary, pinnedAt: row.data.pinned_at }]
        } catch {
          return []
        }
      })
  }

  getPin(prKey: string): PinnedCodeReview | null {
    return this.listPins().find((pin) => pin.key === prKey) ?? null
  }

  setPin(prKey: string, summary: CodeReviewSummary): PinnedCodeReview {
    const pinnedAt = this.now()
    const normalized: CodeReviewSummary = { ...summary, key: prKey, pinned: true, pinnedAt }
    this.db.prepare(
      `INSERT INTO code_review_pins(pr_key, repo_json, number, summary_json, pinned_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(pr_key) DO UPDATE SET summary_json = excluded.summary_json, pinned_at = excluded.pinned_at`
    ).run(prKey, JSON.stringify(normalized.repo), normalized.number, JSON.stringify(normalized), pinnedAt)
    return { key: prKey, repo: normalized.repo, number: normalized.number, summary: normalized, pinnedAt }
  }

  updatePinSummary(prKey: string, summary: CodeReviewSummary): void {
    const existing = this.getPin(prKey)
    if (!existing) return
    const updated: CodeReviewSummary = { ...summary, key: prKey, pinned: true, pinnedAt: existing.pinnedAt }
    this.db.prepare('UPDATE code_review_pins SET summary_json = ? WHERE pr_key = ?').run(JSON.stringify(updated), prKey)
  }

  removePin(prKey: string): void {
    this.db.prepare('DELETE FROM code_review_pins WHERE pr_key = ?').run(prKey)
  }

  listDrafts(prKey: string): CodeReviewDraftComment[] {
    return this.db.prepare('SELECT id, pr_key, path, side, line, start_line, start_side, body, source, created_at, updated_at FROM code_review_drafts WHERE pr_key = ? ORDER BY created_at ASC').all(prKey)
      .map((raw) => {
        const row = DraftRow.parse(raw)
        return {
          id: row.id,
          prKey: row.pr_key,
          path: row.path,
          side: row.side,
          line: row.line,
          startLine: row.start_line,
          startSide: row.start_side,
          body: row.body,
          source: row.source,
          createdAt: row.created_at,
          updatedAt: row.updated_at
        }
      })
  }

  upsertDraft(fields: {
    id?: string
    prKey: string
    path: string
    side: CodeReviewSide
    line: number
    startLine?: number | null
    startSide?: CodeReviewSide | null
    body: string
    source?: 'user' | 'ai'
  }): CodeReviewDraftComment {
    const now = this.now()
    const id = fields.id ?? randomUUID()
    const existing = this.listDrafts(fields.prKey).find((draft) => draft.id === id)
    const createdAt = existing?.createdAt ?? now
    const source = fields.source ?? existing?.source ?? 'user'
    const startLine = fields.startLine ?? null
    const startSide = startLine ? (fields.startSide ?? fields.side) : null
    this.db.prepare(
      `INSERT INTO code_review_drafts(id, pr_key, path, side, line, start_line, start_side, body, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET path = excluded.path, side = excluded.side, line = excluded.line, start_line = excluded.start_line, start_side = excluded.start_side, body = excluded.body, source = excluded.source, updated_at = excluded.updated_at`
    ).run(id, fields.prKey, fields.path, fields.side, fields.line, startLine, startSide, fields.body, source, createdAt, now)
    return {
      id,
      prKey: fields.prKey,
      path: fields.path,
      side: fields.side,
      line: fields.line,
      startLine,
      startSide,
      body: fields.body,
      source,
      createdAt,
      updatedAt: now
    }
  }

  deleteDraft(prKey: string, id: string): void {
    this.db.prepare('DELETE FROM code_review_drafts WHERE pr_key = ? AND id = ?').run(prKey, id)
  }

  deleteDrafts(prKey: string, ids: readonly string[]): void {
    if (ids.length === 0) return
    const del = this.db.prepare('DELETE FROM code_review_drafts WHERE pr_key = ? AND id = ?')
    for (const id of ids) del.run(prKey, id)
  }

  getChat(prKey: string): CodeReviewChatBinding | null {
    const raw = this.db.prepare('SELECT pr_key, conversation_id, head_sha, updated_at FROM code_review_chats WHERE pr_key = ?').get(prKey)
    if (!raw) return null
    const row = ChatRow.parse(raw)
    return { prKey: row.pr_key, conversationId: row.conversation_id, headSha: row.head_sha, updatedAt: row.updated_at }
  }

  setChat(prKey: string, conversationId: string, headSha: string): CodeReviewChatBinding {
    const updatedAt = this.now()
    this.db.prepare(
      `INSERT INTO code_review_chats(pr_key, conversation_id, head_sha, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(pr_key) DO UPDATE SET conversation_id = excluded.conversation_id, head_sha = excluded.head_sha, updated_at = excluded.updated_at`
    ).run(prKey, conversationId, headSha, updatedAt)
    return { prKey, conversationId, headSha, updatedAt }
  }

  deleteChatByConversation(conversationId: string): void {
    this.db.prepare('DELETE FROM code_review_chats WHERE conversation_id = ?').run(conversationId)
  }
}
