import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRpcClient, type Conversation, type RpcConnection } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { tellHostLinks } from './host-links'
import { coreOf, registerHost, removeHost } from './hosts'
import { t } from './i18n'
import { openLinkedConversation } from './linked-conversation'
import { seedConversation, seedDiscussion, seedTask, testCore } from './test-host'
import { useWindow } from './window-store'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
})

const ID = '0a1b2c3d-1111-4222-8333-444455556666'
const OTHER = '9f8e7d6c-2222-4333-8444-555566667777'
const SERVER: HostKey = 'ssh:dev@box'
const NOT_FOUND = { error: { code: -32000, message: 'none', data: { reason: 'conversation-not-found' } } }

// Connected, and answering whatever it is asked with this.
function connect(host: HostKey, answer: { result: Conversation } | typeof NOT_FOUND = NOT_FOUND) {
  const client = createRpcClient((frame) => queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(frame).id, ...answer }))))
  const rpc: RpcConnection = { ...client, features: [], close() {}, closed: new Promise(() => {}) }
  coreOf(host).setState({ rpc, connection: 'connected' })
}
const shown = () => useWindow.getState().selectedConversationId
const said = () => useWindow.getState().error

beforeEach(() => {
  vi.useFakeTimers()
  testCore.setState({ rpc: null, connection: 'connecting', conversations: {}, tasks: {}, discussions: {} })
  useWindow.setState({ selectedConversationId: null, selectedId: null, selectedDiscussionId: null, section: 'conversations', error: null })
  tellHostLinks([{ key: 'local', name: null, state: 'up' }])
})
afterEach(() => {
  vi.runAllTimers()
  removeHost(SERVER)
  vi.useRealTimers()
})

it('opens a listed conversation at once, archived or not', () => {
  const conversation = seedConversation(ID)
  testCore.setState({ conversations: { [ID]: { ...conversation, archivedAt: 5 } } })
  openLinkedConversation(ID)
  expect(shown()).toBe(ID)
  expect(said()).toBeNull()
})

it('waits for a core that is still coming up', () => {
  openLinkedConversation(ID)
  expect(shown()).toBeNull()
  seedConversation(ID)
  expect(shown()).toBe(ID)
  vi.runAllTimers()
  expect(said()).toBeNull()
})

it('opens the last link clicked, not one still looked for', () => {
  openLinkedConversation(ID)
  openLinkedConversation(OTHER)
  seedConversation(OTHER)
  seedConversation(ID)
  expect(shown()).toBe(OTHER)
})

it('says a conversation is gone as soon as every host has answered', async () => {
  connect('local')
  openLinkedConversation(ID)
  await vi.advanceTimersByTimeAsync(0)
  expect(shown()).toBeNull()
  expect(said()).toBe(t('ConversationReference.linkNotFound'))
})

it('names a host that did not come up in time', async () => {
  registerHost(SERVER)
  connect('local')
  openLinkedConversation(ID)
  await vi.advanceTimersByTimeAsync(1000)
  expect(said()).toBeNull()
  await vi.runAllTimersAsync()
  expect(said()).toBe(t('ConversationReference.linkNotReached', { hosts: 'box' }))
})

it('names a host that is switched off, without waiting for it', async () => {
  tellHostLinks([{ key: 'local', name: null, state: 'up' }, { key: SERVER, name: 'Build box', state: 'off' }])
  connect('local')
  openLinkedConversation(ID)
  await vi.advanceTimersByTimeAsync(0)
  expect(said()).toBe(t('ConversationReference.linkNotReached', { hosts: 'Build box' }))
})

it('finds it on another host', async () => {
  registerHost(SERVER)
  connect('local')
  openLinkedConversation(ID)
  await vi.advanceTimersByTimeAsync(0)
  const conversation = seedConversation(ID)
  testCore.setState({ conversations: {} })
  coreOf(SERVER).setState({ conversations: { [ID]: conversation } })
  expect(shown()).toBe(ID)
  expect(said()).toBeNull()
})

it('opens the task or the group a conversation belongs to', async () => {
  const conversation = seedConversation(ID)
  const task = seedTask(OTHER)
  testCore.setState({ tasks: { [OTHER]: { ...task, conversationId: ID } }, conversations: { [ID]: { ...conversation, taskId: OTHER } } })
  openLinkedConversation(ID)
  expect(useWindow.getState()).toMatchObject({ section: 'tasks', selectedId: OTHER, view: 'chat' })

  testCore.setState({ conversations: {} })
  seedDiscussion(OTHER)
  const member: Conversation = { ...conversation, discussionId: OTHER }
  connect('local', { result: member })
  openLinkedConversation(ID)
  await vi.advanceTimersByTimeAsync(0)
  expect(useWindow.getState().selectedDiscussionId).toBe(OTHER)
})

it('opens a delegated conversation itself, not its caller', () => {
  const caller = seedConversation(OTHER)
  testCore.setState({ conversations: { [OTHER]: caller, [ID]: { ...caller, id: ID, parentConversationId: OTHER } } })
  openLinkedConversation(ID)
  expect(shown()).toBe(ID)
})
