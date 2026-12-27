import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MilestoneStore } from './milestone-store'
import { TaskStore } from './task-store'

const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime()
const now = () => at(12, 25)

describe('MilestoneStore', () => {
  let root: string
  let file: string
  let db: DatabaseSync

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-milestones-'))
    file = path.join(root, 'antumi.db')
    new TaskStore(file).close()
    db = new DatabaseSync(file)
  })
  afterEach(() => {
    db.close()
    rmSync(root, { recursive: true, force: true })
  })

  const conversation = (id: string, createdAt: number) => db.prepare(`INSERT INTO conversations
    (id, title, title_locked, agent, workspace_path, managed_workspace, created_at, updated_at) VALUES (?, 't', 0, 'claude', '/p', 0, ?, ?)`).run(id, createdAt, createdAt)
  const imported = (id: string, through: number) => db.prepare(`INSERT INTO session_imports
    (agent, provider_session_id, conversation_id, imported_through, source_modified_at) VALUES ('claude', ?, ?, ?, ?)`).run(id, id, through, through)
  const turn = (id: string, conversationId: string, endedAt: number) => db.prepare(`INSERT INTO chat_turns
    (stage_id, item_id, conversation_id, agent, state, ended_at) VALUES ('s', ?, ?, 'claude', 'completed', ?)`).run(id, conversationId, endedAt)
  const read = (born: number | null) => {
    const store = new MilestoneStore(file, born, now)
    try { return store.read() } finally { store.close() }
  }

  it('starts a new home today, and keeps that date', () => {
    expect(read(null).startedAt).toBe(now())
    conversation('c', at(10, 1))
    expect(read(at(10, 1)).startedAt).toBe(now())
  })

  it('reckons an older home from the earliest thing that happened in it', () => {
    conversation('c', at(10, 15))
    expect(read(at(11, 2)).startedAt).toBe(at(10, 15))
  })

  it('takes the database file where it is older than what is left in it', () => {
    conversation('c', at(10, 15))
    expect(read(at(9, 25)).startedAt).toBe(at(9, 25))
  })

  it('goes by neither imported conversations nor a file with no birth time', () => {
    conversation('old', at(9, 26))
    imported('old', at(9, 27))
    conversation('c', at(10, 15))
    expect(read(0).startedAt).toBe(at(10, 15))
  })

  it('counts only what was done here since', () => {
    conversation('c', at(10, 15))
    conversation('old', at(10, 15))
    imported('old', at(11, 1))
    turn('before', 'gone', at(7, 21))
    turn('elsewhere', 'old', at(10, 20, 4, 50))
    turn('a', 'c', at(10, 20))
    turn('b', 'c', at(10, 20, 13))
    turn('continued', 'old', at(11, 14, 2, 47))
    turn('earlier in the night', 'c', at(11, 16, 0, 30))
    turn('of a deleted one', 'gone', at(11, 17, 23))
    expect(read(at(10, 10))).toEqual({ startedAt: at(10, 10), turns: 5, activeDays: 4, tasksDone: 0, latestNightTurnAt: at(11, 14, 2, 47) })
  })
})
