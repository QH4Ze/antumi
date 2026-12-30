import { container, elements, handler, type FakeElement } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChatItem } from '@antumi/protocol'
import { useChatDeliveries } from './chat-deliveries'
import { OverviewView } from './components/OverviewView'
import { coreOf, removeHost } from './hosts'
import { setLocale } from './i18n'
import { usePreferences } from './preferences'
import { BOX, byId, chat, connected, fakeCore, HERE, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

// What the user answers on the overview, and how its row goes. Nothing is watched here: the chats
// are what `items` says.
const items = vi.hoisted((): { of: Record<string, readonly ChatItem[]>; asked: (string | null)[] } => ({ of: {}, asked: [] }))
vi.mock('./components/ChatMentionField', async (original) => ({ ...await original<typeof import('./components/ChatMentionField')>(), MentionField: () => null }))
vi.mock('./chat-watch', async (original) => ({ ...await original<typeof import('./chat-watch')>(), useWatchedChatOf: (_host: string, id: string | null) => { items.asked.push(id); return (id && items.of[id]) || [] } }))
vi.mock('./components/use-shown', () => ({ useShown: () => true }))

const FEATURES = ['conversation-archive', 'attention-summaries', 'deferred-conversation-start']
const labelled = (under: FakeElement, label: string) => {
  const found = elements(under, (each) => each.getAttribute('aria-label') === label)[0]
  if (!found) throw new Error(`nothing is called ${label}`)
  return found
}
const press = (under: FakeElement, label: string) => act(async () => { handler(labelled(under, label), 'onClick')({}) })
const heads = (under: FakeElement) => elements(under, (each) => each.getAttribute('data-overview-row') !== null).map((each) => each.getAttribute('aria-label'))
const phases = (under: FakeElement) => elements(under, (each) => each.getAttribute('class') === 'overview-slot').map((each) => each.getAttribute('data-phase'))

const asks = (n: number, title: string, requestId = `req-${n}`) => chat(n, title, {
  sessionId: `s-${n}`, chat: { turn: 'awaiting', request: { requestId, kind: 'approval', tool: 'Bash', title: `run ${requestId}`, decisions: ['allow', 'deny'], open: 1 } }
})
const works = (n: number, title: string) => chat(n, title, { sessionId: `s-${n}`, chat: { turn: 'running' } })

let unmount: () => void = () => {}
function draw(): FakeElement {
  const made = container()
  const root = createRoot(made.element)
  act(() => root.render(createElement(OverviewView)))
  unmount = () => act(() => root.unmount())
  return made.node
}
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

beforeEach(() => {
  vi.useFakeTimers()
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  useChatDeliveries.setState({}, true)
  items.of = {}
  items.asked = []
})
afterEach(() => {
  unmount()
  removeHost(HERE)
  removeHost(BOX)
  vi.useRealTimers()
})

it('says what was done in the row, on the computer it is on, and folds it away once', async () => {
  const box = fakeCore({ 'conversations.respond': () => ({ ok: true }) }, FEATURES)
  connected(HERE, { conversations: byId(asks(1, 'A')) })
  connected(BOX, { rpc: box.rpc, conversations: byId(asks(2, 'B')) })
  const page = draw()
  expect(heads(page)).toEqual(['Open: A', 'Open: B'])
  await press(page, 'Allow once: run req-2')
  expect(box.params('conversations.respond')).toEqual([{ id: uuid(2), requestId: 'req-2', decision: 'allow' }])
  expect(page.textContent).toContain('Allowed · B')
  // The data moves it on while the row still says so.
  act(() => coreOf(BOX).setState({ conversations: byId(works(2, 'B')) }))
  expect(page.textContent).toContain('Allowed · B')
  await pass(900)
  expect(phases(page)).toEqual([null, 'leaving'])
  await pass(200)
  expect(heads(page)).toEqual(['Open: A'])
  expect(page.textContent).not.toContain('Allowed')
})

it('keeps the row where the data moves first, and puts it back when the answer is refused', async () => {
  let refuse: (error: Error) => void = () => {}
  const here = fakeCore({ 'conversations.respond': () => new Promise((resolve) => { refuse = resolve }) }, FEATURES)
  connected(HERE, { rpc: here.rpc, conversations: byId(asks(1, 'A')) })
  const page = draw()
  await press(page, 'Deny: run req-1')
  expect(phases(page)).toEqual(['sending'])
  act(() => coreOf(HERE).setState({ conversations: {} }))
  expect(heads(page)).toEqual(['Open: A'])
  act(() => coreOf(HERE).setState({ conversations: byId(asks(1, 'A')) }))
  await act(async () => { refuse(new Error('busy')) })
  await pass(0)
  expect(phases(page)).toEqual([null])
  expect(heads(page)).toEqual(['Open: A'])
})

it('goes on to what the same chat asks next, and brings back an answer nothing came of', async () => {
  const here = fakeCore({ 'conversations.respond': () => ({ ok: true }) }, FEATURES)
  connected(HERE, { rpc: here.rpc, conversations: byId(asks(1, 'A')) })
  const page = draw()
  await press(page, 'Allow once: run req-1')
  act(() => coreOf(HERE).setState({ conversations: byId(asks(1, 'A', 'next')) }))
  await pass(900)
  expect(phases(page)).toEqual([null])
  await press(page, 'Allow once: run next')
  await pass(1200)
  expect(heads(page)).toEqual([])
  await pass(5000)
  expect(heads(page)).toEqual(['Open: A'])
})

it('sends a reply as the chat would, and says when it did not go through', async () => {
  let fail = false
  const here = fakeCore({ 'conversations.send': () => (fail ? new Error('no') : { ok: true }) }, FEATURES)
  const idle = chat(1, 'A', { sessionId: 's', chat: { turn: 'idle' } })
  connected(HERE, { rpc: here.rpc, conversations: byId(idle), unseen: { [uuid(1)]: true } })
  items.of = { [uuid(1)]: [ChatItem.parse({ kind: 'assistant', id: 'a', stageId: 's', revision: 0, at: 0, text: 'All **done**.', streaming: false })] }
  const page = draw()
  expect(page.textContent).toContain('All done.')
  const reply = async (text: string) => {
    await press(page, 'Follow up: A')
    const input = labelled(page, 'Reply: A')
    act(() => { handler(input, 'onChange')({ target: { value: text } }) })
    const form = elements(page, (each) => each.getAttribute('class') === 'overview-reply')[0]
    if (!form) throw new Error('no form')
    await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
    await pass(0)
  }
  fail = true
  await reply('Again, please')
  expect(page.textContent).toContain('A message did not go through')
  expect(useChatDeliveries.getState()[uuid(1)]?.map((each) => [each.text, each.phase])).toEqual([['Again, please', 'failed']])
  expect(coreOf(HERE).getState().unseen).toEqual({ [uuid(1)]: true })
  fail = false
  // The input is still open from before.
  act(() => { handler(labelled(page, 'Reply: A'), 'onChange')({ target: { value: 'Thanks' } }) })
  const form = elements(page, (each) => each.getAttribute('class') === 'overview-reply')[0]
  if (!form) throw new Error('no form')
  await act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }) })
  await pass(0)
  expect(here.params('conversations.send').at(-1)).toMatchObject({ id: uuid(1), text: 'Thanks' })
  expect(page.textContent).toContain('Replied · A')
  expect(coreOf(HERE).getState().unseen).toEqual({})
})
