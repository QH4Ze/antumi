import { describe, expect, it, vi } from 'vitest'
import { agentDescriptor, handoffMessage, PluginConversation, PluginManifest, PLUGIN_TEXT_LIMIT, PLUGIN_TOOL_EXCERPT, type AgentProfile, type ChatItem, type Conversation } from '@antumi/protocol'
import { itemsPage, pluginChatItem, pluginConversation, pluginConversationMethods, pluginSendBlocker, pluginStartMode, type PluginConversationDeps } from './plugin-conversations'
import { PluginHost } from './plugin-host'
import { PluginRateLimits } from './plugin-rate-limits'
import { Rejection } from './rejection'

const ID = '00000000-0000-4000-8000-000000000001'
const conversation = (patch: Partial<Conversation> = {}): Conversation => ({
  id: ID, title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/code/app', projectPaths: ['/code/app'], managedWorkspace: false,
  sessionId: 's1', createdAt: 1, updatedAt: 2, chat: { turn: 'idle' }, ...patch
})
const manifest = (scopes: string[]) => PluginManifest.parse({
  id: 'acme.board', version: '1.0.0', engines: { antumi: '>=0.1.0' }, entry: { runtime: 'node', main: 'main.mjs' },
  contributes: { sources: [], pages: [{ id: 'p', label: 'P', entry: 'page/index.html' }] }, access: { antumi: scopes.map((scope) => ({ scope })) }
})
const base = { stageId: 's1', revision: 1, at: 1 }
const channel = (open?: boolean): Conversation['channel'] => ({ channelId: ID, platform: 'slack', asker: 'U1', place: 'C1', ...(open === undefined ? {} : { open }) })
const profile: AgentProfile = {
  id: '00000000-0000-4000-8000-0000000000aa', name: 'Reviewer', description: '', instructions: 'secret instructions', agent: 'codex', model: 'gpt-x', effort: 'high',
  modelProvider: 'my-key', capability: 'develop', delegationMode: null, skills: null, mcpServers: null, callableProfiles: [], callableSquads: [], audience: 'user',
  archivedAt: null, createdAt: 1, updatedAt: 1
}

// A conversation service as the plugin group sees it, with the unattended path beside it to show
// it is never taken.
function fakeChats(found: Conversation = conversation()) {
  const order: string[] = []
  const chats = {
    list: vi.fn((_tasks?: boolean) => [found]),
    get: vi.fn((id: string) => { if (id !== found.id) throw new Rejection('conversation-not-found'); return found }),
    chatPage: vi.fn((): { items: ChatItem[]; before: string | null } => ({ items: [], before: null })),
    attend: vi.fn(() => { order.push('attend') }),
    continue: vi.fn(async () => { order.push('continue'); return found }),
    send: vi.fn(async () => { order.push('send') }),
    create: vi.fn(async (..._args: Parameters<PluginConversationDeps['chats']['create']>) => found),
    discardFailed: vi.fn(async (_id: string) => {}),
    rename: vi.fn(() => found),
    setArchived: vi.fn(async () => found),
    setOption: vi.fn(async () => {}),
    handoff: vi.fn(async (..._args: Parameters<PluginConversationDeps['chats']['handoff']>) => { order.push('handoff'); return found }),
    startModesFor: vi.fn(async () => ['ask' as const, 'acceptEdits' as const, 'bypass' as const]),
    runScheduled: vi.fn(),
    markUnattended: vi.fn(),
    markHeld: vi.fn()
  }
  return { chats, order }
}

function setup(found?: Conversation, settings: ReturnType<PluginConversationDeps['settings']> = {}, held: AgentProfile['delegationMode'] = null) {
  const { chats, order } = fakeChats(found)
  const origins = { recordMessage: vi.fn(() => { order.push('record') }), forgetMessage: vi.fn(), messagePlugin: vi.fn((_id: string, ref: string) => (ref === 'r1' ? 'acme.board' : null)) }
  const readyTask = vi.fn(async (_taskId: string, _id: string) => { order.push('ready') })
  const host = new PluginHost()
  host.register(pluginConversationMethods({
    chats, origins, settings: () => settings, recentProjects: () => ['/code/app'], pickedFolders: (id) => id === 'acme.notes' ? ['/notes'] : [], limits: new PluginRateLimits(),
    readyTask, interrupt: async () => {}, archiveQuestion: async () => null,
    profiles: { saved: (id) => (id === profile.id ? profile : null), heldMode: async () => held }
  }))
  const call = (method: string, params: unknown, scopes = ['conversations:read', 'conversations:content', 'conversations:send'], id?: string) => host.call({ manifest: { ...manifest(scopes), ...(id ? { id } : {}) }, signal: AbortSignal.timeout(5000) }, method, params)
  return { chats, order, origins, readyTask, call }
}

describe('plugin conversations', () => {
  it('maps a conversation to titles and state only', () => {
    const full = conversation({
      profile, chatOptions: { permissionMode: 'bypass', model: 'opus', effort: 'max', account: 'work@example.test' }, modelProvider: 'my-key',
      chat: { turn: 'awaiting', suggestion: 'say yes', request: { requestId: 'q1', kind: 'approval', tool: 'Bash', title: 'rm -rf', decisions: ['allow', 'deny'], open: 1 } },
      lastTurn: { stageId: 's1', id: 'turn:r1', state: 'failed' }, taskId: 't1', pinnedAt: 5, plugin: 'acme.board'
    })
    const mapped = pluginConversation(full)
    expect(mapped).toEqual({
      id: ID, title: 'Chat', agent: 'claude', profileName: 'Reviewer', projects: ['/code/app'], taskId: 't1', routineId: null,
      state: 'waiting', lastTurn: 'failed', archived: false, pinned: true, source: null, plugin: 'acme.board', readOnly: false, model: 'opus', createdAt: 1, updatedAt: 2
    })
    expect(Object.keys(mapped).sort()).toEqual(Object.keys(PluginConversation.shape).sort())
    // One that only reads says so, a team's leader (read-only by its brief alone, in a task) does not.
    expect(pluginConversation(conversation({ workspaceReadOnly: true, readOnlyByInstruction: true })).readOnly).toBe(true)
    expect(pluginConversation(conversation({ workspaceReadOnly: true, readOnlyByInstruction: true, taskId: 't1' })).readOnly).toBe(false)
    expect(JSON.stringify(mapped)).not.toMatch(/bypass|work@|my-key|secret instructions|rm -rf|say yes/)
    // A folder Antumi made is no project, and no path of the machine's is given for it.
    expect(pluginConversation(conversation({ managedWorkspace: true, workspacePath: '/home/me/.antumi/sessions/x/workspace', projectPaths: [] })).projects).toEqual([])
  })

  it.each([
    { patch: { sessionId: null }, state: 'stopped' },
    { patch: { sessionId: null, starting: true }, state: 'starting' },
    { patch: { chat: { turn: 'running' as const } }, state: 'running' },
    { patch: { chat: { turn: 'awaiting' as const } }, state: 'waiting' },
    { patch: { chat: null }, state: 'idle' }
  ])('reads its state as $state', ({ patch, state }) => {
    expect(pluginConversation(conversation(patch)).state).toBe(state)
  })

  it('gives what was said without reasoning, raw tool output or image bytes', () => {
    const items: ChatItem[] = [
      { ...base, id: 'u:r1', kind: 'user', text: 'x'.repeat(PLUGIN_TEXT_LIMIT + 5), images: [{ id: 'img', width: 1, height: 1 }] },
      { ...base, id: 'u:mine', kind: 'user', text: 'mine', images: [] },
      { ...base, id: 'th', kind: 'reasoning', text: 'private thoughts', streaming: false },
      { ...base, id: 'a', kind: 'assistant', text: 'answer', streaming: true },
      { ...base, id: 't', kind: 'tool', name: 'Bash', title: 'cat .env', description: null, input: 'cat .env', status: 'done', output: 'K'.repeat(5000), diffs: [] },
      { ...base, id: 'turn:r1', kind: 'turn', state: 'completed', error: null, durationMs: 9, usage: { input: 3, output: 4 } },
      { ...base, id: 'turn:x', kind: 'turn', state: 'failed', error: 'boom', durationMs: null, usage: { total: 7 }, failureReason: 'credentials-invalid' }
    ]
    const plugin = (ref: string) => (ref === 'r1' ? 'acme.board' : null)
    const mapped = items.map((item) => pluginChatItem(item, plugin))
    expect(mapped[0]).toMatchObject({ kind: 'user', truncated: true, images: 1, plugin: 'acme.board' })
    expect(mapped[0] && 'text' in mapped[0] && mapped[0].text.length).toBe(PLUGIN_TEXT_LIMIT)
    expect(mapped[1]).toEqual({ kind: 'user', id: 'u:mine', at: 1, text: 'mine', truncated: false, images: 0 })
    // The words Antumi puts before what is said to an agent taking over are not the message's.
    expect(pluginChatItem({ ...base, id: 'u:h', kind: 'user', text: handoffMessage('/tmp/handoff.md', 'go on'), images: [] }, plugin)).toMatchObject({ text: 'go on' })
    expect(mapped[2]).toBeNull()
    expect(mapped[3]).toEqual({ kind: 'assistant', id: 'a', at: 1, text: 'answer', truncated: false, streaming: true })
    expect(mapped[4]).toMatchObject({ kind: 'tool', name: 'Bash', summary: 'cat .env', status: 'done', truncated: true })
    expect(mapped[4] && 'excerpt' in mapped[4] && mapped[4].excerpt?.length).toBe(PLUGIN_TOOL_EXCERPT)
    expect(mapped[4]).not.toHaveProperty('input')
    expect(mapped[5]).toEqual({ kind: 'turn', id: 'turn:r1', at: 1, state: 'completed', durationMs: 9, failure: null, usage: { input: 3, output: 4, total: 7 } })
    expect(mapped[6]).toMatchObject({ state: 'failed', failure: 'credentials-invalid', usage: { input: null, output: null, total: 7 } })
    expect(pluginChatItem({ ...base, id: 'q', kind: 'notice', level: 'info', text: 'n' } as const satisfies ChatItem, plugin)).toBeNull()
  })

  it('pages back from the newest with a cursor, by count and by bytes', () => {
    const stage = (id: string, count: number, size = 10): ChatItem[] => Array.from({ length: count }, (_, index) => ({ ...base, stageId: id, id: `${id}-${index}`, kind: 'assistant', text: 'y'.repeat(size), streaming: false }))
    const stages = { s1: stage('s1', 3), s2: stage('s2', 4) }
    // As chatPage reads: a stage up to an item, else whole stages before one.
    const read = (before?: string, item?: string) => {
      if (before === undefined) return { items: [...stages.s1, ...stages.s2], before: null }
      if (before === 's2' && item !== undefined) return { items: [...stages.s1, ...stages.s2.slice(0, stages.s2.findIndex((each) => each.id === item))], before: null }
      if (before === 's1' && item !== undefined) return { items: stages.s1.slice(0, stages.s1.findIndex((each) => each.id === item)), before: null }
      throw new Error(`unexpected read ${before} ${item}`)
    }
    const map = (item: ChatItem) => pluginChatItem(item, () => null)
    const first = itemsPage(read, map, 3)
    expect(first.items.map((item) => item.id)).toEqual(['s2-1', 's2-2', 's2-3'])
    expect(first.before).toBe('s2/s2-1')
    const second = itemsPage(read, map, 3, first.before ?? undefined)
    expect(second.items.map((item) => item.id)).toEqual(['s1-1', 's1-2', 's2-0'])
    const third = itemsPage(read, map, 3, second.before ?? undefined)
    expect(third).toEqual({ items: [expect.objectContaining({ id: 's1-0' })], before: null })
    // Big items: cut by bytes, never empty.
    const big = { s1: stage('s1', 3, PLUGIN_TEXT_LIMIT), s2: [] }
    const page = itemsPage(() => ({ items: big.s1, before: 'older' }), map, 100)
    expect(page.items.length).toBeGreaterThan(0)
    expect(page.items.length).toBeLessThan(100)
    expect(itemsPage(() => ({ items: [], before: 'older' }), map, 5)).toEqual({ items: [], before: 'older' })
  })

  it.each([
    { patch: { channel: channel(true) }, reason: 'channel-managed' },
    { patch: { taskId: 't1' }, reason: 'task-conversation' },
    { patch: { archivedAt: 1 }, reason: 'conversation-archived' },
    { patch: { helperOf: ID }, reason: 'helper-conversation' },
    { patch: { parentConversationId: ID }, reason: 'agent-call-managed' },
    { patch: { squadRunId: ID }, reason: 'squad-managed' },
    { patch: { discussionId: ID }, reason: 'discussion-member' },
    { patch: { autoInvestigationId: ID }, reason: 'source-run-managed' },
    { patch: { preparing: { step: 'issue' as const, error: null } }, reason: 'conversation-preparing' },
    { patch: { routineId: ID }, reason: null },
    { patch: {}, reason: null }
  ])('refuses to send where the user could not type: $reason', ({ patch, reason }) => {
    expect(pluginSendBlocker(conversation(patch))).toBe(reason)
  })

  it('sends in the conversation\'s own mode, waiting for the user, never as a run nobody watches', async () => {
    const { chats, order, origins, call } = setup()
    const sent = await call('conversations.send', { id: ID, text: 'please review' })
    expect(sent).toEqual({ result: { ok: true, ref: expect.any(String) } })
    const ref = 'result' in sent && sent.result && typeof sent.result === 'object' && 'ref' in sent.result ? sent.result.ref : null
    expect(order).toEqual(['attend', 'record', 'continue', 'send'])
    expect(origins.recordMessage).toHaveBeenCalledWith('acme.board', ID, ref)
    // Queued behind a running turn, not steered into it; no mode is passed anywhere.
    expect(chats.send).toHaveBeenCalledWith(ID, 'please review', [], true, false, ref)
    expect(chats.continue).toHaveBeenCalledWith(ID)
    expect(chats.runScheduled).not.toHaveBeenCalled()
    expect(chats.markUnattended).not.toHaveBeenCalled()
    expect(chats.markHeld).not.toHaveBeenCalled()
    // A mode in the params is no param of the method.
    expect(await call('conversations.send', { id: ID, text: 'x', permissionMode: 'bypass' })).toMatchObject({ result: { ok: true } })
    expect(chats.send).toHaveBeenLastCalledWith(ID, 'x', [], true, false, expect.any(String))
  })

  it('sends into a task\'s conversation once the task has readied it, and not where the task refuses', async () => {
    const { chats, order, readyTask, call } = setup(conversation({ taskId: 't1' }))
    expect(await call('conversations.send', { id: ID, text: 'checks failed' })).toMatchObject({ result: { ok: true } })
    expect(readyTask).toHaveBeenCalledWith('t1', ID)
    // Never continued as a conversation of its own would be.
    expect(order).toEqual(['ready', 'attend', 'record', 'send'])
    readyTask.mockRejectedValue(new Rejection('task-finished', 'done'))
    expect(await call('conversations.send', { id: ID, text: 'x' })).toEqual({ result: { ok: false, reason: 'task-finished', message: 'done' } })
    expect(await call('conversations.send', { id: ID, text: 'x' }, ['conversations:send'])).toMatchObject({ result: { ok: false, reason: 'conversation-unavailable' } })
    expect(chats.send).toHaveBeenCalledTimes(1)
  })

  it('hands a conversation it opened to another agent, in the mode the chat is in', async () => {
    const own = (patch: Partial<Conversation> = {}, settings = {}) => setup(conversation({ plugin: 'acme.board', chatOptions: { permissionMode: 'acceptEdits', model: null, effort: null }, ...patch }), settings)
    const { chats, order, origins, call } = own()
    const sent = await call('conversations.handoff', { id: ID, agent: 'codex', text: 'go on', model: 'gpt-x' })
    expect(sent).toEqual({ result: { ok: true, ref: expect.any(String) } })
    expect(order).toEqual(['attend', 'record', 'handoff'])
    const ref = origins.recordMessage.mock.calls[0]?.at(2)
    // Never over a turn that runs, which the service refuses.
    expect(chats.handoff).toHaveBeenCalledWith(ID, 'codex', 'go on', false, undefined, { permissionMode: 'acceptEdits', model: 'gpt-x', ref })
    chats.handoff.mockRejectedValueOnce(new Rejection('conversation-running', 'at work'))
    expect(await call('conversations.handoff', { id: ID, agent: 'codex', text: 'go on' })).toEqual({ result: { ok: false, reason: 'conversation-running', message: 'at work' } })
    expect(origins.forgetMessage).toHaveBeenCalledTimes(1)
    // A mode the next agent lacks gives way to that agent's own, not to a default that allows everything.
    const planning = own({ chatOptions: { permissionMode: 'plan', model: null, effort: null } }, { defaultPermissionMode: 'bypass' })
    await planning.call('conversations.handoff', { id: ID, agent: 'codex', text: 'go on' })
    expect(planning.chats.handoff.mock.calls[0]?.at(5)).not.toMatchObject({ permissionMode: 'bypass' })
    const reading = own({ workspaceReadOnly: true, readOnlyByInstruction: true })
    await reading.call('conversations.handoff', { id: ID, agent: 'codex', text: 'go on' })
    expect(reading.chats.handoff.mock.calls[0]?.at(5)).toMatchObject({ permissionMode: agentDescriptor('codex').readOnlyMode })
  })

  it.each([
    { name: 'the user\'s own', patch: { plugin: undefined }, reason: 'conversation-unavailable' },
    { name: 'another plugin\'s', patch: { plugin: 'other.plugin' }, reason: 'conversation-unavailable' },
    { name: 'a saved agent\'s', patch: { profile }, reason: 'profile-managed' },
    { name: 'a task\'s', patch: { taskId: 't1' }, reason: 'task-conversation' },
    { name: 'one put away', patch: { archivedAt: 1 }, reason: 'conversation-archived' },
    { name: 'one with that agent already', patch: { agent: 'codex' as const }, reason: 'conversation-same-agent' },
    { name: 'one to an agent turned off', patch: {}, reason: 'agent-disabled', settings: { disabledAgents: ['codex' as const] } }
  ])('hands over no conversation of $name', async ({ patch, reason, settings = {} }) => {
    const { chats, call } = setup(conversation({ plugin: 'acme.board', ...patch }), settings)
    expect(await call('conversations.handoff', { id: ID, agent: 'codex', text: 'go on' })).toMatchObject({ result: { ok: false, reason } })
    expect(chats.handoff).not.toHaveBeenCalled()
  })

  it('forgets a message that never went, and refuses where the service does', async () => {
    const { chats, origins, call } = setup()
    chats.send.mockRejectedValueOnce(new Rejection('chat-busy', 'busy'))
    expect(await call('conversations.send', { id: ID, text: 'hi' })).toEqual({ result: { ok: false, reason: 'chat-busy', message: 'busy' } })
    expect(origins.forgetMessage).toHaveBeenCalled()
    const locked = setup(conversation({ channel: channel() }))
    // One locked down for a chat platform is not there for a plugin.
    expect(await locked.call('conversations.send', { id: ID, text: 'hi' })).toMatchObject({ error: { code: 'not-found' } })
    expect(await locked.call('conversations.get', { id: ID })).toMatchObject({ error: { code: 'not-found' } })
    expect(await locked.call('conversations.items', { id: ID })).toMatchObject({ error: { code: 'not-found' } })
    expect(locked.chats.send).not.toHaveBeenCalled()
    const archived = setup(conversation({ archivedAt: 1 }))
    expect(await archived.call('conversations.send', { id: ID, text: 'hi' })).toMatchObject({ result: { ok: false, reason: 'conversation-archived' } })
    // Without conversations:read, why says nothing of what a conversation is, unless the plugin opened it.
    expect(await archived.call('conversations.send', { id: ID, text: 'hi' }, ['conversations:send'])).toMatchObject({ result: { ok: false, reason: 'conversation-unavailable' } })
    const own = setup(conversation({ archivedAt: 1, plugin: 'acme.board' }))
    expect(await own.call('conversations.send', { id: ID, text: 'hi' }, ['conversations:send'])).toMatchObject({ result: { ok: false, reason: 'conversation-archived' } })
    expect(archived.chats.attend).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'a helper', patch: { helperOf: ID } },
    { name: 'a group chat member', patch: { discussionId: ID } },
    { name: 'a team member', patch: { squadRunId: ID } },
    { name: 'a delegated member', patch: { parentConversationId: ID } }
  ])('keeps $name, which the list leaves out, from every read by id', async ({ patch }) => {
    const hidden = setup(conversation(patch))
    for (const [method, params] of [['conversations.get', { id: ID }], ['conversations.items', { id: ID }], ['conversations.send', { id: ID, text: 'hi' }]] as const) {
      expect(await hidden.call(method, params)).toMatchObject({ error: { code: 'not-found', message: `没有会话 ${ID}` } })
    }
    expect(hidden.chats.chatPage).not.toHaveBeenCalled()
    expect(hidden.chats.send).not.toHaveBeenCalled()
    expect(await hidden.call('conversations.list', {})).toEqual({ result: { conversations: [], total: 0 } })
  })

  it('tells a stale page cursor apart from a conversation that is gone', async () => {
    const { chats, call } = setup()
    chats.chatPage.mockImplementationOnce(() => { throw new Rejection('chat-item-not-found', 'no chat item') })
    expect(await call('conversations.items', { id: ID, before: 's1/u:1' })).toMatchObject({ error: { code: 'invalid-params', message: expect.stringContaining('最新一页') } })
    chats.chatPage.mockImplementationOnce(() => { throw new Rejection('stage-not-found', 'no stage') })
    expect(await call('conversations.items', { id: ID, before: 's0' })).toMatchObject({ error: { code: 'invalid-params' } })
    chats.chatPage.mockImplementationOnce(() => { throw new Rejection('conversation-not-found') })
    expect(await call('conversations.items', { id: ID, before: 's0' })).toMatchObject({ error: { code: 'not-found', message: `没有会话 ${ID}` } })
  })

  it('holds a plugin to 30 messages an hour', async () => {
    const { call } = setup()
    for (let index = 0; index < 30; index++) await call('conversations.send', { id: ID, text: `m${index}` })
    expect(await call('conversations.send', { id: ID, text: 'more' })).toMatchObject({ error: { code: 'rate-limited' } })
  })

  it.each([
    { name: 'the agent\'s default', agent: 'claude' as const, choice: { held: null, profile: null, globalDefault: null, offered: ['ask', 'acceptEdits', 'bypass'] as const }, mode: 'ask' },
    { name: 'the user\'s default', agent: 'claude' as const, choice: { held: null, profile: null, globalDefault: 'acceptEdits' as const, offered: ['ask', 'acceptEdits'] as const }, mode: 'acceptEdits' },
    { name: 'a default the agent lacks', agent: 'claude' as const, choice: { held: null, profile: null, globalDefault: 'bypass' as const, offered: ['ask', 'acceptEdits'] as const }, mode: 'ask' },
    { name: 'the mode the agent is held to', agent: 'codex' as const, choice: { held: 'readOnly' as const, profile: { capability: 'develop' as const }, globalDefault: 'bypass' as const, offered: ['readOnly', 'ask'] as const }, mode: 'readOnly' },
    { name: 'an agent that only reads', agent: 'codex' as const, choice: { held: null, profile: { capability: 'readOnly' as const }, globalDefault: 'bypass' as const, offered: [] as const }, mode: 'readOnly' },
    { name: 'reading only where the plugin asks, over the mode the agent is held to', agent: 'codex' as const, choice: { held: 'bypass' as const, profile: { capability: 'develop' as const }, globalDefault: 'bypass' as const, offered: ['readOnly', 'ask', 'bypass'] as const, readOnly: true }, mode: 'readOnly' },
    { name: 'the user\'s default where the agent has no read-only mode to be asked for', agent: 'kimi' as const, choice: { held: null, profile: null, globalDefault: 'acceptEdits' as const, offered: ['ask', 'acceptEdits'] as const, readOnly: true }, mode: 'acceptEdits' }
  ])('starts a conversation in $name', ({ agent, choice, mode }) => {
    expect(pluginStartMode(agent, choice)).toBe(mode)
  })

  it('opens a conversation as the user set new ones to start, recording the plugin', async () => {
    const { chats, call } = setup(undefined, { defaultPermissionMode: 'ask' })
    expect(await call('conversations.create', { projects: ['/code/app'], agent: 'claude', title: 'Review', permissionMode: 'bypass', account: 'other' })).toMatchObject({ result: { ok: true, conversation: { id: ID } } })
    expect(chats.create).toHaveBeenCalledWith('claude', ['/code/app'], false, { permissionMode: 'ask', model: undefined, effort: undefined, modelProvider: undefined, title: 'Review', plugin: 'acme.board' }, null, expect.any(String))
    // A saved agent runs as the user keeps it: its model, provider and the mode it is held to.
    const kept = setup(undefined, { defaultPermissionMode: 'ask' }, 'bypass')
    await kept.call('conversations.create', { projects: [], profileId: profile.id })
    expect(kept.chats.create).toHaveBeenCalledWith('codex', [], true, expect.objectContaining({ permissionMode: 'bypass', model: 'gpt-x', modelProvider: 'my-key', profile, plugin: 'acme.board' }), null, expect.any(String))
    expect(kept.chats.runScheduled).not.toHaveBeenCalled()
  })

  it('opens a conversation on the model the plugin gives, over the saved agent\'s', async () => {
    const { chats, call } = setup()
    await call('conversations.create', { projects: [], agent: 'claude', model: 'haiku' })
    expect(chats.startModesFor).toHaveBeenCalledWith('claude', undefined, 'haiku')
    expect(chats.create).toHaveBeenCalledWith('claude', [], false, expect.objectContaining({ model: 'haiku' }), null, expect.any(String))
    // On the saved agent's provider still; its effort goes only with the model it was set for.
    const effort = profile.effort
    profile.effort = 'high'
    try {
      await call('conversations.create', { projects: [], profileId: profile.id, model: 'gpt-y' })
      expect(chats.create.mock.lastCall![3]).toMatchObject({ model: 'gpt-y', effort: undefined, modelProvider: 'my-key', profile })
      await call('conversations.create', { projects: [], profileId: profile.id, model: 'gpt-x' })
      expect(chats.create.mock.lastCall![3]).toMatchObject({ model: 'gpt-x', effort: 'high' })
    } finally { profile.effort = effort }
  })

  it('opens a conversation that only reads where the plugin asks, by its brief and never fenced', async () => {
    const { chats, call } = setup(undefined, { defaultPermissionMode: 'bypass' })
    await call('conversations.create', { projects: ['/code/app'], agent: 'codex', readOnly: true })
    expect(chats.create).toHaveBeenCalledWith('codex', ['/code/app'], false, expect.objectContaining({ permissionMode: 'readOnly', readOnly: true, readOnlyByInstruction: true, plugin: 'acme.board' }), null, expect.any(String))
    // An agent with no read-only mode is told to read only, in the mode the user starts new ones in.
    const told = setup(undefined, { defaultPermissionMode: 'ask' })
    await told.call('conversations.create', { projects: [], agent: 'kimi', readOnly: true })
    expect(told.chats.create).toHaveBeenCalledWith('kimi', [], false, expect.objectContaining({ permissionMode: 'ask', readOnly: true, readOnlyByInstruction: true }), null, expect.any(String))
    // Over the mode a saved agent is held to: a plugin narrows what the user set, and only narrows.
    const kept = setup(undefined, {}, 'bypass')
    await kept.call('conversations.create', { projects: [], profileId: profile.id, readOnly: true })
    expect(kept.chats.create).toHaveBeenCalledWith('codex', [], false, expect.objectContaining({ permissionMode: 'readOnly', readOnly: true, readOnlyByInstruction: true, profile }), null, expect.any(String))
    const plain = setup()
    await plain.call('conversations.create', { projects: [], agent: 'claude', readOnly: false })
    expect(plain.chats.create.mock.calls[0]![3]).not.toHaveProperty('readOnly')
  })

  it.each([
    { params: { projects: ['/code/other'], agent: 'claude' }, reason: 'project-not-recent' },
    { params: { projects: ['/notes'], agent: 'claude' }, reason: 'project-not-recent' },
    { params: { projects: [], agent: 'claude', profileId: profile.id }, reason: 'invalid-params' },
    { params: { projects: [] }, reason: 'invalid-params' },
    { params: { projects: [], profileId: '00000000-0000-4000-8000-0000000000bb' }, reason: 'profile-not-found' },
    { params: { projects: [], agent: 'cursor' }, reason: 'agent-disabled' }
  ])('refuses to open a conversation: $reason', async ({ params, reason }) => {
    const { chats, call } = setup(undefined, { disabledAgents: ['cursor'] })
    expect(await call('conversations.create', params)).toMatchObject({ result: { ok: false, reason } })
    expect(chats.create).not.toHaveBeenCalled()
  })

  it('opens one in a folder the user picked in that plugin\'s settings, and nowhere under it', async () => {
    const { chats, call } = setup()
    const create = (folder: string) => call('conversations.create', { projects: [folder], agent: 'claude' }, ['conversations:send'], 'acme.notes')
    expect(await create('/notes')).toMatchObject({ result: { ok: true } })
    expect(chats.create).toHaveBeenCalledWith('claude', ['/notes'], false, expect.anything(), null, expect.any(String))
    for (const folder of ['/notes/private', '/', '/notes/../etc']) expect(await create(folder)).toMatchObject({ result: { ok: false, reason: 'project-not-recent' } })
  })

  it('takes back a conversation whose start failed, saying why it was refused', async () => {
    const { chats, call } = setup()
    chats.create.mockRejectedValue(new Rejection('chat-start-failed', 'not signed in'))
    const refused = { result: { ok: false, reason: 'chat-start-failed', message: 'not signed in' } }
    expect(await call('conversations.create', { projects: [], agent: 'claude' })).toEqual(refused)
    expect(chats.discardFailed.mock.calls).toEqual([[chats.create.mock.calls[0]![5]]])
    // One that cannot be taken back changes nothing of what the plugin is told.
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    chats.discardFailed.mockRejectedValue(new Rejection('chat-stop-timeout'))
    expect(await call('conversations.create', { projects: [], agent: 'claude' })).toEqual(refused)
    expect(error).toHaveBeenCalledOnce()
    error.mockRestore()
    // Each attempt counts towards the hour, refused or not.
    for (let index = 2; index < 10; index++) await call('conversations.create', { projects: [], agent: 'claude' })
    expect(await call('conversations.create', { projects: [], agent: 'claude' })).toMatchObject({ error: { code: 'rate-limited' } })
  })

  it('holds a plugin to 10 new conversations an hour, and to its scopes', async () => {
    const { call } = setup()
    for (let index = 0; index < 10; index++) await call('conversations.create', { projects: [], agent: 'claude' })
    expect(await call('conversations.create', { projects: [], agent: 'claude' })).toMatchObject({ error: { code: 'rate-limited' } })
    const reader = setup()
    expect(await reader.call('conversations.items', { id: ID }, ['conversations:read'])).toMatchObject({ error: { code: 'access-denied' } })
    expect(await reader.call('conversations.send', { id: ID, text: 'x' }, ['conversations:read', 'conversations:content'])).toMatchObject({ error: { code: 'access-denied' } })
    expect(await reader.call('conversations.get', { id: ID }, ['conversations:read'])).toMatchObject({ result: { conversation: { id: ID } } })
    expect(reader.chats.send).not.toHaveBeenCalled()
  })

  it('lists conversations in pages, archived apart', async () => {
    const { chats, call } = setup()
    chats.list.mockReturnValue([conversation({ id: 'a' }), conversation({ id: 'b', archivedAt: 1 }), conversation({ id: 'c' })])
    expect(await call('conversations.list', { limit: 1, offset: 1 })).toMatchObject({ result: { total: 2, conversations: [{ id: 'c' }] } })
    expect(await call('conversations.list', { archived: true, tasks: true })).toMatchObject({ result: { total: 1, conversations: [{ id: 'b', archived: true }] } })
    expect(chats.list).toHaveBeenLastCalledWith(true)
  })
})
