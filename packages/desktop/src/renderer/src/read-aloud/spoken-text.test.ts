import { describe, expect, it } from 'vitest'
import { MAX_READ_ALOUD_TEXT } from '../../../shared/read-aloud'
import { speechPieces, spokenText } from './spoken-text'

describe('spokenText', () => {
  it('reads the prose and drops its marks', () => {
    expect(spokenText('## 结果\n\n**登录**修好了，见 [说明](https://x.dev/a)。\n\n- 第一条\n- 第二条 ✅')).toBe('结果\n登录修好了，见 说明。\n第一条\n第二条')
  })

  it('numbers an ordered list', () => {
    expect(spokenText('3. 甲\n4. 乙')).toBe('3, 甲\n4, 乙')
  })

  it('names code, tables and formulas instead of reading them', () => {
    expect(spokenText('改好了：\n\n```ts\nconst a = 1\n```\n\n```ts\nconst b = 2\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |')).toBe('改好了：\n代码略\n表格略')
  })

  it('reads a path by its file name, and a bare address as a link', () => {
    expect(spokenText('改了 `src/main/voice/cloud-speech.ts:12`，见 https://x.dev/a/b?c=1 。')).toBe('改了 cloud-speech.ts，见 链接 。')
    expect(spokenText('读写 and/or 3/4 不是路径')).toBe('读写 and/or 3/4 不是路径')
  })

  it('has nothing to say of an empty reply or a picture', () => {
    expect(spokenText('')).toBe('')
    expect(spokenText('![图](a.png)\n\n---')).toBe('')
  })
})

describe('speechPieces', () => {
  it('starts with a short piece and ends each where a sentence does', () => {
    const pieces = speechPieces(`登录超时的问题已经修好了。${'这是后面的一句话，说的是别的事情。'.repeat(20)}`)
    expect(pieces[0]).toBe('登录超时的问题已经修好了。')
    expect(pieces.length).toBeGreaterThan(2)
    for (const piece of pieces) expect(piece).toMatch(/。$/)
  })

  it('lets a piece grow only a little past the one before it, so the next is made in time', () => {
    const pieces = speechPieces('这是短句子。'.repeat(150))
    pieces.slice(1).forEach((piece, index) => expect(piece.length).toBeLessThanOrEqual(Math.max(40, (pieces[index]?.length ?? 0) * 1.3)))
    expect(Math.max(...pieces.map((piece) => piece.length))).toBeGreaterThan(100)
  })

  it('starts with the first clause for a voice that keeps up', () => {
    const text = '登录超时的问题修好了，原因是两个请求同时刷新登录状态，后到的把先到的覆盖了。三个测试全部通过。'
    expect(speechPieces(text, true)[0]).toBe('登录超时的问题修好了，')
    expect(speechPieces(text, true).join('')).toBe(text)
    expect(speechPieces('好的，改完了。', true)).toEqual(['好的，改完了。'])
  })

  it('stops a heading or an item that has no stop of its own', () => {
    expect(speechPieces('结果\n第一条')).toEqual(['结果。第一条。'])
    expect(speechPieces('Done\nAll tests pass')).toEqual(['Done. All tests pass.'])
  })

  it('does not split a version, a file name or a closing quote', () => {
    expect(speechPieces('升到 0.23.4 了，改了 a.ts。')).toEqual(['升到 0.23.4 了，改了 a.ts。'])
    expect(speechPieces('他说「好了。」然后走了。')).toEqual(['他说「好了。」然后走了。'])
  })

  it('cuts text without stops, losing none of it', () => {
    const text = '字'.repeat(1300)
    const pieces = speechPieces(text)
    expect(pieces.join('').replace(/。/g, '')).toBe(text)
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(MAX_READ_ALOUD_TEXT)
  })

  it('has no pieces for nothing', () => { expect(speechPieces('')).toEqual([]) })
})
