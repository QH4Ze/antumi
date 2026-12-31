import { describe, expect, it } from 'vitest'
import { marked } from 'marked'
import { replyImagePath as protocolPath } from '@antumi/protocol'
import { inline, parseMarkdown, plainText } from '../entry/src/main/ets/model/markdown'
import { blockImages, itemImages, replyImagePath } from '../entry/src/main/ets/model/reply-images'

// Core shows a picture only where marked finds the same destination in the reply.
function markedImages(text: string): string[] {
  const found: string[] = []
  marked.walkTokens(marked.lexer(text), (token) => {
    if ((token.type === 'link' || token.type === 'image') && protocolPath(token.href) !== null) found.push(token.href)
  })
  return found
}
const ourImages = (text: string) => parseMarkdown(text).flatMap((block) => [...block.items.flatMap(itemImages), ...blockImages(block)])

describe('the local pictures a reply shows on HarmonyOS', () => {
  it('reads a destination as protocol does', () => {
    for (const href of [
      'file:///C:/brain/a%20b.png', 'file:///work/x.JPG', 'C:\\shots\\x.jpeg', './%E5%9B%BE.gif', 'a%2520b.webp', 'https://example.org/a.png',
      'file://host/share/a.png', 'file:////host/share/a.png', '%5C%5Chost/a.png', 'data:image/png;base64,x.png', 'abc%00.png', 'file.txt:other.png',
      'foo.svg', 'bad%a.png', 'a.png?b.png', '/tmp/a.png'
    ]) expect(replyImagePath(href), href).toBe(protocolPath(href))
  })

  it('finds the destinations marked finds, written the same', () => {
    for (const text of [
      '[a](a.jpg)', '![a](a.jpg)', '![](a.jpg)', '[](a.jpg)', '**[a](a.jpg)**', '# 见 [a](a.jpg)', '> [a](a.jpg)', '> - [a](a.jpg)', '[a](<my shots/a b.png>)',
      '[a](a(1).png)', '[a](a(1).png "title")', "![a]( a.png 'title' )", '[a](C:\\shots\\x.png)', '[a](a\\_b.png)', '[a](shots/手机%201.png)',
      '| A |\n|---|\n| ![B](a.jpg) |', '1. [a](a.jpg)\n   - ![b](b.gif)\n\n正文 [c](c.webp)', '`[a](a.jpg)`', '```\n[a](a.jpg)\n```',
      '[a](a.md) ![b](https://example.org/b.png)', '[a](a b.png)'
    ]) expect(ourImages(text), text).toEqual(markedImages(text))
  })

  it('puts each under its own item, a file named twice once', () => {
    const [list] = parseMarkdown('- 前 [图](a.png) 和 **[图](a.png)**，[又一次](a%2e.png)\n- 后 ![界面](b.png)\n- 无')
    expect(list!.items.map(itemImages)).toEqual([['a.png', 'a%2e.png'], ['b.png'], []])
    expect(blockImages(list!)).toEqual([])
    expect(list!.items.map((item) => plainText(item.runs))).toEqual(['前 图 和 图，又一次', '后 [界面]', '无'])
    expect(plainText(inline('![](a.png)'))).toBe('')
  })

  it('reads a destination that never closes in no time', () => {
    const started = performance.now()
    for (const part of ['\\a', '(', '(a', '<a']) inline('[a](' + part.repeat(5_000))
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})
