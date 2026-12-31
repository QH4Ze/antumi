import { container, elements } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addQuote, setQuotes } from './chat-quotes'
import * as code from './components/DiffCode'
import { CommentableDiff } from './components/DiffComments'
import { DiffLines } from './components/DiffLines'
import { setLocale } from './i18n'

const patchOf = (...lines: string[]) => [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`)].join('\n')
const PATCH = patchOf('first', 'second')
const comments = { conversationId: 'chat', diffKey: 'file' }
const readOnly = (patch: string, split = false) => createElement(DiffLines, { patch, path: 'f.unknown', split })
const commentable = (patch: string, split = false) => createElement(CommentableDiff, { patch, path: 'f.unknown', split, ...comments })
const VIEWS = [['read-only', readOnly], ['commentable', commentable]] as const

const rows = vi.spyOn(code, 'DiffCode')
let root: Root
let page: ReturnType<typeof container>
const draw = (view: ReturnType<typeof readOnly> | ReturnType<typeof commentable>) => act(async () => { root.render(createElement('div', null, view)) })

beforeEach(() => {
  setLocale('en')
  page = container()
  root = createRoot(page.element)
  rows.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  setQuotes('chat', [])
  setLocale('zh-CN')
})

it.each(VIEWS)('draws a plain %s diff once, and again only for a new patch or layout', async (_name, view) => {
  await draw(view(PATCH))
  expect(rows).toHaveBeenCalledTimes(3)
  rows.mockClear()
  await draw(view(patchOf('first', 'second')))
  expect(rows).not.toHaveBeenCalled()
  await draw(view(PATCH, true))
  expect(rows).toHaveBeenCalled()
  await draw(view(patchOf('first', 'third'), true))
  expect(page.node.textContent).toContain('third')
  expect(page.node.textContent).not.toContain('second')
})

it('still shows a new comment and a new language when nothing above it is drawn again', async () => {
  await draw(commentable(PATCH))
  const labels = () => elements(page.node, (each) => each.getAttribute('class') === 'diff-line-number').map((each) => each.getAttribute('aria-label'))
  const english = labels()
  expect(english).toHaveLength(2)
  act(() => { addQuote('chat', null, 'f.unknown:2', 'a note', { diff: 'file', rows: ['n2:+second'] }) })
  expect(page.node.textContent).toContain('a note')
  act(() => setLocale('zh-CN'))
  expect(labels()).toHaveLength(2)
  expect(labels()).not.toEqual(english)
})
