import { DatabaseSync } from 'node:sqlite'

export function openDatabase(file: string, options: { busyTimeoutMs?: number } = {}): DatabaseSync {
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = WAL')
    // Most stores retry asynchronously; waiting here blocks the core event loop.
    if (options.busyTimeoutMs !== undefined) {
      db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(options.busyTimeoutMs))}`)
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
