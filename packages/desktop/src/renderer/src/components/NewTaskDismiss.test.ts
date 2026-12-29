import { container, elements, handler } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { useConfirmDialog } from '../confirm-dialog'
import { connected, HERE } from '../test-two-hosts'
import { HostScope } from '../host-scope'
import { removeHost } from '../hosts'
import { closeNewTask, openNewTask, useWindow } from '../window-store'
import { NewTaskDialog } from './NewTaskDialog'

vi.mock('./MarkdownEditor', () => ({ MarkdownEditor: () => null }))

it('does not discard an expanded quick task on Escape without confirmation', async () => {
  connected(HERE)
  openNewTask(HERE, { title: 'Keep this', repos: [], agent: null })
  const page = container()
  const root = createRoot(page.element)
  try {
    await act(async () => { root.render(createElement(HostScope, { host: HERE }, createElement(NewTaskDialog))) })
    const dialog = elements(page.node, (el) => el.nodeName === 'DIALOG')[0]!
    for (const discard of [false, true]) {
      act(() => handler(dialog, 'onCancel')({ preventDefault() {} }))
      const request = useConfirmDialog.getState().asking
      expect(request?.danger).toBe(true)
      await act(async () => { request?.answer(discard) })
      expect(useWindow.getState().newTaskOpen).toBe(!discard)
    }
  } finally {
    act(() => root.unmount())
    closeNewTask()
    removeHost(HERE)
  }
})
