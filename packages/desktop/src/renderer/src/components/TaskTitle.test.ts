import { container, elements, handler } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { inTestHost, seedTask, testCore } from '../test-host'
import { unsavedTaskText } from '../unsaved-edits'
import { TaskDetail, TaskTitle } from './TaskDetail'

// CodeMirror needs a real DOM.
vi.mock('./MarkdownEditor', () => ({ MarkdownEditor: () => null }))

function title() {
  const page = container()
  const root = createRoot(page.element)
  const save = vi.fn()
  act(() => root.render(createElement(TaskTitle, { value: 'Original', save })))
  const input = elements(page.node, (el) => el.nodeName === 'INPUT')[0]!
  return {
    save, input,
    change: (value: string) => act(() => handler(input, 'onChange')({ target: { value } })),
    blur: () => act(() => handler(input, 'onBlur')({})),
    leave: () => act(() => root.unmount())
  }
}

it.each([true, false])('commits just the last title once when leaving (blur: %s)', (blur) => {
  const field = title()
  field.change('First')
  field.change(' Last ')
  expect(field.save).not.toHaveBeenCalled()
  if (blur) field.blur()
  field.leave()
  expect(field.save).toHaveBeenCalledExactlyOnceWith('Last')
})

it('reverts a blank title instead of displaying it as saved', () => {
  const field = title()
  field.change('Earlier')
  field.change('  ')
  field.blur()
  expect(Reflect.get(field.input, 'value')).toBe('Original')
  field.leave()
  expect(field.save).not.toHaveBeenCalled()
})

// The page over a core that is away, so nothing it saves is confirmed.
function details(id: string) {
  testCore.setState({ rpc: null })
  seedTask(id)
  const page = container()
  const root = createRoot(page.element)
  act(() => root.render(inTestHost(createElement(TaskDetail, { taskId: id }))))
  const input = elements(page.node, (el) => el.getAttribute('class') === 'input title-input')[0]!
  return {
    shown: () => Reflect.get(input, 'value'),
    edit: (value: string) => {
      act(() => handler(input, 'onChange')({ target: { value } }))
      act(() => handler(input, 'onBlur')({}))
    },
    leave: () => act(() => root.unmount())
  }
}

it('saves going back to the first title while the new one is unconfirmed', () => {
  const page = details('back')
  page.edit('New')
  page.edit('Task')
  expect(unsavedTaskText('back', 'title')).toBe('Task')
  page.leave()
})

it('returns to the title being saved when cleared, not the one before it', () => {
  const page = details('cleared')
  page.edit('New')
  page.edit('')
  expect(page.shown()).toBe('New')
  expect(unsavedTaskText('cleared', 'title')).toBe('New')
  page.leave()
})
