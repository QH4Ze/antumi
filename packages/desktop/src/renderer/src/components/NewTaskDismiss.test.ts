import { container, elements, handler, testDocument } from '../test-dom'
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

// The dialog with this title in it, and a way to press Escape: no event reaches this DOM.
async function opened(title: string, run: (press: (event?: Partial<KeyboardEvent>) => boolean, dialog: ReturnType<typeof elements>[number]) => Promise<void>) {
  const listeners = new Set<unknown>()
  const adding = vi.spyOn(window, 'addEventListener').mockImplementation((name: string, listener: unknown) => { if (name === 'keydown') listeners.add(listener) })
  const removing = vi.spyOn(window, 'removeEventListener').mockImplementation((_name: string, listener: unknown) => { listeners.delete(listener) })
  connected(HERE)
  openNewTask(HERE, { title, repos: [], agent: null })
  const page = container()
  const root = createRoot(page.element)
  try {
    await act(async () => { root.render(createElement(HostScope, { host: HERE }, createElement(NewTaskDialog))) })
    const dialog = elements(page.node, (el) => el.nodeName === 'DIALOG')[0]!
    Object.assign(testDocument, { elementFromPoint: () => ({ closest: () => dialog }) })
    await run((event) => {
      let prevented = false
      act(() => { for (const listener of [...listeners]) if (typeof listener === 'function') listener({ key: 'Escape', preventDefault() { prevented = true }, ...event }) })
      return prevented
    }, dialog)
  } finally {
    act(() => root.unmount())
    Reflect.deleteProperty(testDocument, 'elementFromPoint')
    closeNewTask()
    removeHost(HERE)
    adding.mockRestore()
    removing.mockRestore()
  }
}

const asking = () => useConfirmDialog.getState().asking
const isOpen = () => useWindow.getState().newTaskOpen

it('does not discard an expanded quick task on Escape without confirmation', () => opened('Keep this', async (press) => {
  for (const discard of [false, false, true]) {
    expect(press()).toBe(true)
    const request = asking()
    expect(request?.danger).toBe(true)
    await act(async () => { request?.answer(discard) })
    expect(isOpen()).toBe(!discard)
  }
}))

it('closes a blank form without asking', () => opened('', async (press) => {
  press()
  expect(asking()).toBeNull()
  expect(isOpen()).toBe(false)
}))

it('leaves Escape to what is in front of it, to the input method, and to a menu that took it', () => opened('Keep this', async (press) => {
  expect(press({ isComposing: true })).toBe(false)
  expect(press({ defaultPrevented: true })).toBe(false)
  Object.assign(testDocument, { elementFromPoint: () => ({ closest: () => null }) })
  expect(press()).toBe(false)
  expect(asking()).toBeNull()
}))

// Chromium closes a dialog that refuses its cancel too often, a held key included, and the app would
// go on counting it open: the browser gets no say, and a repeat is swallowed.
it('never leaves closing to the browser', () => opened('Keep this', async (press, dialog) => {
  expect(dialog.getAttribute('closedby')).toBe('none')
  expect(press({ repeat: true })).toBe(true)
  let prevented = false
  act(() => handler(dialog, 'onCancel')({ preventDefault() { prevented = true } }))
  expect(prevented).toBe(true)
  expect(asking()).toBeNull()
  expect(isOpen()).toBe(true)
}))
