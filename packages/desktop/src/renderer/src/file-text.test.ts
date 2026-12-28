import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_FILE_PREVIEW_BYTES, MAX_FILE_VIEW_BYTES, type FileBytes, type FileRead } from '@antumi/protocol'
import { ConversationFiles } from '../../../../core/src/conversation-files'
import { MARKDOWN_START_CHARS, markdownPreviewText, markdownStart, previewsStartOnly, readFileText, showsPreview } from './file-text'

let dir: string
let calls: string[]
beforeEach(async () => { dir = await mkdtemp(path.join(tmpdir(), 'antumi-file-text-')); calls = [] })
afterEach(() => rm(dir, { recursive: true, force: true }))

type Params = { path: string; offset: number; length: number }
const files = new ConversationFiles(() => { throw new Error('no conversation') })
function core(features = ['file-bytes']): Parameters<typeof readFileText>[0] {
  const call = (method: string, { path: file, offset, length }: Params): Promise<FileRead | FileBytes> => {
    calls.push(method)
    return method === 'files.read' ? files.read({ roots: [dir] }, file) : files.readBytes({ roots: [dir] }, file, offset, length)
  }
  return Object.assign(Object.create(null), { features, call })
}
const write = async (name: string, data: string | Buffer) => {
  const file = path.join(dir, name)
  await writeFile(file, data)
  return file
}
const read = (file: string, options?: Parameters<typeof readFileText>[3], features?: string[]) => readFileText(core(features), { conversationId: null, roots: [dir] }, file, options)

describe('reading a file as text', () => {
  it('takes one the editor takes in one call', async () => {
    const file = await write('a.txt', 'hello')
    expect(await read(file)).toMatchObject({ kind: 'text', text: 'hello', size: 5, largeSize: null })
    expect(calls).toEqual(['files.read'])
  })

  it('joins a large one from pieces, without breaking a character across them', async () => {
    const text = '页面'.repeat(MAX_FILE_PREVIEW_BYTES / 4)
    const found = await read(await write('a.md', text))
    expect(found).toMatchObject({ kind: 'text', largeSize: Buffer.byteLength(text) })
    expect(found?.kind === 'text' && found.text === text).toBe(true)
  })

  it('does not read a large one again while it is unchanged', async () => {
    const file = await write('a.txt', 'a'.repeat(MAX_FILE_PREVIEW_BYTES + 1))
    const shown = await read(file)
    calls = []
    expect(await read(file, { shown })).toBe(shown)
    expect(calls).toEqual(['files.read', 'files.readBytes'])
    await writeFile(file, 'b'.repeat(MAX_FILE_PREVIEW_BYTES + 2))
    expect(await read(file, { shown })).toMatchObject({ kind: 'text', largeSize: MAX_FILE_PREVIEW_BYTES + 2 })
  })

  it('tells a large binary by its start', async () => {
    const file = await write('a.bin', Buffer.alloc(MAX_FILE_PREVIEW_BYTES * 3))
    expect(await read(file)).toEqual({ kind: 'unavailable', reason: 'binary' })
    expect(calls).toEqual(['files.read', 'files.readBytes'])
  })

  it('refuses text that is not UTF-8 or past the limit, saying how large it is', async () => {
    expect(await read(await write('a.txt', Buffer.alloc(MAX_FILE_PREVIEW_BYTES + 1, 0xff)))).toEqual({ kind: 'unavailable', reason: 'binary' })
    expect(await read(await write('b.txt', 'a'.repeat(MAX_FILE_VIEW_BYTES + 1)))).toEqual({ kind: 'unavailable', reason: 'too-large', size: MAX_FILE_VIEW_BYTES + 1 })
  })

  it('leaves a large one to a viewer, and to an older core that has no pieces', async () => {
    const file = await write('a.csv', 'a'.repeat(MAX_FILE_PREVIEW_BYTES + 1))
    expect(await read(file, { viewed: true })).toEqual({ kind: 'unavailable', reason: 'too-large' })
    expect(await read(file, {}, [])).toEqual({ kind: 'unavailable', reason: 'too-large' })
    expect(calls).toEqual(['files.read', 'files.read'])
  })
})

describe('which side of a file shows', () => {
  it('opens long Markdown as source until its preview is asked for', () => {
    const long = 'a'.repeat(MARKDOWN_START_CHARS + 1)
    expect(previewsStartOnly('/repo/a.md', long)).toBe(true)
    expect(previewsStartOnly('/repo/a.md', long.slice(1))).toBe(false)
    expect(previewsStartOnly('/repo/a.svg', long)).toBe(false)
    expect(showsPreview({ preview: true }, false)).toBe(true)
    expect(showsPreview({ preview: true }, true)).toBe(false)
    expect(showsPreview({ preview: true, largePreview: true }, true)).toBe(true)
    expect(showsPreview({ preview: false, largePreview: true }, true)).toBe(false)
  })
})

describe('the start of a large Markdown text', () => {
  it('ends between blocks, or between lines when there is one block, or anywhere in one line', () => {
    const block = `${'a'.repeat(99)}\n\n`
    expect(markdownStart(block.repeat(3000))).toMatch(/a$/)
    expect(markdownStart(block.repeat(3000)).length % block.length).toBe(99)
    expect(markdownStart(`${'a'.repeat(98)}\n`.repeat(3000))).toMatch(/\n$/)
    expect(markdownStart('a'.repeat(300_000))).toHaveLength(MARKDOWN_START_CHARS)
    expect(markdownStart('short')).toBe('short')
  })

  it('applies the same preview length cap to unsaved long Markdown drafts as saved files', () => {
    const huge = `${'a'.repeat(99)}\n\n`.repeat(12_000)
    const saved = markdownPreviewText('/repo/a.md', huge, true)
    const unsavedDraft = markdownPreviewText('/repo/a.md', huge, false)
    expect(unsavedDraft).toEqual(saved)
    expect(unsavedDraft.truncated).toBe(true)
    expect(unsavedDraft.text.length).toBeLessThanOrEqual(MARKDOWN_START_CHARS)
    expect(markdownPreviewText('/repo/a.md', 'short draft', false)).toEqual({ text: 'short draft', truncated: false })
  })
})
