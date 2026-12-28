import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from './sqlite-database'

describe('openDatabase', () => {
  const dirs: string[] = []

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('configures WAL, NORMAL synchronous, memory temp_store, busy_timeout, and optional foreign_keys', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'antumi-sqlite-'))
    dirs.push(dir)
    const file = path.join(dir, 'test.db')
    const db = openDatabase(file, { foreignKeys: true })
    try {
      expect(String(db.prepare('PRAGMA journal_mode').get()?.journal_mode).toLowerCase()).toBe('wal')
      expect(Number(db.prepare('PRAGMA synchronous').get()?.synchronous)).toBe(1)
      expect(Number(db.prepare('PRAGMA busy_timeout').get()?.timeout)).toBe(5000)
      expect(Number(db.prepare('PRAGMA temp_store').get()?.temp_store)).toBe(2)
      expect(Number(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys)).toBe(1)
    } finally {
      db.close()
    }
  })
})
