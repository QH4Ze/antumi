import { createElement } from 'react'
import type { StateCreator } from 'zustand'
import { beforeEach, expect, it, vi } from 'vitest'
import { AgentAccounts, AgentProfile, Conversation, ModelProvider, SquadRun, Task, RpcRequest, createRpcClient, type ChatImage, type RpcConnection } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { chooseHandoffAccount, chooseHandoffModel, chooseHandoffProvider, proposeHandoff, useHandoffs } from '../chat-handoff'
import { handoffKept, handoffModelChoice, handoffTier, pickedTier, useComposerHandoff, type ComposerHandoff } from './ChatHandoff'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.mock('zustand', async (load) => {
  const zustand = await load<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  useHandoffs.setState({}, true)
})

it('offers no handoff for profile conversations, including an already pending handoff', () => {
  const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: 'Reviewer', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Review', titleLocked: false, agent: 'claude', profile, workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  proposeHandoff(conversation.id, 'codex')
  const render = (chat: Conversation) => renderToStaticMarkup(createElement(() => {
    const handoff = useComposerHandoff(chat)
    return JSON.stringify({ targets: handoff.targets, target: handoff.target })
  }))
  expect(render(conversation)).toBe('{&quot;targets&quot;:[],&quot;target&quot;:null}')
  expect(render({ ...conversation, profile: null })).toContain('codex')
})

function readHandoff(conversation: Conversation, images: ChatImage[]): ComposerHandoff {
  const results: ComposerHandoff[] = []
  renderToStaticMarkup(createElement(() => {
    results.push(useComposerHandoff(conversation, images))
    return null
  }))
  const result = results[0]
  if (!result) throw new Error('handoff did not render')
  return result
}

it.each([false, true])('sends composer images in a handoff (task: %s) and keeps a failed handoff ready to retry', async (taskChat) => {
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Review', titleLocked: false, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const task = Task.parse({ id: conversation.id, title: 'Review', details: 'Review this', agent: 'claude', status: 'running', repos: [{ path: '/project', worktreePath: '/project', branch: 'review', startRef: 'HEAD' }], dependsOn: [], conversationId: conversation.id, createdAt: 1, updatedAt: 1 })
  const chat = taskChat ? { ...conversation, taskId: task.id } : conversation
  const sent: ReturnType<typeof RpcRequest.parse>[] = []
  const client = createRpcClient((wire) => sent.push(RpcRequest.parse(JSON.parse(wire))))
  const rpc: RpcConnection = { ...client, features: ['handoff-images', 'task-handoff'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, tasks: taskChat ? { [task.id]: task } : {} })
  proposeHandoff(chat.id, 'codex')
  const images = [{ id: `${'a'.repeat(64)}.png`, width: 4, height: 3 }]
  const handoff = readHandoff(chat, images)
  expect(handoff.blocker).toBeNull()
  const sending = handoff.send('Look here')
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  const request = sent[0]!
  expect(request).toMatchObject({ method: taskChat ? 'tasks.handoff' : 'conversations.handoff', params: { note: 'Look here', images: [images[0]!.id] } })
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32000, message: 'failed to start' } }))
  expect(await sending).toBe(false)
  expect(useHandoffs.getState()[chat.id]?.agent).toBe('codex')
  const retrying = handoff.send('')
  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toMatchObject({ params: { note: '', images: [images[0]!.id] } })
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[1]!.id, result: taskChat ? { ...task, agent: 'codex' } : { ...chat, agent: 'codex' } }))
  expect(await retrying).toBe(true)
  expect(useHandoffs.getState()[chat.id]).toBeUndefined()
})

it('blocks image handoffs on older cores while still allowing a text-only handoff', async () => {
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Review', titleLocked: false, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const sent = vi.fn()
  const client = createRpcClient(sent)
  const rpc: RpcConnection = { ...client, features: ['chat-images'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc })
  proposeHandoff(conversation.id, 'codex')
  const handoff = readHandoff(conversation, [{ id: `${'a'.repeat(64)}.png`, width: 4, height: 3 }])
  expect(handoff.blocker).toContain('不支持带图片移交')
  expect(await handoff.send('Look here')).toBe(false)
  expect(sent).not.toHaveBeenCalled()
  expect(readHandoff(conversation, []).blocker).toBeNull()
})

it('holds a handoff with more images than the agent taking over takes', () => {
  const conversation = Conversation.parse({ id: '33333333-3333-4333-8333-333333333333', title: 'Review', titleLocked: false, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const images = Array.from({ length: 11 }, (_, index) => ({ id: `${index.toString(16).padStart(64, '0')}.png`, width: 4, height: 3 }))
  const connect = (features: string[]) => testCore.setState({ rpc: { ...createRpcClient(() => {}), features, close() {}, closed: new Promise(() => {}) } })
  proposeHandoff(conversation.id, 'codex')
  connect(['handoff-images', 'chat-image-limits'])
  expect(readHandoff(conversation, images).blocker).toBeNull()
  // An older core takes ten whoever the agent is.
  connect(['handoff-images'])
  expect(readHandoff(conversation, images).blocker).toContain('10')
})

it('sends the route the agent taking over would run on until the user chooses another', () => {
  const gateway = ModelProvider.parse({ id: 'gateway', name: 'Gateway', preset: 'custom', anthropic: { baseUrl: 'https://gateway.example.com', auth: 'auth_token', env: {} }, openai: null, models: [{ id: 'gw', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'gw', smallModel: 'gw', agents: ['claude'], hasKey: true, revision: 1, createdAt: 0, updatedAt: 0 })
  const relay = ModelProvider.parse({ id: 'relay', name: 'Relay', preset: 'custom', anthropic: null, openai: { responsesUrl: 'https://relay.example.com/v1', chatUrl: null }, models: [{ id: 'model', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'model', smallModel: 'model', agents: ['codex'], hasKey: true, revision: 1, createdAt: 0, updatedAt: 0 })
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Review', titleLocked: false, agent: 'codex', modelProvider: 'relay', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['handoff-provider'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, modelProviders: [gateway, relay] })
  proposeHandoff(conversation.id, 'claude')
  // The conversation's provider does not serve Claude, which goes on its own account as core routes
  // it, the conversation keeping its provider for Codex.
  expect(readHandoff(conversation, []).target?.options).not.toHaveProperty('modelProvider')
  expect(readHandoff(conversation, []).target?.route.provider).toBe('')
  chooseHandoffProvider(conversation.id, 'gateway')
  expect(readHandoff(conversation, []).target?.options).toMatchObject({ modelProvider: 'gateway' })
  expect(readHandoff(conversation, []).target?.route.provider).toBe('gateway')
  // A model picked afterwards keeps the provider.
  chooseHandoffModel(conversation.id, { model: 'gw' })
  expect(useHandoffs.getState()[conversation.id]).toMatchObject({ modelProvider: 'gateway', model: 'gw' })
  chooseHandoffProvider(conversation.id, null)
  expect(useHandoffs.getState()[conversation.id]).toEqual({ agent: 'claude', modelProvider: null })
  expect(readHandoff(conversation, []).target?.options).toMatchObject({ modelProvider: null })
  // An older core is sent no provider at all.
  testCore.setState({ rpc: { ...rpc, features: [] } })
  expect(readHandoff(conversation, []).target?.options).not.toHaveProperty('modelProvider')
})

const chat = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Review', titleLocked: false, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })

it('lists the agent at work first in the route menu, and none for a team member', () => {
  const handoff = readHandoff(chat, [])
  expect(handoff.agents.map((each) => each.value)).toEqual(['claude', ...handoff.targets])
  expect(handoff.targets).toContain('codex')
  const member = readHandoff(Conversation.parse({ ...chat, squadRunId: '33333333-3333-4333-8333-333333333333' }), [])
  expect(member).toMatchObject({ targets: [], agents: [] })
})

it('sends the speed and own account picked for the agent taking over only where core takes them', () => {
  const account = (id: string) => ({ id, agent: 'codex', label: null, email: `${id}@example.com`, plan: null, signedIn: true, createdAt: 0 })
  const accounts = AgentAccounts.parse({ accounts: [account('default'), account('work')], active: { codex: 'default' }, autoSwitch: false })
  const features = ['handoff-model', 'chat-service-tier', 'conversation-accounts']
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features: [...features, 'handoff-route'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, accounts })
  proposeHandoff(chat.id, 'codex')
  const target = readHandoff(chat, []).target
  expect(target?.route.accounts.map((each) => each.value)).toEqual(['', 'default', 'work'])
  // Nothing picked is the default speed and the active account, as the menu shows them.
  expect(target?.options).toMatchObject({ serviceTier: null, account: null })
  target?.route.onAccount('work')
  expect(useHandoffs.getState()[chat.id]).toEqual({ agent: 'codex', account: 'work' })
  expect(readHandoff(chat, []).target?.options).toMatchObject({ account: 'work' })
  testCore.setState({ rpc: { ...rpc, features } })
  const older = readHandoff(chat, []).target
  expect(older?.route.accounts).toEqual([])
  expect(older?.options).not.toHaveProperty('serviceTier')
  expect(older?.options).not.toHaveProperty('account')
})

it('shows the account core keeps for the agent taking over and leaves it to core until another is picked', () => {
  const account = (id: string) => ({ id, agent: 'codex', label: null, email: `${id}@example.com`, plan: null, signedIn: true, createdAt: 0 })
  const accounts = AgentAccounts.parse({ accounts: [account('default'), account('work')], active: { codex: 'default' }, autoSwitch: false })
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['handoff-model', 'chat-service-tier', 'conversation-accounts', 'handoff-route'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, accounts })
  const keeping = Conversation.parse({ ...chat, agentChoices: { codex: { account: 'work', serviceTier: 'priority' } } })
  proposeHandoff(chat.id, 'codex')
  const target = readHandoff(keeping, []).target
  expect(target?.route.account).toBe('work')
  expect(target?.options).not.toHaveProperty('account')
  target?.route.onAccount('')
  expect(readHandoff(keeping, []).target?.options).toMatchObject({ account: null })
})

it('sends only what differs from what core keeps for the agent, and the default to an older core', () => {
  const same = (value: string | null) => value
  // Kept: shown, and left to core.
  expect(handoffKept(undefined, 'priority', true, same)).toEqual({ shown: 'priority' })
  expect(handoffKept(undefined, undefined, true, same)).toEqual({ shown: null })
  // Kept but no longer taken, by the model or the accounts: shown and sent as the default.
  expect(handoffKept(undefined, 'priority', true, () => null)).toEqual({ shown: null, send: null })
  // Picked, the default too: sent.
  expect(handoffKept('default', 'priority', true, same)).toEqual({ shown: 'default', send: 'default' })
  expect(handoffKept(null, 'priority', true, same)).toEqual({ shown: null, send: null })
  // An older core reports nothing kept: the default, sent so the agent starts as shown.
  expect(handoffKept(undefined, undefined, false, same)).toEqual({ shown: null, send: null })
})

it('keeps the account through a model pick and drops the model with another account', () => {
  proposeHandoff(chat.id, 'codex')
  chooseHandoffAccount(chat.id, 'work')
  chooseHandoffModel(chat.id, { model: 'gpt-6', effort: 'high', serviceTier: 'priority' })
  expect(useHandoffs.getState()[chat.id]).toEqual({ agent: 'codex', account: 'work', model: 'gpt-6', effort: 'high', serviceTier: 'priority' })
  chooseHandoffAccount(chat.id, null)
  expect(useHandoffs.getState()[chat.id]).toEqual({ agent: 'codex', account: null })
})

it('drops an effort or speed the next model does not take, as a new conversation does', () => {
  const tiers = [{ id: 'priority', name: 'Fast', description: '' }]
  const fast = { id: 'fast', efforts: ['high'], serviceTiers: tiers }
  const plain = { id: 'plain', efforts: ['low'] }
  expect(handoffModelChoice(fast, { effort: 'high' }, 'priority')).toEqual({ model: 'fast', effort: 'high', serviceTier: 'priority' })
  expect(handoffModelChoice(plain, { effort: 'high' }, 'priority')).toEqual({ model: 'plain', serviceTier: null })
  expect(handoffTier(fast, 'priority')).toBe('priority')
  expect(handoffTier({ serviceTiers: [] }, 'priority')).toBeNull()
  // Off on its own account is its own speed again; on a provider, Standard is a pick of its own.
  expect(pickedTier('default', false)).toBeUndefined()
  expect(pickedTier('default', true)).toBe('default')
  expect(pickedTier('inherit', true)).toBeUndefined()
})

it('hands a team member’s work over through its team, and only once it has stopped', async () => {
  const runId = '33333333-3333-4333-8333-333333333333'
  const member = { id: '44444444-4444-4444-8444-444444444444', name: 'Build', agent: 'claude' as const, capability: 'develop' as const }
  const leader = { ...member, id: '55555555-5555-4555-8555-555555555555', name: 'Lead' }
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Build', titleLocked: false, agent: 'claude', squadRunId: runId, workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const work = { id: '66666666-6666-4666-8666-666666666666', memberId: member.id, conversationId: conversation.id, instruction: 'Build it', capability: 'develop' as const, state: 'running' as const, result: null, error: null, delivered: false, createdAt: 1, updatedAt: 1 }
  const run = (state: 'running' | 'failed' | 'completed') => SquadRun.parse({ id: runId, taskId: 'task', squad: { id: '77777777-7777-4777-8777-777777777777', name: 'Team', leaderId: leader.id, members: [leader, member], archivedAt: null, createdAt: 1, updatedAt: 1 },
    leaderConversationId: null, state: 'running', permissionMode: 'ask', allowBypass: false, summary: null, works: [{ ...work, state }], createdAt: 1, updatedAt: 1 })
  const sent: ReturnType<typeof RpcRequest.parse>[] = []
  const client = createRpcClient((wire) => sent.push(RpcRequest.parse(JSON.parse(wire))))
  const connect = (features: string[]): RpcConnection => ({ ...client, features, close() {}, closed: new Promise(() => {}) })
  proposeHandoff(conversation.id, 'codex')
  testCore.setState({ rpc: connect(['handoff-model']), squadRuns: { [runId]: run('failed') } })
  // An older core keeps a member on its agent.
  expect(readHandoff(conversation, []).targets).toEqual([])
  testCore.setState({ rpc: connect(['handoff-model', 'handoff-mode', 'squad-member-handoff']), squadRuns: { [runId]: run('running') } })
  expect(readHandoff(conversation, []).blocker).toBe('成员正在工作，先停止它再移交')
  testCore.setState({ squadRuns: { [runId]: run('completed') } })
  expect(readHandoff(conversation, []).blocker).toBe('这项工作已经完成，不用移交')
  testCore.setState({ squadRuns: { [runId]: run('failed') } })
  const handoff = readHandoff(conversation, [])
  expect(handoff).toMatchObject({ blocker: null, stopsRunning: false, target: { agent: 'codex', modes: [] } })
  const sending = handoff.send('Out of credits')
  await vi.waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0]).toMatchObject({ method: 'squads.handoffMember', params: { id: conversation.id, agent: 'codex', note: 'Out of credits' } })
  client.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]!.id, result: run('failed') }))
  expect(await sending).toBe(true)
  expect(useHandoffs.getState()[conversation.id]).toBeUndefined()
})

it('offers a saved agent’s team member a handoff too, and a saved agent’s own conversation none', () => {
  const runId = '33333333-3333-4333-8333-333333333333'
  const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: 'Builder', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })
  const member = { id: '44444444-4444-4444-8444-444444444444', name: 'Build', agent: 'claude' as const, capability: 'develop' as const, profileId: profile.id, profile }
  const leader = { id: '55555555-5555-4555-8555-555555555555', name: 'Lead', agent: 'claude' as const, capability: 'readOnly' as const }
  const conversation = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'Build', titleLocked: false, agent: 'claude', profile, squadRunId: runId, workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  const work = { id: '66666666-6666-4666-8666-666666666666', memberId: member.id, conversationId: conversation.id, instruction: 'Build it', capability: 'develop' as const, state: 'failed' as const, result: null, error: 'Limit reached', delivered: true, createdAt: 1, updatedAt: 1 }
  const run = SquadRun.parse({ id: runId, taskId: 'task', squad: { id: '77777777-7777-4777-8777-777777777777', name: 'Team', leaderId: leader.id, members: [leader, member], archivedAt: null, createdAt: 1, updatedAt: 1 },
    leaderConversationId: null, state: 'running', permissionMode: 'ask', allowBypass: false, summary: null, works: [work], createdAt: 1, updatedAt: 1 })
  const client = createRpcClient(() => {})
  testCore.setState({ rpc: { ...client, features: ['handoff-model', 'handoff-mode', 'squad-member-handoff'], close() {}, closed: new Promise(() => {}) }, squadRuns: { [runId]: run } })
  proposeHandoff(conversation.id, 'codex')
  expect(readHandoff(conversation, [])).toMatchObject({ blocker: null, target: { agent: 'codex', modes: [] } })
  expect(readHandoff(conversation, []).targets).toContain('codex')
  expect(readHandoff({ ...conversation, squadRunId: null }, []).targets).toEqual([])
})
