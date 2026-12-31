import { useEffect, useMemo, useState } from 'react'
import { diffRows, type DiffRow } from './unified-diff'

export type DiffToken = { text: string; className?: string }
export type HighlightedDiffRow = DiffRow & { tokens?: DiffToken[] }

type HighlightRuntime = {
  LanguageDescription: typeof import('@codemirror/language').LanguageDescription
  languages: typeof import('@codemirror/language-data').languages
  highlightTree: typeof import('@lezer/highlight').highlightTree
  highlighter: ReturnType<typeof import('@lezer/highlight').tagHighlighter>
}

// Reuse the reply's token classes and the editor's language registry; grammars and runtime load on demand.
let highlightRuntime: Promise<HighlightRuntime> | null = null
function loadHighlightRuntime(): Promise<HighlightRuntime> {
  return highlightRuntime ??= Promise.all([
    import('@codemirror/language'),
    import('@codemirror/language-data'),
    import('@lezer/highlight')
  ]).then(([{ LanguageDescription }, { languages }, { highlightTree, tagHighlighter, tags }]) => ({
    LanguageDescription,
    languages,
    highlightTree,
    highlighter: tagHighlighter([
      { tag: tags.keyword, class: 'hljs-keyword' },
      { tag: [tags.string, tags.regexp], class: 'hljs-string' },
      { tag: [tags.number, tags.bool, tags.null], class: 'hljs-number' },
      { tag: tags.comment, class: 'hljs-comment' },
      { tag: [tags.function(tags.variableName), tags.heading], class: 'hljs-title' },
      { tag: [tags.typeName, tags.className], class: 'hljs-type' },
      { tag: [tags.variableName, tags.propertyName, tags.attributeName], class: 'hljs-variable' }
    ])
  }))
}

export async function highlightDiff(rows: readonly DiffRow[], path: string): Promise<readonly HighlightedDiffRow[]> {
  // Minified files and very large patches stay readable without blocking on their grammar.
  if (rows.reduce((size, row) => size + row.text.length + 1, 0) > 256 * 1024 || rows.some((row) => row.text.length > 16 * 1024)) return rows
  const { LanguageDescription, languages, highlightTree, highlighter } = await loadHighlightRuntime()
  const name = path.split(/[\\/]/).at(-1) ?? path
  const description = LanguageDescription.matchFilename(languages, name) ?? LanguageDescription.matchFilename(languages, name.toLowerCase())
  if (!description) return rows
  const support = await description.load()
  const result: HighlightedDiffRow[] = rows.map((row) => ({ ...row }))
  const hunks = new Map<number, HighlightedDiffRow[]>()
  let fragment = -1
  for (const row of result) {
    // Tool edits also carry fragments with no line counts; their numbers must stay unknown.
    if (row.hunk === null) {
      if (row.kind === 'diff-hunk' || row.text.startsWith('diff ')) { fragment--; continue }
      if (row.kind !== 'diff-add' && row.kind !== 'diff-del' && !row.text.startsWith(' ')) continue
    }
    const key = row.hunk ?? fragment
    const hunk = hunks.get(key) ?? []
    hunk.push(row)
    hunks.set(key, hunk)
  }
  for (const hunk of hunks.values()) {
    // Parse the old and new sides separately, so an added comment cannot colour removed code.
    for (const side of ['oldLine', 'newLine'] as const) {
      const sideRows = hunk.filter((row) => row.hunk === null ? row.kind !== (side === 'oldLine' ? 'diff-add' : 'diff-del') : row[side] !== null)
      if (sideRows.length === 0) continue
      const code = sideRows.map((row) => row.text.slice(1)).join('\n')
      const ranges: { from: number; to: number; className: string }[] = []
      highlightTree(support.language.parser.parse(code), highlighter, (from, to, className) => ranges.push({ from, to, className }))
      let offset = 0
      let rangeIndex = 0
      for (const row of sideRows) {
        const text = row.text.slice(1)
        const end = offset + text.length
        const tokens: DiffToken[] = [{ text: row.text.slice(0, 1) }]
        let cursor = offset
        while (true) {
          const range = ranges[rangeIndex]
          if (!range || range.to > offset) break
          rangeIndex++
        }
        for (let at = rangeIndex; at < ranges.length; at++) {
          const range = ranges[at]
          if (!range || range.from >= end) break
          const from = Math.max(offset, range.from)
          const to = Math.min(end, range.to)
          if (from > cursor) tokens.push({ text: code.slice(cursor, from) })
          if (to > from) tokens.push({ text: code.slice(from, to), className: range.className })
          cursor = to
        }
        if (cursor < end) tokens.push({ text: code.slice(cursor, end) })
        row.tokens = tokens
        offset = end + 1
      }
    }
  }
  return result
}

// Colouring a long diff takes tens of milliseconds, so the ones shown last are kept. Bounded by their
// text, not their number: coloured rows weigh some fifteen times the patch they come from.
export const MAX_CACHED_CHARS = 1024 * 1024
const highlightCache = new Map<string, readonly HighlightedDiffRow[]>()
let cachedChars = 0

const cacheKey = (patch: string, path: string): string => `${path}\0${patch}`

function forget(key: string): void {
  if (highlightCache.delete(key)) cachedChars -= key.length
}

function keep(key: string, rows: readonly HighlightedDiffRow[]): void {
  forget(key)
  highlightCache.set(key, rows)
  cachedChars += key.length
  for (const oldest of highlightCache.keys()) {
    if (cachedChars <= MAX_CACHED_CHARS) break
    forget(oldest)
  }
}

function recall(patch: string, path: string): readonly HighlightedDiffRow[] | undefined {
  const key = cacheKey(patch, path)
  const rows = highlightCache.get(key)
  if (rows) keep(key, rows)
  return rows
}

export function clearDiffHighlightCache(): void {
  highlightCache.clear()
  cachedChars = 0
}

export async function cachedHighlightDiff(patch: string, path: string, rows: readonly DiffRow[] = diffRows(patch)): Promise<readonly HighlightedDiffRow[]> {
  const kept = recall(patch, path)
  if (kept) return kept
  const result = await highlightDiff(rows, path)
  if (result !== rows) keep(cacheKey(patch, path), result)
  return result
}

export function useDiffHighlight(patch: string, path: string): readonly HighlightedDiffRow[] {
  // Held here for as long as the diff is shown, whatever the cache lets go of meanwhile.
  const kept = useMemo(() => recall(patch, path), [patch, path])
  const rows = useMemo(() => kept ?? diffRows(patch), [kept, patch])
  const [highlighted, setHighlighted] = useState<{ rows: readonly HighlightedDiffRow[]; source: readonly DiffRow[]; path: string } | null>(null)
  useEffect(() => {
    if (kept) return
    let current = true
    void cachedHighlightDiff(patch, path, rows).then((highlighted) => {
      // Plain patches already show these rows; there is no second pass to draw.
      if (current) setHighlighted(highlighted === rows ? null : { rows: highlighted, source: rows, path })
    }).catch(() => {})
    return () => { current = false }
  }, [kept, patch, rows, path])
  return highlighted?.source === rows && highlighted.path === path ? highlighted.rows : rows
}
