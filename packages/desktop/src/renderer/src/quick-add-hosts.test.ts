import { container, elements, FakeElement, handler, testDocument } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HostKey } from '../../shared/backend-location'
import { openQuickAdd, TaskQuickAdd, useQuickAddHost } from './components/TaskQuickAdd'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { BOX, byId, connected, fakeCore, HERE, task } from './test-two-hosts'
import { useWindow } from './window-store'

// The menu has more of a page than there is here; what matters is what choosing in it does.
const choose = vi.hoisted((): { to: ((host: string) => void) | null } => ({ to: null }))
vi.mock('./components/HostPicker', () => ({ HostPicker: ({ onChange }: { onChange: (host: string) => void }) => { choose.to = onChange; return null } }))

let root: Root
let page: FakeElement
const settled = () => act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() })
const field = () => {
  const found = elements(page, (each) => each.nodeName === 'TEXTAREA')[0]
  if (!found) throw new Error('no title field')
  return found
}
function Board() {
  const host = useQuickAddHost(HERE)
  return createElement(HostScope, { host }, createElement(TaskQuickAdd, { key: host, onCreated: () => {}, instead: HERE }))
}

beforeEach(async () => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  for (const host of [HERE, BOX]) connected(host, { rpc: fakeCore().rpc, tasks: host === HERE ? byId(task(1, 'Before')) : {} })
  tellHosts(told(HERE), told(BOX))
  const made = container()
  page = made.node
  root = createRoot(made.element)
  act(() => root.render(createElement(Board)))
  act(() => openQuickAdd(HERE))
  await settled()
})
afterEach(async () => {
  // The picked computer outlives the individual host stores.
  if (useWindow.getState().newTaskHost === BOX) {
    act(() => choose.to?.(HERE))
    await settled()
  }
  vi.restoreAllMocks()
  act(() => root.unmount())
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

it.each([true, false])('keeps the next title typed before the server replies (success: %s)', async (success) => {
  const result = Promise.withResolvers<ReturnType<typeof task> | null>()
  const core = fakeCore({ 'tasks.create': () => result.promise })
  act(() => connected(HERE, { rpc: core.rpc }))
  const change = (value: string) => act(() => handler(field(), 'onChange')({ target: { value } }))
  change('First')
  act(() => handler(field(), 'onKeyDown')({ preventDefault() {}, repeat: false, nativeEvent: {
    key: 'Enter', code: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false
  } }))
  expect(Reflect.get(field(), 'value')).toBe('')
  change('Next')
  result.resolve(success ? task(2, 'First') : null)
  await settled()
  expect(core.params('tasks.create')).toMatchObject([{ title: 'First' }])
  expect(Reflect.get(field(), 'value')).toBe('Next')
})

it('keeps the cursor as it is set to another computer, and tells the full dialog what that one lacks', async () => {
  act(() => handler(field(), 'onChange')({ target: { value: 'Fix the login page' } }))
  Object.assign(field(), { selectionStart: 4, selectionEnd: 7, selectionDirection: 'forward' })
  const selected = vi.fn()
  vi.spyOn(testDocument, 'createElement').mockImplementation((tag) => Object.assign(new FakeElement(tag, testDocument), { value: 'Fix the login page', setSelectionRange: selected }))
  const to: HostKey = BOX
  act(() => choose.to?.(to))
  await settled()
  expect(selected).toHaveBeenCalledExactlyOnceWith(4, 7, 'forward')
  const hints = () => elements(page, (each) => each.getAttribute('class') === 'host-changed').map((each) => each.getAttribute('title'))
  expect(hints()).toEqual([expect.stringContaining('app')])

  act(() => handler(field(), 'onKeyDown')({ preventDefault() {}, repeat: false, nativeEvent: { key: 'Enter', code: 'Enter', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false, isComposing: false } }))
  const { newTaskHost, newTaskDraft } = useWindow.getState()
  expect(newTaskHost).toBe(BOX)
  expect(newTaskDraft).toMatchObject({ title: 'Fix the login page', moved: { projects: 'app' } })
  // Taken along, not said a second time by the next one written here.
  act(() => openQuickAdd(BOX))
  expect(hints()).toEqual([])
})
