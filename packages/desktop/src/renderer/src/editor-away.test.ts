import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentProfile } from '@antumi/protocol'
import { AgentsView, openAgentProfile } from './components/AgentProfiles'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { byId, BOX, connected, fakeCore, HERE, outOfReach, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

vi.stubGlobal('SubmitEvent', class {})

const profile = AgentProfile.parse({ id: uuid(1), name: 'Reviewer', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })

let root: Root
let page: FakeElement
let box: ReturnType<typeof fakeCore>
const settled = () => act(async () => { for (let turn = 0; turn < 20; turn++) await Promise.resolve() })
const nameField = () => {
  const found = elements(page, (each) => each.nodeName === 'INPUT' && each.getAttribute('aria-label') === 'Name')[0]
  if (!found) throw new Error('no name field')
  return found
}
const submits = () => elements(page, (each) => each.nodeName === 'BUTTON' && each.getAttribute('type') === 'submit')
const typed = () => Reflect.get(nameField(), 'value')
const sections = () => elements(page, (each) => each.nodeName === 'NAV').map((each) => each.textContent).join()
const connect = () => connected(BOX, { rpc: box.rpc, agentProfiles: byId(profile) })

beforeEach(async () => {
  setLocale('en')
  box = fakeCore({}, ['agent-profiles', 'squads', 'agent-home', 'agent-work', 'routine-profiles'])
  connected(HERE, { rpc: fakeCore({}, ['agent-profiles', 'squads']).rpc })
  connect()
  tellHosts(told(HERE), told(BOX))
  useWindow.setState(useWindow.getInitialState(), true)
  openAgentProfile(BOX, profile.id, 'config')
  const made = container()
  page = made.node
  root = createRoot(made.element)
  act(() => root.render(createElement(HostScope, { host: BOX }, createElement(AgentsView))))
  await settled()
})
afterEach(() => {
  act(() => root.unmount())
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

it('keeps what is typed as the editor\'s computer goes away, and saves it only once that is back', async () => {
  const field = nameField()
  act(() => handler(field, 'onChange')({ target: { value: 'Night reviewer' }, currentTarget: { value: 'Night reviewer' } }))
  expect(typed()).toBe('Night reviewer')
  expect(submits().some((each) => Reflect.get(each, 'disabled') === true || each.getAttribute('disabled') !== null)).toBe(false)

  const before = sections()
  expect(before).toContain('Work')

  await act(async () => { outOfReach(BOX); tellHosts(told(HERE), told(BOX, 'interrupted')) })
  // The same field, not another drawn in its place.
  expect(nameField()).toBe(field)
  expect(typed()).toBe('Night reviewer')
  expect(sections()).toBe(before)
  expect(page.textContent).toContain('box can’t be reached. What you typed stays here')
  expect(submits().length).toBeGreaterThan(0)
  expect(submits().every((each) => each.getAttribute('disabled') !== null)).toBe(true)
  const form = elements(page, (each) => each.nodeName === 'FORM')[0]
  if (form) act(() => handler(form, 'onSubmit')({ preventDefault() {}, nativeEvent: {} }))
  await settled()
  expect(box.methods()).not.toContain('agentProfiles.update')

  await act(async () => { connect(); tellHosts(told(HERE), told(BOX)) })
  expect(nameField()).toBe(field)
  expect(typed()).toBe('Night reviewer')
  expect(page.textContent).not.toContain('can’t be reached')
  expect(submits().some((each) => each.getAttribute('disabled') !== null)).toBe(false)
})
