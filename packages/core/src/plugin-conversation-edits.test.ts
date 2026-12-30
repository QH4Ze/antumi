import { describe, expect, it, vi } from 'vitest'
import { PluginManifest, type Conversation, type ManagedWorktree, type Terminal } from '@antumi/protocol'
import { archiveQuestion, pluginConversationMethods } from './plugin-conversations'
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
  contributes: { commands: [{ id: 'run', title: 'Run' }] }, access: { antumi: scopes.map((scope) => ({ scope })) }
})
const BOTH = ['conversations:read', 'conversations:manage']

function setup(patch: Partial<Conversation> = {}, question: { reason: string; message: string } | null = null) {
  let found = conversation(patch)
  const unused = () => { throw new Error('unused') }
  const chats = {
    list: () => [found], get: (id: string) => { if (id !== found.id) throw new Rejection('conversation-not-found'); return found },
    chatPage: unused, attend: unused, continue: unused, send: unused, create: unused, discardFailed: unused, handoff: unused, startModesFor: unused,
    rename: vi.fn((_id: string, title: string) => (found = { ...found, title })),
    setArchived: vi.fn(async (_id: string, archived: boolean) => (found = { ...found, archivedAt: archived ? 9 : null })),
    setOption: vi.fn(async (_id: string, _option: string, value: string) => { found = { ...found, chatOptions: { permissionMode: null, model: value, effort: null } } })
  }
  const interrupt = vi.fn(async () => { found = { ...found, chat: { turn: 'idle' } } })
  const asked = vi.fn(async () => question)
  const host = new PluginHost()
  host.register(pluginConversationMethods({
    chats, interrupt, readyTask: unused, archiveQuestion: asked, origins: { recordMessage: unused, forgetMessage: unused, messagePlugin: () => null },
    profiles: { saved: () => null, heldMode: async () => null }, settings: () => ({}), recentProjects: () => [], pickedFolders: () => [], limits: new PluginRateLimits()
  }))
  const call = (method: string, params: object = {}, scopes = BOTH) => host.call({ manifest: manifest(scopes), signal: AbortSignal.timeout(5000) }, method, { id: ID, ...params })
  return { chats, interrupt, asked, call }
}

describe('plugin edits of a conversation', () => {
  it('changes the model of a conversation it opened, and of no other', async () => {
    const SEND = ['conversations:read', 'conversations:send']
    const own = setup({ plugin: 'acme.board' })
    expect(await own.call('conversations.setModel', { model: 'haiku' }, SEND)).toMatchObject({ result: { ok: true, conversation: { model: 'haiku' } } })
    expect(own.chats.setOption).toHaveBeenCalledWith(ID, 'model', 'haiku')
    own.chats.setOption.mockRejectedValueOnce(new Rejection('chat-option-invalid', 'no such model'))
    expect(await own.call('conversations.setModel', { model: 'gone' }, SEND)).toMatchObject({ result: { ok: false, reason: 'chat-option-invalid' } })
    for (const patch of [{}, { plugin: 'other.plugin' }]) {
      const other = setup(patch)
      expect(await other.call('conversations.setModel', { model: 'haiku' }, SEND)).toMatchObject({ result: { ok: false, reason: 'conversation-unavailable' } })
      expect(other.chats.setOption).not.toHaveBeenCalled()
    }
    const task = setup({ plugin: 'acme.board', taskId: 't1' })
    expect(await task.call('conversations.setModel', { model: 'haiku' }, SEND)).toMatchObject({ result: { ok: false, reason: 'task-conversation' } })
    expect(await own.call('conversations.setModel', { model: 'haiku' })).toMatchObject({ error: { code: 'access-denied' } })
  })

  it('archives, renames and stops through the user\'s own calls, answering with the conversation only to a reader', async () => {
    const { chats, interrupt, call } = setup({ chat: { turn: 'running' } })
    expect(await call('conversations.rename', { title: '  Release notes ' })).toMatchObject({ result: { ok: true, conversation: { title: 'Release notes' } } })
    expect(await call('conversations.interrupt')).toMatchObject({ result: { ok: true, conversation: { state: 'idle' } } })
    expect(interrupt).toHaveBeenCalledWith(ID)
    expect(await call('conversations.archive', {}, ['conversations:manage'])).toEqual({ result: { ok: true } })
    expect(chats.setArchived).toHaveBeenCalledWith(ID, true)
  })

  it('needs its own scope, and serves no way back out of the archive', async () => {
    const { chats, call } = setup({ archivedAt: 1 })
    const others = ['conversations:read', 'conversations:content', 'conversations:send', 'tasks:write']
    for (const method of ['conversations.archive', 'conversations.rename', 'conversations.interrupt']) {
      expect(await call(method, { title: 'x' }, others)).toMatchObject({ error: { code: 'access-denied' } })
    }
    // A flag that would take it out is no param, so archiving again stays archiving.
    await call('conversations.archive', { archived: false })
    expect(chats.setArchived).toHaveBeenCalledWith(ID, true)
    for (const method of ['conversations.unarchive', 'conversations.delete']) expect(await call(method)).toMatchObject({ error: { code: 'unknown-method' } })
  })

  it('refuses to archive where the desktop would ask the user first', async () => {
    const { chats, call } = setup({}, { reason: 'terminals-running', message: 'still running' })
    expect(await call('conversations.archive')).toEqual({ result: { ok: false, reason: 'terminals-running', message: 'still running' } })
    expect(chats.setArchived).not.toHaveBeenCalled()
  })

  it('says why it is refused only where the plugin may know', async () => {
    const reader = setup()
    reader.chats.setArchived.mockRejectedValue(new Rejection('delegation-running', 'members at work'))
    expect(await reader.call('conversations.archive')).toMatchObject({ result: { ok: false, reason: 'delegation-running' } })
    expect(await reader.call('conversations.archive', {}, ['conversations:manage'])).toMatchObject({ result: { ok: false, reason: 'conversation-unavailable' } })
    expect(await reader.call('conversations.interrupt')).toMatchObject({ result: { ok: false, reason: 'no-turn' } })
    expect(reader.interrupt).not.toHaveBeenCalled()
    const own = setup({ plugin: 'acme.board' })
    expect(await own.call('conversations.interrupt', {}, ['conversations:manage'])).toMatchObject({ result: { ok: false, reason: 'no-turn' } })
  })

  it.each([{ helperOf: ID }, { discussionId: ID }, { squadRunId: ID }, { parentConversationId: ID }])('leaves alone one a plugin cannot see: %o', async (patch) => {
    const { chats, interrupt, call } = setup({ ...patch, chat: { turn: 'running' } })
    for (const method of ['conversations.archive', 'conversations.rename', 'conversations.interrupt']) {
      expect(await call(method, { title: 'x' })).toMatchObject({ error: { code: 'not-found' } })
    }
    expect(chats.setArchived).not.toHaveBeenCalled()
    expect(chats.rename).not.toHaveBeenCalled()
    expect(interrupt).not.toHaveBeenCalled()
  })

  it('counts archives and renames together, 60 an hour, and stops apart, 30', async () => {
    const { call } = setup()
    for (let index = 0; index < 30; index++) { await call('conversations.archive'); await call('conversations.rename', { title: 'x' }) }
    expect(await call('conversations.rename', { title: 'x' })).toMatchObject({ error: { code: 'rate-limited' } })
    for (let index = 0; index < 30; index++) expect(await call('conversations.interrupt')).toHaveProperty('result')
    expect(await call('conversations.interrupt')).toMatchObject({ error: { code: 'rate-limited' } })
  })
})

describe('what is asked before archiving', () => {
  const worktree = (patch: Partial<ManagedWorktree> = {}): ManagedWorktree => ({
    path: '/wt/app', repo: '/code/app', branch: 'antumi/x', taskId: null, planning: false,
    changes: 0, unmerged: null, alone: false, inUse: false, locked: false, touchedAt: 0, size: null, conversationId: ID, ...patch
  })
  const ask = (terminals: Pick<Terminal, 'conversationId' | 'exited'>[], worktrees: ManagedWorktree[]) =>
    archiveQuestion({ delegatesOf: () => ['member'], terminals: () => terminals, worktrees: async () => worktrees }, ID)

  it.each([
    { name: 'nothing', terminals: [], worktrees: [], reason: null },
    { name: 'a command it left running', terminals: [{ conversationId: ID, exited: false }], worktrees: [], reason: 'terminals-running' },
    { name: 'a member\'s command', terminals: [{ conversationId: 'member', exited: false }], worktrees: [], reason: 'terminals-running' },
    { name: 'a command that ended, and another conversation\'s', terminals: [{ conversationId: ID, exited: true }, { conversationId: 'other', exited: false }], worktrees: [], reason: null },
    { name: 'its worktree', terminals: [], worktrees: [worktree()], reason: 'worktree-kept' },
    { name: 'a member\'s worktree', terminals: [], worktrees: [worktree({ conversationId: 'member', agentCall: { id: 'call', parentId: ID, open: false } })], reason: 'worktree-kept' },
    { name: 'a worktree with changes, which is kept without asking', terminals: [], worktrees: [worktree({ changes: 2 })], reason: null }
  ])('$name', async ({ terminals, worktrees, reason }) => {
    expect((await ask(terminals, worktrees))?.reason ?? null).toBe(reason)
  })
})
