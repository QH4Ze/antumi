import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ExternalSession } from '@antumi/protocol'
import { SessionImportSettings } from './components/SessionImportSettings'
import { HostScope } from './host-scope'
import { coreOf, removeHost } from './hosts'
import { setLocale } from './i18n'
import { chat, connected, fakeCore, HERE, outOfReach } from './test-two-hosts'
import { useWindow } from './window-store'

const picks = vi.hoisted(() => new Map<string, (value: string) => void>())
vi.mock('./components/ChatPicker', () => ({
  ChatPicker: ({ label, onChange }: { label: string; onChange: (value: string) => void }) => { picks.set(label, onChange); return null }
}))

const session = (id: string): ExternalSession => ({ agent: 'claude', sessionId: id, cwd: `/code/${id}`, title: id, firstPrompt: id, startedAt: 1, updatedAt: 1, status: 'new', conversationId: null, problem: null, continuation: 'native' })
const cursor = { asOf: 9, modifiedAt: 1, key: 'claude:recent' }

let root: Root
let node: FakeElement
let earlier: () => unknown
let core: ReturnType<typeof fakeCore>
const button = (text: string) => elements(node, (element) => element.tagName === 'BUTTON' && element.textContent.includes(text))[0]!
const press = (text: string) => act(async () => { handler(button(text), 'onClick')({}) })
// The folders' own ticks, in the order listed.
const tick = (index: number) => act(async () => { handler(elements(node, (element) => element.tagName === 'INPUT' && (element.getAttribute('aria-label') ?? '').startsWith('Select '))[index]!, 'onChange')({ target: { checked: true } }) })
const range = (value: string) => act(async () => { picks.get('Last activity')!(value) })

beforeEach(async () => {
  setLocale('en')
  earlier = () => ({ sessions: [session('earlier')] })
  core = fakeCore({
    'sessionImports.list': (params) => typeof params === 'object' && params !== null && 'cursor' in params ? earlier() : { sessions: [session('recent')], nextCursor: cursor },
    'sessionImports.import': () => ({ conversations: [chat(1, 'recent'), chat(2, 'earlier')] })
  }, ['session-import', 'session-import-pages'])
  connected(HERE, { rpc: core.rpc })
  useWindow.setState({ ...useWindow.getInitialState() }, true)
  const place = container()
  node = place.node
  root = createRoot(place.element)
  await act(async () => { root.render(createElement(HostScope, { host: HERE }, createElement(SessionImportSettings))) })
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  setLocale('zh-CN')
})

it('imports what was ticked across pages without listing again', async () => {
  await tick(0)
  await press('Load earlier')
  expect(core.params('sessionImports.list')).toEqual([{ range: '30d' }, { range: '30d', cursor }])
  await tick(1)
  await press('Import selected')
  expect(core.params('sessionImports.import')).toEqual([{ sessions: [{ agent: 'claude', sessionId: 'recent' }, { agent: 'claude', sessionId: 'earlier' }] }])
  expect(core.params('sessionImports.list')).toHaveLength(2)
  expect(node.textContent).not.toContain('/code/')
})

it('keeps the ticks when the range changes or the connection comes back', async () => {
  await tick(0)
  await range('all')
  expect(core.params('sessionImports.list').at(-1)).toEqual({ range: 'all' })
  expect(button('Import selected').textContent).toContain('1')
  await act(async () => { outOfReach(HERE) })
  await act(async () => { coreOf(HERE).setState({ connection: 'connected', rpc: core.rpc }) })
  expect(core.params('sessionImports.list').at(-1)).toEqual({ range: 'all' })
  expect(button('Import selected').textContent).toContain('1')
})

it('says so where any error is shown when an earlier page fails, and lets it be tried again', async () => {
  earlier = () => new Error('disk is busy')
  await press('Load earlier')
  expect(useWindow.getState().error).toContain('disk is busy')
  expect(node.textContent).toContain('/code/recent')
  earlier = () => ({ sessions: [session('earlier')] })
  await press('Load earlier')
  expect(node.textContent).toContain('/code/earlier')
})
