import { container, elements, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { DiffLines } from './components/DiffLines'
import { cachedHighlightDiff, clearDiffHighlightCache, MAX_CACHED_CHARS } from './diff-highlight'

// Fifteen of these fit in the cache, sixteen do not.
const FILLER = `+// ${'x'.repeat(MAX_CACHED_CHARS / 64 - 100)}\n`.repeat(4)
const patchOf = (value: number) => `@@ -0,0 +1,5 @@\n+const value = ${value}\n${FILLER}+// ${'x'.repeat(1000)}`
const PATCH = patchOf(-1)

let root: Root
let page: FakeElement
const mount = () => {
  const made = container()
  page = made.node
  root = createRoot(made.element)
}
const draw = (split = false) => act(() => root.render(createElement(DiffLines, { patch: PATCH, path: 'app.ts', split })))
const coloured = () => elements(page, (each) => each.getAttribute('class') === 'hljs-keyword').length > 0
const show = async (from: number, to: number) => { for (let at = from; at < to; at++) await cachedHighlightDiff(patchOf(at), 'app.ts') }

beforeEach(async () => {
  clearDiffHighlightCache()
  await cachedHighlightDiff(PATCH, 'app.ts')
  mount()
})
afterEach(() => act(() => root.unmount()))

it('draws a diff seen before in colour at once', () => {
  draw()
  expect(coloured()).toBe(true)
})

it('keeps a diff on screen in colour once others have pushed it out of the cache', async () => {
  draw()
  await show(0, 20)
  draw(true)
  expect(coloured()).toBe(true)
})

it('lets go of the diffs shown longest ago first', async () => {
  await show(0, 14)
  draw()
  await show(14, 16)
  act(() => root.unmount())
  mount()
  draw()
  expect(coloured()).toBe(true)
})

it('holds no more than so much text, however few the diffs', async () => {
  await show(0, 20)
  draw()
  expect(coloured()).toBe(false)
})
