import { DatabaseSync } from 'node:sqlite'
import { KEPT_RUN_NOTES, RoutineRunNote, routineRunsNote, runNotesThatFit } from '@antumi/protocol'

type Row = { note: RoutineRunNote; stageId: string | null; toldRef: string | null }

// The results of routines' runs put into agents' home conversations (routine-run-note.ts): where
// each one's notice is, and the message that told the agent of it, kept so a restart of core
// neither loses one nor tells it twice.
export class HomeRunNotes {
  private readonly db: DatabaseSync

  // place: shows the notice in the conversation as it stands, and says in which stage; null where it
  // has none to show it in yet, its agent never started.
  // ranIn: the conversation the run had, which the home's agent is now told the result of.
  constructor(file: string, private readonly place: (conversationId: string, note: RoutineRunNote) => string | null, private readonly toldOf: (conversationId: string, ranIn: string) => void = () => {}, private readonly now: () => number = Date.now) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON')
  }

  close(): void { this.db.close() }

  // Once for a run, however often it is said.
  add(conversationId: string, note: RoutineRunNote): void {
    if (note.conversationId) this.toldOf(conversationId, note.conversationId)
    this.db.prepare('INSERT OR IGNORE INTO home_run_notes (run_id, conversation_id, note) VALUES (?, ?, ?)').run(note.runId, conversationId, JSON.stringify(note))
    this.db.prepare(`DELETE FROM home_run_notes WHERE conversation_id = ? AND rowid NOT IN
      (SELECT rowid FROM home_run_notes WHERE conversation_id = ? ORDER BY rowid DESC LIMIT ?)`).run(conversationId, conversationId, KEPT_RUN_NOTES)
    this.show(conversationId)
  }

  // What the next message says ahead of itself; null with nothing new.
  unread(conversationId: string): { note: string; told(ref: string): void } | null {
    this.show(conversationId)
    const notes = this.rows(conversationId).filter((row) => row.toldRef === null).map((row) => row.note)
    if (notes.length === 0) return null
    return { note: routineRunsNote(notes), told: (ref) => notes.forEach((note) => this.setTold(note.runId, ref)) }
  }

  // Messages taken back before they went: what they were to tell goes with the next.
  untold(conversationId: string, refs: readonly string[]): void {
    for (const row of this.rows(conversationId)) if (row.toldRef !== null && refs.includes(row.toldRef)) this.setTold(row.note.runId, null)
  }

  // The agent's context was cut, and what messages told it may be gone: the latest are told again.
  // waiting: the messages still to go, which say theirs yet.
  cut(conversationId: string, waiting: readonly string[]): void {
    const rows = this.rows(conversationId)
    const latest = new Set(runNotesThatFit(rows.map((row) => row.note)).map((note) => note.runId))
    for (const row of rows) if (row.toldRef !== null && latest.has(row.note.runId) && !waiting.includes(row.toldRef)) this.setTold(row.note.runId, null)
  }

  // The chat was taken back to before `at`, and the notices shown in that stage since went with it.
  takenBack(conversationId: string, stageId: string, at: number): void {
    this.db.prepare('UPDATE home_run_notes SET stage_id = NULL WHERE conversation_id = ? AND stage_id = ? AND shown_at >= ?').run(conversationId, stageId, at)
  }

  private show(conversationId: string): void {
    for (const { note, stageId } of this.rows(conversationId)) {
      if (stageId !== null) continue
      const at = this.now()
      const placed = this.place(conversationId, note)
      if (placed === null) return
      this.db.prepare('UPDATE home_run_notes SET stage_id = ?, shown_at = ? WHERE run_id = ?').run(placed, at, note.runId)
    }
  }

  private setTold(runId: string, ref: string | null): void {
    this.db.prepare('UPDATE home_run_notes SET told_ref = ? WHERE run_id = ?').run(ref, runId)
  }

  private rows(conversationId: string): Row[] {
    return this.db.prepare('SELECT note, stage_id AS stageId, told_ref AS toldRef FROM home_run_notes WHERE conversation_id = ? ORDER BY rowid').all(conversationId)
      .map((row) => ({ note: RoutineRunNote.parse(JSON.parse(String(row.note))), stageId: row.stageId === null ? null : String(row.stageId), toldRef: row.toldRef === null ? null : String(row.toldRef) }))
  }
}
