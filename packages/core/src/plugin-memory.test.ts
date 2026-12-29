import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatReference } from '@antumi/protocol'
import { memoryBlock } from './added-block'
import type { PluginSendTarget } from './plugin-conversations'
import { backendService, pluginFixture } from './plugin-fixtures'
import { MAX_WAITING_TO_REMEMBER, MEMORY_RECALL_MS, memoryApplies, PluginMemory, type MemoryMessageKind, type MemoryRoots, type PluginMemoryDeps } from './plugin-memory'
import { PROMPT_CONTEXT_MS, withPromptAddition } from './plugin-prompt-context'
import { PluginRateLimits, PLUGIN_RATE_LIMITS } from './plugin-rate-limits'

const SCOPES = ['conversations:content', 'conversations:send']
const CONVERSATION: PluginSendTarget = { channel: null, helperOf: null, taskId: null, archivedAt: null }
const ROOTS: Omit<MemoryRoots, 'conversation'> = { squadRun: () => null, outsideTask: () => false, taskCaller: () => null }
const settled = () => new Promise((resolve) => setTimeout(resolve))

describe('the memory store through real plugin processes', () => {
  let root: string
  let backend: Awaited<ReturnType<typeof backendService>>
  let memory: PluginMemory
  let conversation: PluginSendTarget
  let kept: string[]
  let logged: string[]
  let asked: string[]
  const make = (limits = new PluginRateLimits()) => new PluginMemory({
    store: () => backend.plugins.memoryStore(),
    recall: (id, ask, signal) => backend.plugins.recallMemory(id, ask, signal),
    remember: (id, ask, signal) => backend.plugins.rememberMessage(id, ask, signal),
    project: async (id) => { asked.push(id); return '/work/app' },
    roots: { ...ROOTS, conversation: (id) => { if (id !== 'c1') throw new Error('none'); return conversation } },
    limits, putText: async (_id, text) => { kept.push(Buffer.from(text).toString()); return `/pasted/${kept.length}.txt` },
    changed: () => backend.plugins.refresh(), log: (line) => { logged.push(line) }
  })
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'antumi-plugin-memory-'))
    backend = await backendService(root, {
      memory: { paused: (id) => memory?.paused(id) ?? null, reset: (id) => memory?.reset(id) },
      targets: (manifest) => manifest.access?.antumi.some(({ scope }) => scope === 'conversations:read') ? null : 'access-denied'
    }, () => { memory?.rebuild() }, '0.23.4-beta.4')
    memory = make()
    conversation = { ...CONVERSATION }
    kept = []
    logged = []
    asked = []
  })
  afterEach(async () => {
    await backend.close()
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  })

  const install = async (id: string, options: { behavior?: Record<string, unknown>; remember?: boolean; scopes?: string[]; settings?: unknown[] } = {}) => {
    const from = path.join(root, `input-${id}`)
    await pluginFixture(from, { id, source: null, behavior: { features: ['memoryRecall', 'memoryRemember'], ...options.behavior }, extra: {
      engines: { antumi: '>=0.23.4-beta.4' },
      access: { antumi: [...SCOPES, ...options.scopes ?? []].map((scope) => ({ scope })) },
      contributes: { memory: { label: 'Mem0', ...(options.remember ? { remember: true } : {}) }, ...(options.settings ? { settings: options.settings } : {}) }
    } })
    return backend.plugins.install({ kind: 'local', path: from })
  }
  const calls = async (id: string) => (await readFile(path.join(root, 'plugins', id, '1.0.0', 'calls.log'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> })

  it('attaches what it remembers as a delimited block kept as pasted text, marked as a memory', async () => {
    const info = await install('acme.mem')
    expect(info.memory).toEqual({ label: 'Mem0' })
    const block = memoryBlock('Mem0', 'Prefers pnpm.')
    expect(await memory.recall('c1', 'set up the repo')).toEqual({ text: `\n\n${block}`, references: [{ start: 2, end: 2 + block.length, target: { kind: 'file', path: '/pasted/1.txt', relative: null, pasted: { lines: 1, origin: { plugin: 'acme.mem', title: 'Mem0', context: true, memory: true } } } }] })
    expect(kept).toEqual(['Prefers pnpm.'])
    const [call] = await calls('acme.mem')
    expect(call).toMatchObject({ method: 'memoryRecall', params: { text: 'set up the repo', context: { dataDir: expect.any(String) } } })
    // Told the conversation only when it may read it.
    expect(call!.params).not.toHaveProperty('conversationId')
  })

  it('names the conversation to a store that may read it, and sends at most the message\'s start', async () => {
    await install('acme.mem', { scopes: ['conversations:read'], remember: true })
    await memory.recall('c1', 'x'.repeat(20_000))
    memory.said('c1', 'y'.repeat(20_000))
    await vi.waitFor(async () => expect(await calls('acme.mem')).toHaveLength(2))
    expect((await calls('acme.mem')).map(({ method, params }) => [method, params.conversationId, String(params.text).length])).toEqual([['memoryRecall', 'c1', 16_000], ['memoryRemember', 'c1', 16_000]])
  })

  it('says when each message was sent and the project it is about, that only to a store that may know it', async () => {
    await install('acme.mem', { scopes: ['conversations:read'], remember: true })
    await memory.recall('c1', 'hello', undefined, undefined, 'own', 1000)
    memory.said('c1', 'hello', undefined, undefined, 'own', 1000)
    memory.said('c1', 'and again', undefined, undefined, 'own', 2000)
    await vi.waitFor(async () => expect(await calls('acme.mem')).toHaveLength(3))
    expect((await calls('acme.mem')).map(({ params }) => [params.text, params.at, params.project])).toEqual([['hello', 1000, '/work/app'], ['hello', 1000, '/work/app'], ['and again', 2000, '/work/app']])
    await backend.plugins.uninstall('acme.mem')
    asked = []
    await install('b.blind')
    const before = Date.now()
    await memory.recall('c1', 'hello')
    const [call] = await calls('b.blind')
    expect(call!.params).not.toHaveProperty('project')
    expect(call!.params.at).toBeGreaterThanOrEqual(before)
    expect(asked).toEqual([])
  })

  it('asks nothing of one whose SDK answers no recall or that still lacks a required setting', async () => {
    await install('a.old', { behavior: { features: ['view'] } })
    await install('b.unset', { settings: [{ key: 'url', type: 'text', label: 'URL', required: true }] })
    expect(memory.recall('c1', 'hello')).toBeNull()
    await backend.plugins.setEnabled('b.unset', true)
    expect(memory.recall('c1', 'hello')).toBeNull()
    await backend.plugins.saveSettings('b.unset', { url: 'https://mem.test' })
    expect(memory.recall('c1', 'hello')).not.toBeNull()
  })

  it('pauses after five failed recalls in a row until resumed', async () => {
    await install('acme.mem', { behavior: { replyError: 'service down' }, remember: true })
    for (let n = 0; n < 5; n++) expect(await memory.recall('c1', 'hello')).toBeNull()
    expect(backend.plugins.list()[0]!.memoryPaused).toMatchObject({ error: expect.stringContaining('service down') })
    expect(memory.recall('c1', 'hello')).toBeNull()
    memory.said('c1', 'hello')
    await settled()
    expect(await calls('acme.mem')).toHaveLength(5)
    expect(backend.plugins.resumeMemory('acme.mem').memoryPaused).toBeUndefined()
    await memory.recall('c1', 'hello')
    expect(await calls('acme.mem')).toHaveLength(6)
  }, 15_000)

  it('counts recall and remember apart, so that saves going through do not keep failing recalls from pausing it', async () => {
    await install('acme.mem', { behavior: { recallError: 'too slow' }, remember: true })
    const handed = async (count: number) => vi.waitFor(async () => expect((await calls('acme.mem')).filter(({ method }) => method === 'memoryRemember')).toHaveLength(count))
    for (let n = 0; n < 5; n++) {
      expect(backend.plugins.list()[0]!.memoryPaused).toBeUndefined()
      expect(await memory.recall('c1', `hello ${n}`)).toBeNull()
      if (n < 4) { memory.said('c1', `hello ${n}`); await handed(n + 1) }
    }
    expect(backend.plugins.list()[0]!.memoryPaused).toMatchObject({ error: expect.stringContaining('too slow') })
  }, 15_000)

  it('pauses when what the user said keeps failing to be kept, though recalls answer', async () => {
    await install('acme.mem', { behavior: { rememberError: 'store full' }, remember: true })
    for (let n = 0; n < 5; n++) {
      expect(backend.plugins.list()[0]!.memoryPaused).toBeUndefined()
      expect(await memory.recall('c1', `hello ${n}`)).not.toBeNull()
      memory.said('c1', `hello ${n}`)
      await vi.waitFor(async () => expect((await calls('acme.mem')).filter(({ method }) => method === 'memoryRemember')).toHaveLength(n + 1))
      await settled()
    }
    await vi.waitFor(() => expect(backend.plugins.list()[0]!.memoryPaused).toMatchObject({ error: expect.stringContaining('store full') }))
    expect(memory.recall('c1', 'again')).toBeNull()
  }, 15_000)

  it('says in the log what it drops when the store goes while messages wait to be kept', async () => {
    await install('acme.mem', { behavior: { replyDelay: 400 }, remember: true })
    for (const text of ['first words', 'second words', 'third words']) memory.said('c1', text)
    await backend.plugins.setEnabled('acme.mem', false)
    expect(logged.filter((line) => line.includes('waiting to be remembered were dropped'))).toEqual([expect.stringContaining('plugin acme.mem: 2 message(s)')])
  }, 15_000)

  it('is asked again once its settings are saved', async () => {
    await install('acme.mem', { behavior: { replyError: 'key refused' }, settings: [{ type: 'secret', key: 'key', label: 'Key', required: false }] })
    for (let n = 0; n < 5; n++) await memory.recall('c1', 'hello')
    expect(backend.plugins.list()[0]!.memoryPaused).toBeDefined()
    await backend.plugins.saveSettings('acme.mem', { key: 'corrected' })
    expect(backend.plugins.list()[0]!.memoryPaused).toBeUndefined()
    await memory.recall('c1', 'hello')
    expect(await calls('acme.mem')).toHaveLength(6)
  }, 15_000)

  it('adds nothing on an empty answer or one too slow, never waiting past five seconds', async () => {
    await install('acme.mem', { behavior: { recall: null } })
    expect(await memory.recall('c1', 'hello')).toBeNull()
    await backend.plugins.setEnabled('acme.mem', false)
    await install('acme.slow', { behavior: { replyDelay: 30_000 } })
    const started = Date.now()
    expect(await memory.recall('c1', 'hello')).toBeNull()
    expect(Date.now() - started).toBeGreaterThanOrEqual(MEMORY_RECALL_MS)
    expect(Date.now() - started).toBeLessThan(MEMORY_RECALL_MS + 600)
  }, 15_000)

  it('waits for an answer longer than added context is waited for', async () => {
    await install('acme.mem', { behavior: { replyDelay: PROMPT_CONTEXT_MS + 500 } })
    expect(await memory.recall('c1', 'hello')).not.toBeNull()
  }, 15_000)

  it('counts recalls toward its own hourly limit', async () => {
    memory = make(new PluginRateLimits(Date.now, { ...PLUGIN_RATE_LIMITS, memoryRecall: 1 }))
    await install('acme.mem')
    expect(await memory.recall('c1', 'one')).not.toBeNull()
    expect(await memory.recall('c1', 'two')).toBeNull()
    expect(await calls('acme.mem')).toHaveLength(1)
  })
})

describe('which messages the memory store takes part in', () => {
  const KINDS: MemoryMessageKind[] = ['own', 'instruction', 'owner', 'post']
  const colleague = { channel: { channelId: '0b5c3a1e-7f2d-4c8e-9a61-2d4f8e7c1b30', platform: 'slack' as const, asker: 'u', place: 'p', open: true } }
  const owned = { channel: { channelId: '0b5c3a1e-7f2d-4c8e-9a61-2d4f8e7c1b30', platform: 'slack' as const, asker: 'u', place: 'p', open: true, owner: true as const } }
  const locked = { channel: { channelId: '0b5c3a1e-7f2d-4c8e-9a61-2d4f8e7c1b30', platform: 'slack' as const, asker: 'u', place: 'p' } }
  // The kinds recalled for and the kinds remembered, of a message to the conversation 'c'.
  const applies = (conversations: Record<string, Partial<PluginSendTarget>>, roots: Partial<MemoryRoots> = {}) => {
    const all: MemoryRoots = { ...ROOTS, conversation: (id) => { const found = conversations[id]; if (!found) throw new Error('none'); return { ...CONVERSATION, ...found } }, ...roots }
    const verdicts = KINDS.map((kind) => [kind, memoryApplies(all.conversation('c'), kind, all)] as const)
    return { recall: verdicts.flatMap(([kind, verdict]) => verdict.recall ? [kind] : []), remember: verdicts.flatMap(([kind, verdict]) => verdict.remember ? [kind] : []) }
  }
  const team = (leaderConversationId: string | null = 'lead') => ({ squadRun: (id: string) => id === 'r1' ? { taskId: 't1', leaderConversationId } : null })
  const outside = { outsideTask: (id: string) => id === 't1' }

  it.each([
    ['the user\'s own', { c: {} }, {}, ['own', 'instruction'], ['own']],
    ['a task\'s', { c: { taskId: 't1' } }, {}, ['own', 'instruction'], ['own']],
    ['a delegated member\'s', { c: { parentConversationId: 'p' }, p: {} }, {}, ['instruction'], []],
    ['a team member\'s', { c: { squadRunId: 'r1' }, lead: { taskId: 't1' } }, team(), ['instruction'], []],
    ['a group chat member\'s', { c: { discussionId: 'd1' } }, {}, ['instruction', 'post'], ['post']],
    ['the owner\'s on a chat platform', { c: owned }, {}, ['instruction', 'owner'], []],
    ['a member\'s beneath the owner\'s there', { c: { parentConversationId: 'p' }, p: owned }, {}, ['instruction'], []]
  ])('takes part in %s conversation', (_name, conversations, roots, recall, remember) => {
    expect(applies(conversations, roots)).toEqual({ recall, remember })
  })

  it.each([
    ['an automatic analysis', { c: { autoInvestigationId: 'a' } }, {}],
    ['a member beneath one', { c: { parentConversationId: 'p' }, p: { autoInvestigationId: 'a' } }, {}],
    ['a member two levels beneath a colleague\'s', { c: { parentConversationId: 'p' }, p: { parentConversationId: 'q' }, q: colleague }, {}],
    ['a member of a team on an automated issue\'s task', { c: { squadRunId: 'r1' }, lead: { taskId: 't1' } }, { ...team(), ...outside }],
    ['a member of a team a colleague\'s conversation called', { c: { squadRunId: 'r1' }, lead: { taskId: 't1' }, q: colleague }, { ...team(), taskCaller: () => 'q' }],
    ['a member whose caller is gone', { c: { parentConversationId: 'p' } }, {}],
    ['a team member whose run is gone', { c: { squadRunId: 'r2' } }, team()],
    ['a team member with no leader to go by', { c: { squadRunId: 'r1' } }, team(null)],
    ['a helper', { c: { helperOf: 'p' } }, {}],
    ['an archived member', { c: { parentConversationId: 'p', archivedAt: 1 }, p: {} }, {}],
    ['one still being prepared', { c: { preparing: { source: 'x' } as never } }, {}]
  ])('stays out of %s, whatever the message', (_name, conversations, roots) => {
    expect(applies(conversations, roots)).toEqual({ recall: [], remember: [] })
  })

  it('goes by who asks on a chat platform: only the owner\'s question is looked up, open or locked', () => {
    // The caller vouches for the asker; an instruction there is anyone's.
    expect(applies({ c: colleague })).toEqual({ recall: ['owner'], remember: [] })
    expect(applies({ c: locked })).toEqual({ recall: ['owner'], remember: [] })
    // Vouching for this conversation says nothing of the one above it.
    expect(applies({ c: { ...owned, parentConversationId: 'p' }, p: colleague })).toEqual({ recall: [], remember: [] })
  })

  it('looks up nothing in a task whose outcome goes to others, while the user\'s own words are still theirs to keep', () => {
    expect(applies({ c: { taskId: 't1' } }, outside)).toEqual({ recall: [], remember: ['own'] })
    expect(applies({ c: { taskId: 't1' }, q: { autoInvestigationId: 'a' } }, { taskCaller: () => 'q' })).toEqual({ recall: [], remember: ['own'] })
  })
})

describe('when the memory store is asked and handed messages', () => {
  function setup(fields: Partial<PluginSendTarget> = {}, overrides: Partial<PluginMemoryDeps> = {}) {
    const recall = vi.fn<PluginMemoryDeps['recall']>(async () => ({ text: 'Prefers pnpm.', title: '1 memory' }))
    const remember = vi.fn<PluginMemoryDeps['remember']>(async () => {})
    const log = vi.fn()
    const store = vi.fn<PluginMemoryDeps['store']>(() => ({ id: 'acme.mem', declaration: { label: 'Mem0', remember: true }, readsConversations: false }))
    const memory = new PluginMemory({ store, recall, remember, project: async () => null, roots: { ...ROOTS, conversation: () => ({ ...CONVERSATION, ...fields }) }, limits: new PluginRateLimits(), putText: async () => '/p.txt', changed() {}, log, ...overrides })
    memory.rebuild()
    return { memory, recall, remember, store, log }
  }

  it.each([
    ['a chat platform\'s', { channel: { channelId: '0b5c3a1e-7f2d-4c8e-9a61-2d4f8e7c1b30', platform: 'slack' as const, asker: 'u', place: 'p' } }],
    ['an archived', { archivedAt: 1 }],
    ['a helper', { helperOf: 'c0' }],
    ['a delegated member\'s', { parentConversationId: 'c0' }],
    ['a squad member\'s', { squadRunId: 'r1' }],
    ['a group chat member\'s', { discussionId: 'd1' }]
  ])('leaves %s conversation alone', async (_name, fields) => {
    const { memory, recall, remember } = setup(fields)
    expect(memory.recall('c1', 'hello')).toBeNull()
    memory.said('c1', 'hello')
    await settled()
    expect(recall).not.toHaveBeenCalled()
    expect(remember).not.toHaveBeenCalled()
  })

  it('takes part in a task\'s conversation, where the user writes', async () => {
    const { memory, remember } = setup({ taskId: 't1' })
    expect(await memory.recall('c1', 'hello')).not.toBeNull()
    memory.said('c1', 'hello')
    await settled()
    expect(remember).toHaveBeenCalledTimes(1)
  })

  it('leaves out slash commands and messages without words', async () => {
    const { memory, recall, remember } = setup()
    for (const text of ['/review now', '', '  ']) {
      expect(memory.recall('c1', text)).toBeNull()
      memory.said('c1', text)
    }
    await settled()
    expect(recall).not.toHaveBeenCalled()
    expect(remember).not.toHaveBeenCalled()
  })

  it('asks once for a retried send and is handed it once', async () => {
    const { memory, recall, remember } = setup()
    const first = memory.recall('c1', 'hello', 'r1')
    expect(memory.recall('c1', 'hello', 'r1')).toBe(first)
    await first
    memory.said('c1', 'hello', 'r1')
    memory.said('c1', 'hello', 'r1')
    await settled()
    expect(recall).toHaveBeenCalledTimes(1)
    expect(remember).toHaveBeenCalledTimes(1)
  })

  it('does not ask about a message that carries an addition, and is handed the user\'s words without it', async () => {
    const { memory, recall, remember } = setup()
    const mine: ChatReference[] = [{ start: 0, end: 3, target: { kind: 'project', path: '/p', relative: null } }]
    const sent = withPromptAddition('fix it', mine, (await memory.recall('c1', 'fix it'))!)
    expect(memory.recall('c1', sent.text, undefined, sent.references)).toBeNull()
    memory.said('c1', sent.text, undefined, sent.references)
    await settled()
    expect(recall).toHaveBeenCalledTimes(1)
    expect(remember).toHaveBeenCalledWith('acme.mem', { conversationId: 'c1', text: 'fix it', at: expect.any(Number) }, expect.any(AbortSignal))
  })

  it('hands messages over one at a time, dropping the oldest of too many', async () => {
    const release: Array<() => void> = []
    const remember = vi.fn<PluginMemoryDeps['remember']>(() => new Promise((resolve) => { release.push(resolve) }))
    const { memory, log } = setup({}, { remember })
    for (let n = 0; n <= MAX_WAITING_TO_REMEMBER + 1; n++) memory.said('c1', `m${n}`)
    await settled()
    expect(remember).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledTimes(1)
    for (let n = 0; n <= MAX_WAITING_TO_REMEMBER; n++) { release[n]!(); await settled() }
    expect(remember.mock.calls.map((call) => call[1].text)).toEqual(['m0', ...Array.from({ length: MAX_WAITING_TO_REMEMBER }, (_, n) => `m${n + 2}`)])
  })

  it('does not hand one store what was said for another, nor any to one that does not take them', async () => {
    let release = () => {}
    const remember = vi.fn<PluginMemoryDeps['remember']>(() => new Promise((resolve) => { release = () => resolve() }))
    const { memory, store } = setup({}, { remember })
    memory.said('c1', 'one')
    memory.said('c1', 'two')
    store.mockReturnValue({ id: 'b.other', declaration: { label: 'Other' }, readsConversations: false })
    expect(memory.rebuild()).toBe(true)
    expect(memory.rebuild()).toBe(false)
    release()
    await settled()
    memory.said('c1', 'three')
    await settled()
    expect(remember).toHaveBeenCalledTimes(1)
  })

  it('looks at nothing while no plugin is the store', async () => {
    const conversation = vi.fn()
    const { memory, recall } = setup({}, { store: () => null, roots: { ...ROOTS, conversation } })
    expect(memory.recall('c1', 'hello', 'r1')).toBeNull()
    memory.said('c1', 'hello')
    expect(conversation).not.toHaveBeenCalled()
    await settled()
    expect(recall).not.toHaveBeenCalled()
  })
})
