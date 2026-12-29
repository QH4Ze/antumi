import { container, elements, handler } from '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { TaskTitle } from './TaskDetail'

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
