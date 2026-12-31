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
import { BOX, byId, connected, fakeCore, HERE, SILENT, task } from './test-two-hosts'
import { useWindow } from './window-store'

// The menu has more of a page than there is here; what matters is what choosing in it does.
const choose = vi.hoisted((): { to: ((host: string) => void) | null; at: string | null } => ({ to: null, at: null }))
vi.mock('./components/HostPicker', () => ({ HostPicker: ({ value, onChange }: { value: string; onChange: (host: string) => void }) => { Object.assign(choose, { to: onChange, at: value }); return null } }))

let root: Root
let page: FakeElement
const settled = () => act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() })
const field = () => {
  const found = elements(page, (each) => each.nodeName === 'TEXTAREA')[0]
  if (!found) throw new Error('no title field')
  return found
}
const pick = async (host: HostKey) => {
  Object.assign(field(), { value: '', setSelectionRange() {} })
  vi.spyOn(testDocument, 'createElement').mockImplementation((tag) => Object.assign(new FakeElement(tag, testDocument), { value: '', setSelectionRange() {} }))
  act(() => choose.to?.(host))
  await settled()
}
const fold = () => act(() => handler(field(), 'onKeyDown')({ key: 'Escape', preventDefault() {}, nativeEvent: { key: 'Escape', code: 'Escape' } }))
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
  if (choose.at === BOX) {
    act(() => openQuickAdd(BOX))
    await pick(HERE)
  }
  vi.restoreAllMocks()
  act(() => root.unmount())
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

const change = (value: string) => act(() => handler(field(), 'onChange')({ target: { value } }))
const enter = (repeat = false) => {
  const preventDefault = vi.fn()
  act(() => handler(field(), 'onKeyDown')({ preventDefault, repeat, nativeEvent: {
    key: 'Enter', code: 'Enter', shiftKey: false, metaKey: false, ctrlKey: false, altKey: false
  } }))
  return preventDefault
}
it.each([
  { reply: task(2, 'First'), next: 'Next', left: 'Next' },
  { reply: task(2, 'First'), next: '', left: '' },
  { reply: new Error('refused'), next: 'Next', left: 'First Next' },
  { reply: new Error('refused'), next: '', left: 'First' }
])('leaves "$left" once "First" is answered with "$next" typed since', async ({ reply, next, left }) => {
  const result = Promise.withResolvers<typeof reply>()
  const core = fakeCore({ 'tasks.create': () => result.promise })
  act(() => connected(HERE, { rpc: core.rpc }))
  change('First')
  enter()
  expect(Reflect.get(field(), 'value')).toBe('')
  if (next) change(next)
  result.resolve(reply)
  await settled()
  expect(core.params('tasks.create')).toMatchObject([{ title: 'First' }])
  expect(Reflect.get(field(), 'value')).toBe(left)
})

it('writes nothing into the emptied field while Enter is held down', () => {
  const core = fakeCore({ 'tasks.create': () => SILENT })
  act(() => connected(HERE, { rpc: core.rpc }))
  change('First')
  enter()
  expect(enter(true)).toHaveBeenCalledOnce()
  expect(core.params('tasks.create')).toHaveLength(1)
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

it('defaults a fresh quick add to the filtered project, not a title already being written', () => {
  fold()
  act(() => openQuickAdd(HERE, '/code/filtered'))
  act(() => handler(field(), 'onChange')({ target: { value: 'Keep this project' } }))
  fold()
  act(() => openQuickAdd(HERE, '/code/other'))
  act(() => handler(field(), 'onKeyDown')({ preventDefault() {}, nativeEvent: {
    key: 'Enter', code: 'Enter', shiftKey: true, metaKey: false, ctrlKey: false, altKey: false
  } }))
  expect(useWindow.getState().newTaskDraft).toMatchObject({ title: 'Keep this project', repos: ['/code/filtered'] })
})

it('drops what the last computer lacked once the filtered project takes its place', async () => {
  await pick(BOX)
  const hints = () => elements(page, (each) => each.getAttribute('class') === 'host-changed')
  expect(hints()).toHaveLength(1)
  fold()
  act(() => openQuickAdd(BOX, '/srv/filtered'))
  expect(hints()).toEqual([])
})

it('gives a refused title its own project back when the field was opened on another meanwhile', async () => {
  const result = Promise.withResolvers<Error>()
  const core = fakeCore({ 'tasks.create': () => result.promise })
  act(() => connected(HERE, { rpc: core.rpc }))
  change('First')
  enter()
  fold()
  act(() => openQuickAdd(HERE, '/code/filtered'))
  result.resolve(new Error('refused'))
  await settled()
  enter()
  expect(core.params('tasks.create')).toMatchObject([{ title: 'First', repos: ['/code/app'] }, { title: 'First', repos: ['/code/app'] }])
})
