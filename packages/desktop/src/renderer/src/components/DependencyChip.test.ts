import { container, elements } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { HostScope } from '../host-scope'
import { removeHost } from '../hosts'
import { byId, connected, HERE, task } from '../test-two-hosts'
import { DependencyPicker } from './DependencyPicker'

it('only links to another task when not creating inside the modal', () => {
  const dependency = task(1, 'Review')
  connected(HERE, { tasks: byId(dependency) })
  const page = container()
  const root = createRoot(page.element)
  const render = (taskId: string | null) => act(() => root.render(createElement(HostScope, { host: HERE },
    createElement(DependencyPicker, { taskId, dependsOn: [dependency.id], onChange: () => {} }))))
  const chip = (name: string) => elements(page.node, (el) => el.getAttribute('class') === name)[0]
  try {
    render(null)
    expect(chip('chip-main')?.nodeName).toBe('SPAN')
    expect(chip('chip-remove')?.nodeName).toBe('BUTTON')
    render('editing')
    expect(chip('chip-main')?.nodeName).toBe('BUTTON')
  } finally {
    act(() => root.unmount())
    removeHost(HERE)
  }
})
