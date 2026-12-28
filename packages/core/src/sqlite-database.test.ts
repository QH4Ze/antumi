import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { openDatabase } from './sqlite-database'

it('uses WAL without waiting on locks or changing SQLite defaults', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'antumi-sqlite-'))
  const file = path.join(dir, 'test.db')
  const db = openDatabase(file)
  const other = new DatabaseSync(file)
  try {
    expect(db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal')
    expect(db.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(0)
    for (const pragma of ['synchronous', 'temp_store', 'foreign_keys']) {
      const sql = `PRAGMA ${pragma}`
      expect(db.prepare(sql).get()).toEqual(other.prepare(sql).get())
    }
    other.exec('BEGIN IMMEDIATE')
    expect(() => db.exec('BEGIN IMMEDIATE')).toThrow(/locked/)
  } finally {
    other.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('preserves explicit lock waits', () => {
  const db = openDatabase(':memory:', { busyTimeoutMs: 5_000 })
  try {
    expect(db.prepare('PRAGMA busy_timeout').get()?.timeout).toBe(5_000)
  } finally {
    db.close()
  }
})

it('closes the connection and propagates the error when WAL setup fails', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'antumi-sqlite-'))
  const file = path.join(dir, 'corrupt.db')
  const close = vi.spyOn(DatabaseSync.prototype, 'close')
  try {
    writeFileSync(file, 'not a SQLite database'.repeat(10))
    expect(() => openDatabase(file)).toThrow(/not a database/i)
    expect(close).toHaveBeenCalledTimes(1)
  } finally {
    close.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
})
