import { container } from './test-dom'
import { act, Activity, createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import type { MentionedText } from './chat-mentions'
import { useDraftRewrite, type Rewriting } from './draft-rewrite'

it('drops an answer still awaited when settings covers the page, and can be asked again', async () => {
  const root = createRoot(container().element)
  const input = createRef<never>()
  const put: MentionedText[] = []
  const value: MentionedText = { text: 'draft', mentions: [] }
  const shown: { current: ReturnType<typeof useDraftRewrite> | null } = { current: null }
  function Page() {
    shown.current = useDraftRewrite({ value, setValue: (next) => put.push(next), input, unchanged: () => 'same' })
    return null
  }
  const show = (mode: 'visible' | 'hidden') => act(async () => { root.render(createElement(Activity, { mode, children: createElement(Page) })) })
  let answer: (value: Rewriting) => void = () => {}
  const ask = () => act(async () => { void shown.current?.ask(() => new Promise((resolve) => { answer = resolve })) })
  try {
    await show('visible')
    await ask()
    expect(shown.current?.asking).toBe(true)
    await show('hidden')
    await show('visible')
    expect(shown.current?.asking).toBe(false)
    await act(async () => answer({ value: { text: 'late', mentions: [] } }))
    expect(put).toEqual([])
    await ask()
    expect(shown.current?.asking).toBe(true)
  } finally {
    act(() => root.unmount())
  }
})
