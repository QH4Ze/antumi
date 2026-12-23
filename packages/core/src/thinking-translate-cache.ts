import { DatabaseSync } from 'node:sqlite'
import type { ThinkingTranslateKind, TranslateLanguage } from '@antumi/protocol'

const MAX_CACHE_ROWS = 5000
const EVICT_BATCH = 500

export class ThinkingTranslateCache {
  private readonly db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA busy_timeout = 5000')
    this.db.exec(`CREATE TABLE IF NOT EXISTS thinking_translations (
      cache_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      target_lang TEXT NOT NULL,
      translated TEXT NOT NULL,
      model TEXT,
      created_at INTEGER NOT NULL,
      last_used_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS thinking_translations_used ON thinking_translations(last_used_at);`)
  }

  get(cacheKey: string): { translated: string; model: string | null } | null {
    const row = this.db
      .prepare('SELECT translated, model FROM thinking_translations WHERE cache_key = ?')
      .get(cacheKey)
    if (!row || typeof row.translated !== 'string') return null
    this.db.prepare('UPDATE thinking_translations SET last_used_at = ? WHERE cache_key = ?').run(Date.now(), cacheKey)
    return { translated: row.translated, model: typeof row.model === 'string' ? row.model : null }
  }

  set(cacheKey: string, kind: ThinkingTranslateKind, targetLang: TranslateLanguage, translated: string, model: string | null): void {
    const now = Date.now()
    this.db
      .prepare(`INSERT INTO thinking_translations (cache_key, kind, target_lang, translated, model, created_at, last_used_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET translated = excluded.translated, model = excluded.model, last_used_at = excluded.last_used_at`)
      .run(cacheKey, kind, targetLang, translated, model, now, now)
    if (this.count() > MAX_CACHE_ROWS) {
      this.db
        .prepare('DELETE FROM thinking_translations WHERE cache_key IN (SELECT cache_key FROM thinking_translations ORDER BY last_used_at ASC LIMIT ?)')
        .run(EVICT_BATCH)
    }
  }

  count(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS total FROM thinking_translations').get()
    return Number(row?.total ?? 0)
  }

  clear(): number {
    this.db.exec('DELETE FROM thinking_translations')
    return 0
  }

  close(): void {
    this.db.close()
  }
}
