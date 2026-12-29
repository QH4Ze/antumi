import { container } from './test-dom'
import { act, createElement, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { WorkspacePage } from './App'

it('suspends form effects while in settings, then resumes the same draft', async () => {
  const page = container()
  const root = createRoot(page.element)
  let mounts = 0
  let listening = false
  function Editor() {
    const [id] = useState(() => ++mounts)
    useEffect(() => {
      listening = true
      return () => { listening = false }
    }, [])
    return createElement('div', null, String(id))
  }
  const show = (settingsOpen: boolean, draft = true) => act(async () => {
    root.render(createElement(WorkspacePage, { settingsOpen, draft, children: createElement(Editor) }))
  })
  try {
    await show(false)
    expect(listening).toBe(true)
    await show(true)
    expect(listening).toBe(false)
    await show(false)
    expect(listening).toBe(true)
    expect(mounts).toBe(1)
    await show(true, false)
    await show(false, false)
    expect(mounts).toBe(2)
  } finally {
    act(() => root.unmount())
  }
})

it('starts over when a draft is opened with something new while settings covers it', async () => {
  const root = createRoot(container().element)
  let mounts = 0
  function Editor() {
    useState(() => ++mounts)
    return null
  }
  const carry = { text: 'fix the conflict', projects: ['/p'], agent: null, model: null }
  const show = (settingsOpen: boolean, brought: typeof carry | null) => act(async () => {
    root.render(createElement(WorkspacePage, { settingsOpen, draft: true, carry: brought, children: createElement(Editor) }))
  })
  try {
    await show(false, null)
    await show(true, null)
    await show(false, carry)
    expect(mounts).toBe(2)
    await show(true, carry)
    await show(false, carry)
    // Changed on the page itself, which sees to that on its own.
    await show(false, { ...carry })
    expect(mounts).toBe(2)
  } finally {
    act(() => root.unmount())
  }
})
