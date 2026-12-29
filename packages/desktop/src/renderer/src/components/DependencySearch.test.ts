import { container, elements, handler } from '../test-dom'
import { act, createElement, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { HostScope } from '../host-scope'
import { removeHost } from '../hosts'
import { byId, connected, HERE, task } from '../test-two-hosts'
import { DependencyPicker } from './DependencyPicker'

vi.mock('./Popover', () => ({ Popover: ({ children }: { children: ReactNode }) => children }))

it('confirms composition without adding the first dependency until the next Enter', () => {
  const candidate = task(1, '整理')
  connected(HERE, { tasks: byId(candidate) })
  const page = container()
  const root = createRoot(page.element)
  const onChange = vi.fn()
  try {
    act(() => root.render(createElement(HostScope, { host: HERE },
      createElement(DependencyPicker, { taskId: null, dependsOn: [], onChange }))))
    const button = elements(page.node, (el) => el.nodeName === 'BUTTON')[0]!
    act(() => handler(button, 'onClick')({}))
    const input = elements(page.node, (el) => el.nodeName === 'INPUT')[0]!
    const preventDefault = vi.fn()
    const press = (isComposing: boolean, keyCode: number) => act(() => {
      handler(input, 'onKeyDown')({ key: 'Enter', nativeEvent: { key: 'Enter', isComposing, keyCode }, preventDefault })
    })
    press(true, 13)
    press(false, 229)
    expect(onChange).not.toHaveBeenCalled()
    expect(preventDefault).not.toHaveBeenCalled()
    press(false, 13)
    expect(onChange).toHaveBeenCalledExactlyOnceWith([candidate.id])
  } finally {
    act(() => root.unmount())
    removeHost(HERE)
  }
})
