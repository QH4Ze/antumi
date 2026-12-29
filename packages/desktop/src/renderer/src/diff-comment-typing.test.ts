import { container, elements, handler } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { readQuotes, setQuotes } from './chat-quotes'
import * as code from './components/DiffCode'
import { CommentableDiff } from './components/DiffComments'
import { diffCommentDraft, saveDiffCommentDraft } from './diff-comment-drafts'

it.each([false, true])('keeps typing local to the comment and carries it across a new range and layout (split: %s)', async (split) => {
  const page = container()
  const root = createRoot(page.element)
  const props = { patch: '@@ -0,0 +1,2 @@\n+first\n+second', path: 'f.txt', conversationId: 'chat', diffKey: 'file' }
  const draw = (split: boolean) => act(async () => { root.render(createElement(CommentableDiff, { ...props, split })) })
  const field = () => elements(page.node, (el) => el.tagName === 'INPUT')[0]!
  const choose = (index: number, shiftKey = false) => act(() => {
    const lines = elements(page.node, (el) => el.getAttribute('class') === 'diff-line-number')
    handler(lines[index]!, 'onClick')({ shiftKey })
  })
  const rows = vi.spyOn(code, 'DiffCode')
  try {
    await draw(split)
    choose(0)
    expect(rows).toHaveBeenCalled()
    rows.mockClear()
    for (const value of ['a', 'ab']) {
      const target = Object.assign(field(), { value })
      act(() => handler(target, 'onChange')({ target }))
      expect(diffCommentDraft('chat', 'file')?.note).toBe(value)
    }
    expect(rows).not.toHaveBeenCalled()
    await draw(!split)
    expect(Reflect.get(field(), 'value')).toBe('ab')
    choose(1, true)
    expect(Reflect.get(field(), 'value')).toBe('ab')
    act(() => handler(field(), 'onKeyDown')({ key: 'Enter', nativeEvent: {}, preventDefault() {} }))
    expect(readQuotes('chat')).toMatchObject([{ note: 'ab', anchor: { rows: ['n1:+first', 'n2:+second'] } }])
    expect(diffCommentDraft('chat', 'file')).toBeNull()
  } finally {
    act(() => root.unmount())
    rows.mockRestore()
    saveDiffCommentDraft('chat', 'file', null)
    setQuotes('chat', [])
  }
})
