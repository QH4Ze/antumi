import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Squad } from '@antumi/protocol'
import { AgentsView } from './components/AgentProfiles'
import { useConfirmDialog } from './confirm-dialog'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { byId, BOX, connected, fakeCore, HERE, outOfReach, uuid } from './test-two-hosts'
import { selectSquad, useWindow } from './window-store'

vi.stubGlobal('SubmitEvent', class {})

const team = Squad.parse({
  id: uuid(1), name: 'Core team', leaderId: uuid(2), archivedAt: null, createdAt: 0, updatedAt: 0,
  members: [{ id: uuid(2), name: 'Lead', agent: 'claude', capability: 'readOnly' }, { id: uuid(3), name: 'Dev', agent: 'codex', capability: 'develop' }]
})

let root: Root | null = null
let page: FakeElement
let box: ReturnType<typeof fakeCore>
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)) })
const nameField = () => elements(page, (each) => each.nodeName === 'INPUT' && (each.getAttribute('maxLength') ?? each.getAttribute('maxlength')) === '200')[0]
const typed = () => { const field = nameField(); return field && Reflect.get(field, 'value') }
const button = (label: string) => {
  const found = elements(page, (each) => each.nodeName === 'BUTTON' && (each.textContent === label || each.getAttribute('aria-label') === label))[0]
  if (!found) throw new Error(`no button ${label} among ${elements(page, (each) => each.nodeName === 'BUTTON').map((each) => each.textContent || each.getAttribute('aria-label')).join('|')}`)
  return found
}
const click = async (label: string) => { act(() => handler(button(label), 'onClick')({})); await settled() }
const type = (value: string) => { const field = nameField(); if (field) act(() => handler(field, 'onChange')({ target: { value } })) }
const asked = () => useConfirmDialog.getState().asking
const answer = async (discard: boolean) => { await act(async () => asked()?.answer(discard)); await settled() }
const back = () => { connected(BOX, { rpc: box.rpc, squads: byId(team) }); tellHosts(told(HERE), told(BOX)) }
const away = () => act(async () => { outOfReach(BOX); tellHosts(told(HERE), told(BOX, 'interrupted')) })

function show() {
  const made = container()
  page = made.node
  root = createRoot(made.element)
  act(() => root?.render(createElement(HostScope, { host: BOX }, createElement(AgentsView))))
}
const goElsewhere = async () => { act(() => root?.unmount()); root = null; await settled() }

beforeEach(async () => {
  setLocale('en')
  box = fakeCore({
    'squads.create': (params) => ({ ...team, ...(typeof params === 'object' ? params : {}), id: uuid(4) }),
    'squads.update': (params) => ({ ...team, ...(typeof params === 'object' ? params : {}) })
  }, ['agent-profiles', 'squads'])
  connected(HERE, { rpc: fakeCore({}, ['agent-profiles', 'squads']).rpc })
  back()
  useWindow.setState(useWindow.getInitialState(), true)
  selectSquad(team.id)
  show()
  await settled()
})
afterEach(async () => {
  if (root) act(() => root?.unmount())
  root = null
  await settled()
  await answer(true)
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

it('asks before what was typed in a team is dropped with its computer away, and goes back to it as it was', async () => {
  type('Night team')
  await away()
  await click('Back to team list')
  expect(asked()?.message).toBe('Night team has changes that aren’t saved yet, because box can’t be reached. Discard them?')
  await answer(false)
  expect(typed()).toBe('Night team')
  await click('Back to team list')
  await answer(true)
  expect(nameField()).toBeUndefined()
  expect(asked()).toBeNull()
})

it('asks too when another page was gone to, and saves what it went back to once the computer is there', async () => {
  type('Night team')
  await away()
  await goElsewhere()
  expect(asked()).not.toBeNull()
  await answer(false)
  show()
  await settled()
  expect(typed()).toBe('Night team')
  await act(async () => back())
  expect(typed()).toBe('Night team')
  await vi.waitFor(() => expect(box.methods()).toContain('squads.update'), 2000)
})

it('saves a chosen badge with the team and keeps both fields distinct when shuffled', async () => {
  await click('Feather')
  await click('Teal')
  expect(button('Feather').getAttribute('aria-pressed')).toBe('true')
  expect(button('Teal').getAttribute('aria-pressed')).toBe('true')
  await vi.waitFor(() => expect(box.methods()).toContain('squads.update'), 2000)
  await click('Random badge')
  expect(button('Feather').getAttribute('aria-pressed')).toBe('false')
  expect(button('Teal').getAttribute('aria-pressed')).toBe('false')
})

it('creates explicitly and opens the saved team for automatic updates', async () => {
  act(() => selectSquad(null, true))
  await settled()
  type('Fresh team')
  const form = elements(page, (each) => each.nodeName === 'FORM')[0]!
  expect(button('Create team').getAttribute('form')).toBe(form.getAttribute('id'))
  expect(box.methods()).not.toContain('squads.create')
  await act(async () => handler(form, 'onSubmit')({ preventDefault() {} }))
  await settled()
  expect(useWindow.getState().selectedSquadId).toBe(uuid(4))
  expect(typed()).toBe('Fresh team')
  type('Fresh team updated')
  await vi.waitFor(() => expect(box.methods()).toContain('squads.update'), 2000)
  expect(box.methods().filter((method) => method === 'squads.create')).toHaveLength(1)
})

it('asks for a new team as well, and not where nothing was typed', async () => {
  act(() => selectSquad(null, true))
  await settled()
  await away()
  await click('Cancel')
  expect(asked()).toBeNull()
  await act(async () => back())
  act(() => selectSquad(null, true))
  await settled()
  type('Fresh team')
  await away()
  await click('Cancel')
  expect(asked()?.message).toContain('Fresh team')
  await answer(false)
  expect(typed()).toBe('Fresh team')
})

it('saves without asking while the computer answers', async () => {
  type('Night team')
  await click('Back to team list')
  expect(asked()).toBeNull()
  expect(box.methods()).toContain('squads.update')
})

it('reports a localized error when a name is cleared during autosave and restores saved status when typed back', async () => {
  const statusText = () => elements(page, (each) => each.getAttribute('class') === 'squad-save-status')[0]?.textContent
  expect(statusText()).toBe('Saved automatically')

  vi.useFakeTimers()
  try {
    type('   ')
    expect(statusText()).toBe('Saving…')
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(statusText()).toBe('Not saved yet: Enter a team name')
    expect(box.methods()).not.toContain('squads.update')

    // Restoring the saved name after an error clears the error immediately.
    type('Core team')
    expect(statusText()).toBe('Saved automatically')

    // Restoring the saved name before the debounce fires cancels the pending timer and resets status.
    type('')
    expect(statusText()).toBe('Saving…')
    type('Core team')
    expect(statusText()).toBe('Saved automatically')
    await act(async () => { await vi.advanceTimersByTimeAsync(600) })
    expect(statusText()).toBe('Saved automatically')
    expect(box.methods()).not.toContain('squads.update')
  } finally {
    vi.useRealTimers()
  }
})

const status = () => elements(page, (each) => each.getAttribute('class') === 'squad-save-status')[0]?.textContent
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(700) })

it('says a team is saved once its saved name is back, with its computer away as well', async () => {
  vi.useFakeTimers()
  try {
    type('   ')
    await pause()
    expect(status()).toBe('Not saved yet: Enter a team name')
    await away()
    type('Core team')
    expect(status()).toBe('Saved automatically')
    await act(async () => back())
    type('Night team')
    await away()
    await pause()
    type('Core team')
    expect(status()).toBe('Saved automatically')
    expect(box.methods()).not.toContain('squads.update')
  } finally {
    vi.useRealTimers()
  }
})

it('sends the old name again when the save of a new one was lost on the way', async () => {
  const names: unknown[] = []
  let lose = () => {}
  const call: typeof box.rpc.call = (method, ...rest) => {
    if (method !== 'squads.update') return box.rpc.call(method, ...rest)
    names.push(Reflect.get(Object(rest[0]), 'name'))
    return names.length === 1 ? new Promise((_, reject) => { lose = () => reject(new Error('connection closed')) }) : box.rpc.call(method, ...rest)
  }
  connected(BOX, { rpc: { ...box.rpc, call }, squads: byId(team) })
  await settled()
  vi.useFakeTimers()
  try {
    type('Night team')
    await pause()
    expect(names).toEqual(['Night team'])
    type('Core team')
    await act(async () => { lose(); await vi.advanceTimersByTimeAsync(10) })
    expect(names).toEqual(['Night team', 'Core team'])
    expect(status()).toBe('Saved automatically')
  } finally {
    vi.useRealTimers()
  }
})
