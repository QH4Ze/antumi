import { describe, expect, it } from 'vitest'
import { laidOutAsMarkdown, withoutBom } from '../entry/src/main/ets/model/document-layout'

describe('text files a phone opens', () => {
  it('lays out Markdown, and leaves anything else or a very long one as written', () => {
    expect(laidOutAsMarkdown('/p/notes.md', '# a')).toBe(true)
    expect(laidOutAsMarkdown('C:\\p\\NOTES.MARKDOWN', '# a')).toBe(true)
    expect(laidOutAsMarkdown('notes.txt', '# a')).toBe(false)
    expect(laidOutAsMarkdown('notes.md', 'a'.repeat(40001))).toBe(false)
  })

  it('drops the byte order mark', () => {
    expect(withoutBom('\uFEFF# a')).toBe('# a')
    expect(withoutBom('# a')).toBe('# a')
  })
})
