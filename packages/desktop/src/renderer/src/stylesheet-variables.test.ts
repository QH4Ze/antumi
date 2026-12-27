import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('.', import.meta.url))
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(css|tsx?)$/.test(file) && !/\.test\.tsx?$/.test(file))
const read = (file: string) => readFileSync(root + file, 'utf8')
// The runtime of a generated page gets its colours from visualization-document.ts, under names it builds.
const sheets = files.filter((file) => file.endsWith('.css') && !file.endsWith('visualization-runtime.css'))

describe('the custom properties the stylesheets read', () => {
  // A misspelt one drops its whole declaration without a word: a missing line, the wrong font.
  it('are each set by a stylesheet or a script', () => {
    const set = new Set<string>()
    const built: string[] = []
    for (const file of files) {
      const source = read(file)
      for (const match of source.matchAll(file.endsWith('.css') ? /(?:@property\s+)?(--[\w-]+)\s*[:{]/g : /['"`](--[\w-]+)['"`]/g)) set.add(match[1] ?? '')
      for (const match of source.matchAll(/`(--[\w-]+-)\$\{/g)) built.push(match[1] ?? '')
    }
    const missing = sheets.flatMap((file) => [...read(file).matchAll(/var\((--[\w-]+)\s*\)/g)]
      .map((match) => match[1] ?? '')
      .filter((name) => !set.has(name) && !built.some((prefix) => name.startsWith(prefix)))
      .map((name) => `${file}: ${name}`))
    expect(missing).toEqual([])
  })
})
