import { DatabaseSync } from 'node:sqlite'

const DEFAULT_BUSY_TIMEOUT_MS = 5_000

export type OpenDatabaseOptions = {
  foreignKeys?: boolean
  busyTimeoutMs?: number
}

// Opens Antumi's SQLite database with consistent WAL, NORMAL sync, memory temp store, and busy
// timeout pragmas so concurrent store connections avoid SQLITE_BUSY and redundant fsync stalls.
export function openDatabase(file: string, options: OpenDatabaseOptions = {}): DatabaseSync {
  const db = new DatabaseSync(file)
  const busyTimeout = Math.max(0, Math.trunc(options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS))
  db.exec(`PRAGMA busy_timeout = ${busyTimeout}`)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec('PRAGMA temp_store = MEMORY')
  if (options.foreignKeys) db.exec('PRAGMA foreign_keys = ON')
  return db
}
