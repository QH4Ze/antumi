import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { agentUpdateMessage, hasRenewedHomeNote, providerEndpoint, renewedHomeMessage, routineRunsNote, withoutMessageNotes, type AgentProfile, type RoutineRunNote } from '@antumi/protocol'
import { AgentProfileService } from './agent-profile-service'
import { AgentProfileStore } from './agent-profile-store'
import { hermes } from './agents/hermes/hermes-adapter'
import { AttachmentStore } from './attachment-store'
import { providerRoute } from './conversation-route'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { CredentialStore } from './credential-store'
import { fakeChatDaemon } from './fake-chat-agent'
import { ModelProviderStore } from './model-providers'
import { HomeRunNotes } from './home-run-notes'
import { ProjectRegistry } from './project-registry'
import { TaskStore } from './task-store'

describe('a saved agent\'s home conversation', () => {
  let root: string
  let tasks: TaskStore
  let conversations: ConversationStore
  let projects: ProjectRegistry
  let daemon: ReturnType<typeof fakeChatDaemon>
  let chats: ConversationService
  let profiles: AgentProfileService
  let providers: ModelProviderStore
  let runNotes: HomeRunNotes
  let placed = 0
  let toldOf: { home: string; ranIn: string; shown: number }[] = []
  let worker: AgentProfile
  let home: string
  const optionOf = (name: string) => {
    const { args } = daemon.spawns.at(-1)!
    return args.includes(name) ? args[args.indexOf(name) + 1] : null
  }
  const save = (fields: Partial<AgentProfile>) => { worker = profiles.save({ ...worker, ...fields }, worker.id) }
  const restart = async () => {
    if (chats.get(home).sessionId) await chats.stop(home)
    await chats.continue(home)
  }

  // Core over the same database and daemon, as it is once started again.
  const serve = () => {
    chats = new ConversationService(conversations, daemon, path.join(root, 'sessions'), () => {}, projects, new AttachmentStore(path.join(root, 'attachments')))
    profiles = new AgentProfileService(new AgentProfileStore(path.join(root, 'antumi.db')), chats, { profile: () => {}, call: () => {} })
    chats.setProfiles((id) => profiles.saved(id))
    chats.setModelProviders(providers)
    runNotes = new HomeRunNotes(path.join(root, 'antumi.db'), (id, note) => { placed += 1; return chats.placeRunNote(id, note) }, (id, ranIn) => { toldOf.push({ home: id, ranIn, shown: placed }) })
    chats.setRunNotes(runNotes)
    daemon.deliver = (event) => {
      if (event.event === 'data') chats.handleData(event)
      else if (event.event === 'exit') chats.handleExit(event.sessionId, event.exitCode)
    }
    const efforts = ['low', 'medium', 'high']
    vi.spyOn(chats, 'chatCatalog').mockResolvedValue({ models: [
      { id: 'default', label: 'Default', description: null, isDefault: true, efforts }, { id: 'sonnet', label: 'Sonnet', description: null, isDefault: false, efforts }, { id: 'haiku', label: 'Haiku', description: null, isDefault: false, efforts: [] }
    ], source: 'probe', complete: true })
  }
  const reopen = async () => {
    await profiles.close()
    runNotes.close()
    serve()
    await chats.reconcile((await daemon.request('list', {})).sessions)
  }
  // The messages the home's running agent was sent.
  const sent = () => daemon.written(chats.get(home).sessionId!).flatMap((frame) => {
    const message = typeof frame === 'object' && frame !== null && Reflect.get(frame, 'type') === 'user' ? Reflect.get(frame, 'message') : null
    return message ? [String(Reflect.get(message, 'content'))] : []
  })
  const say = async (text: string) => {
    await chats.send(home, text)
    await expect.poll(() => chats.agentIdle(home)).toBe(true)
    return sent().at(-1)
  }
  const handoffIn = (message: string) => /移交文件 (\S+?)，/.exec(message)![1]!
  const update = (text: string) => agentUpdateMessage({ name: worker.name, instructions: worker.instructions }, text)

  beforeEach(async () => {
    toldOf = []; placed = 0
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-home-follow-')))
    const db = path.join(root, 'antumi.db')
    tasks = new TaskStore(db); conversations = new ConversationStore(db); projects = new ProjectRegistry(db)
    daemon = fakeChatDaemon()
    const credentials = new CredentialStore(path.join(root, 'credentials.json'))
    await credentials.load()
    providers = new ModelProviderStore(path.join(root, 'model-providers.json'), credentials)
    await providers.load()
    serve()
    worker = profiles.save({ name: 'Worker', agent: 'claude', capability: 'develop', instructions: 'Ship it.', model: 'sonnet', effort: 'low' })
    home = (await profiles.openHome(worker.id)).id
    await chats.continue(home)
  })
  afterEach(async () => {
    await profiles.close(); runNotes.close(); projects.close(); conversations.close(); tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('starts next on the model and effort the user has since given the agent', async () => {
    expect([optionOf('--model'), optionOf('--effort')]).toEqual(['sonnet', 'low'])
    save({ effort: 'high' })
    await restart()
    expect([optionOf('--model'), optionOf('--effort')]).toEqual(['sonnet', 'high'])
    save({ model: 'haiku', effort: null })
    await restart()
    expect([optionOf('--model'), optionOf('--effort')]).toEqual(['haiku', null])
    save({ model: null })
    await restart()
    expect(optionOf('--model')).toBeNull()
  })

  it('keeps what the user picked in the conversation while the agent\'s own stays', async () => {
    await chats.stop(home)
    conversations.setChatOptions(home, { claude: { model: 'default', effort: 'high' } })
    save({ instructions: 'Review first.' })
    await restart()
    expect([optionOf('--model'), optionOf('--effort')]).toEqual(['default', 'high'])
    // An effort alone is for the agent's model, not for another the user picked here.
    save({ effort: 'medium' })
    await restart()
    expect([optionOf('--model'), optionOf('--effort')]).toEqual(['default', 'high'])
  })

  describe('with routines\' results noted in it', () => {
    const note = (n: number): RoutineRunNote => ({ runId: `run-${n}`, title: `巡检 ${n}`, at: n * 60_000, outcome: 'completed', result: `结果 ${n}`, error: null, conversationId: null })
    const shown = (id = home) => chats.chatPage(id).items.flatMap((item) => item.kind === 'notice' && item.routineRun ? [item.routineRun.runId] : [])
    const compact = () => daemon.emit(chats.get(home).sessionId!, { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 100_000 } })

    it('says which conversation a result is from before it is shown, where the run had one', () => {
      runNotes.add(home, { ...note(1), conversationId: 'ran' })
      runNotes.add(home, note(2))
      expect(toldOf).toEqual([{ home, ranIn: 'ran', shown: 0 }])
    })

    it('shows each at once, starting nothing, and tells the agent once ahead of the next message', async () => {
      await say('first')
      const before = chats.get(home)
      runNotes.add(home, note(1))
      runNotes.add(home, note(1))
      runNotes.add(home, note(2))
      expect(shown()).toEqual(['run-1', 'run-2'])
      expect(sent()).toHaveLength(1)
      expect(chats.get(home)).toMatchObject({ chat: { turn: 'idle' }, lastTurn: before.lastTurn, updatedAt: before.updatedAt, chatOptions: before.chatOptions })
      expect(await say('second')).toBe(`${routineRunsNote([note(1), note(2)])}second`)
      expect(chats.chatPage(home).items.findLast((item) => item.kind === 'user')).toMatchObject({ text: expect.stringMatching(/second$/) })
      expect(await say('third')).toBe('third')
    })

    it('neither loses nor repeats one over a restart of core, its agent let go or not', async () => {
      await say('first')
      await chats.stop(home)
      runNotes.add(home, note(1))
      expect(shown()).toEqual(['run-1'])
      await reopen()
      expect(shown()).toEqual(['run-1'])
      await chats.continue(home)
      expect(await say('second')).toBe(`${routineRunsNote([note(1)])}second`)
      await reopen()
      expect(await say('third')).toBe('third')
    })

    it('is told again of one whose message was taken back from the queue, and not of one still waiting there', async () => {
      const { reply } = daemon
      daemon.reply = () => {}
      await chats.send(home, 'first')
      runNotes.add(home, note(1))
      await chats.send(home, 'second', [], true, false, 'queued-1')
      compact()
      await chats.send(home, 'third', [], true, false, 'queued-2')
      const waiting = () => chats['chats'].queuedMessages(home).map((entry) => entry.text)
      expect(waiting()).toEqual([`${routineRunsNote([note(1)])}second`, 'third'])
      chats.cancelQueued(home)
      await chats.send(home, 'fourth', [], true)
      expect(waiting()).toEqual([`${routineRunsNote([note(1)])}fourth`])
      daemon.reply = reply
    })

    it('tells the latest again once its context was compacted', async () => {
      await say('first')
      for (let n = 1; n <= 12; n++) runNotes.add(home, note(n))
      const told = await say('second')
      expect(told).toContain('更早的还有 2 条')
      compact()
      const again = await say('third')
      expect(again).toBe(`${routineRunsNote(Array.from({ length: 10 }, (_, index) => note(index + 3)))}third`)
      expect(await say('fourth')).toBe('fourth')
    })

    it('shows again one that went with the messages the user took back, and tells the agent again', async () => {
      await say('first')
      runNotes.add(home, note(1))
      await new Promise((resolve) => setTimeout(resolve, 5))
      await say('second')
      runNotes.add(home, note(2))
      const item = chats.chatPage(home).items.findLast((each) => each.kind === 'user')!
      await chats.rewind(home, item.stageId, item.id, 'second, edited')
      await expect.poll(() => sent().at(-1)).toBe(`${routineRunsNote([note(1), note(2)])}second, edited`)
      expect(shown()).toEqual(['run-1', 'run-2'])
    })

    it('keeps the latest fifty', async () => {
      await say('first')
      for (let n = 1; n <= 52; n++) runNotes.add(home, note(n))
      expect(await say('second')).toContain('有 50 条定时任务的结果')
    })

    it('shows one that came before the home was ever started once it is, and leaves them behind in a home put away', async () => {
      const fresh = await profiles.resetHome(worker.id)
      home = fresh.id
      runNotes.add(home, note(1))
      expect(shown()).toEqual([])
      await chats.continue(home)
      expect(await say('first')).toBe(`${routineRunsNote([note(1)])}first`)
      const { items } = chats.chatPage(home)
      expect(items.findIndex((item) => item.kind === 'notice')).toBeLessThan(items.findIndex((item) => item.kind === 'user'))
      runNotes.add(home, note(2))
      const next = await profiles.resetHome(worker.id)
      expect(shown(home)).toEqual(['run-1', 'run-2'])
      home = next.id
      await chats.continue(home)
      expect(await say('hello')).toBe('hello')
      expect(shown()).toEqual([])
    })
  })

  describe('once its agent runs on another model provider', () => {
    const provider = async (name: string, agent: 'claude' | 'hermes' = 'claude') => (await providers.save({
      id: null, name, preset: 'custom', agents: [agent], apiKey: `key-${name}`, openai: null,
      anthropic: { baseUrl: `https://${name}.example.org`, auth: 'auth_token', env: {} },
      models: ['big', 'small'].map((id) => ({ id: `${name}-${id}`, label: null, contextWindow: null, maxOutput: null, efforts: ['low', 'high'] })),
      defaultModel: `${name}-small`, smallModel: `${name}-small`
    })).id
    const key = () => daemon.spawns.at(-1)!.env?.ANTHROPIC_AUTH_TOKEN

    it('starts next on it and the agent\'s model, though core started again, and names the handoff once', async () => {
      const there = await provider('there')
      await say('first')
      conversations.setChatOptions(home, { claude: { model: 'haiku' } })
      save({ modelProvider: there, model: 'there-big', effort: 'high' })
      await chats.stop(home)
      await reopen()
      await chats.continue(home)
      expect([key(), optionOf('--model'), optionOf('--effort')]).toEqual(['key-there', 'there-big', 'high'])
      expect(daemon.spawns.at(-1)!.args).not.toContain('--resume')
      expect(chats.get(home).modelProvider).toBe(there)
      expect(sent()).toEqual([])
      await reopen()
      const carried = (await say('second'))!
      const file = handoffIn(carried)
      expect(carried).toBe(renewedHomeMessage(file, 'second', 'provider'))
      expect(readFileSync(file, 'utf8')).toContain('first')
      expect(await say('third')).toBe('third')
      await restart()
      expect([key(), daemon.spawns.at(-1)!.args.includes('--resume')]).toEqual(['key-there', true])
      expect(await say('fourth')).toBe('fourth')
    })

    it('goes back to the agent\'s own account, and tells the new session nothing it was started with', async () => {
      const there = await provider('there')
      save({ modelProvider: there, model: 'there-big', effort: null })
      await restart()
      await say('first')
      save({ modelProvider: null, model: 'haiku', instructions: 'Review first.' })
      await restart()
      expect(key()).not.toBe('key-there')
      expect(optionOf('--model')).toBe('haiku')
      expect(JSON.stringify(daemon.spawns.at(-1)!.args)).toContain('Review first.')
      const carried = (await say('second'))!
      expect(carried).toBe(renewedHomeMessage(handoffIn(carried), 'second', 'agent'))
    })

    it('moves a home an earlier edit left on the old one, its agent untouched since', async () => {
      const there = await provider('there')
      await say('first')
      save({ modelProvider: there, model: 'there-big', effort: null })
      // As a version that took the agent over without its provider left it.
      conversations.setProfile(home, profiles.saved(worker.id)!)
      expect(chats.get(home).modelProvider).toBeNull()
      await restart()
      expect([key(), optionOf('--model')]).toEqual(['key-there', 'there-big'])
      expect(chats.get(home).modelProvider).toBe(there)
      const carried = (await say('second'))!
      expect(carried).toBe(renewedHomeMessage(handoffIn(carried), 'second', 'provider'))
    })

    it('keeps the model picked in the conversation while the agent\'s provider and model stay', async () => {
      const there = await provider('there')
      save({ modelProvider: there, model: 'there-big', effort: null })
      await restart()
      await say('first')
      await chats.stop(home)
      conversations.setChatOptions(home, { claude: { model: 'there-small' } })
      save({ instructions: 'Review first.' })
      await restart()
      expect([key(), optionOf('--model')]).toEqual(['key-there', 'there-small'])
      expect(daemon.spawns.at(-1)!.args).toContain('--resume')
    })

    it('waits for the gateway of the old one to go, and tries again though core started again', async () => {
      const [here, there] = [await provider('here', 'hermes'), await provider('there', 'hermes')]
      worker = profiles.save({ name: 'Gateway', agent: 'hermes', capability: 'develop', instructions: 'Ship it.', modelProvider: here })
      home = (await profiles.openHome(worker.id)).id
      const provided = (await providers.resolve(here))!.provider
      conversations.startStage(home, 'hermes', null, 0, undefined, false, providerRoute(provided, providerEndpoint(provided, 'hermes')!))
      const cleanup = vi.spyOn(hermes.launch!, 'cleanup').mockResolvedValue(false)
      onTestFinished(() => cleanup.mockRestore())
      const before = daemon.spawns.length
      save({ modelProvider: there })
      await expect(chats.continue(home)).rejects.toMatchObject({ reason: 'provider-route-busy' })
      await reopen()
      await expect(chats.continue(home)).rejects.toMatchObject({ reason: 'provider-route-busy' })
      expect(cleanup).toHaveBeenCalledTimes(2)
      expect(daemon.spawns).toHaveLength(before)
      // Put back, it has nothing to wait for.
      save({ modelProvider: here })
      const prepare = vi.spyOn(hermes.launch!, 'prepare').mockRejectedValue(new Error('past the gateway'))
      onTestFinished(() => prepare.mockRestore())
      await expect(chats.continue(home)).rejects.toThrow('past the gateway')
      expect(cleanup).toHaveBeenCalledTimes(2)
      expect(chats.get(home).modelProvider).toBe(here)
    })
  })

  describe('being told of an edit', () => {
    beforeEach(async () => { await say('first') })

    it('says it with the next message though core started again since, and once', async () => {
      save({ name: 'Shipper', instructions: 'Review first.' })
      await restart()
      await reopen()
      expect(await say('second')).toBe(update('second'))
      expect(await say('third')).toBe('third')
      await reopen()
      await restart()
      expect(await say('fourth')).toBe('fourth')
    })

    it('says it when core started again before the home did', async () => {
      await chats.stop(home)
      save({ instructions: 'Review first.' })
      await reopen()
      await chats.continue(home)
      expect(await say('second')).toBe(update('second'))
    })

    it('says it again where the message did not go', async () => {
      save({ instructions: 'Review first.' })
      await restart()
      await expect(chats.send(home, 'lost', ['0'.repeat(64)])).rejects.toMatchObject({ reason: 'attachment-not-found' })
      const { request } = daemon
      const failing = vi.spyOn(daemon, 'request').mockImplementation(async (method, params) => {
        if (method === 'write') throw new Error('gone')
        return request(method, params)
      })
      await expect(chats.send(home, 'lost')).rejects.toThrow()
      failing.mockRestore()
      await restart()
      expect(await say('second')).toBe(update('second'))
      expect(await say('third')).toBe('third')
    })

    it('says it again where the queued message that held it was taken back', async () => {
      const { reply } = daemon
      daemon.reply = () => {}
      await chats.send(home, 'working')
      save({ instructions: 'Review first.' })
      await chats.send(home, 'waiting', [], true, false, 'waiting')
      chats.cancelQueued(home, 'waiting')
      daemon.reply = reply
      reply(chats.get(home).sessionId!, 'working')
      await expect.poll(() => chats.agentIdle(home)).toBe(true)
      expect(await say('second')).toBe(update('second'))
      expect(await say('third')).toBe('third')
    })

    it('says nothing of an agent put back as it was before its session heard', async () => {
      const { instructions } = worker
      save({ instructions: 'Review first.' })
      await restart()
      save({ instructions })
      await restart()
      expect(await say('second')).toBe('second')
    })

    it('says nothing to a home from before this was kept until its agent is edited', async () => {
      const forget = () => {
        const db = new DatabaseSync(path.join(root, 'antumi.db'))
        db.exec('DELETE FROM home_agent_told'); db.close()
      }
      forget()
      await reopen()
      expect(await say('second')).toBe('second')
      await restart()
      expect(await say('third')).toBe('third')
      forget()
      save({ instructions: 'Review first.' })
      await restart()
      expect(await say('fourth')).toBe(update('fourth'))
    })

    it('says it again where the message that said it was edited and sent anew', async () => {
      save({ instructions: 'Review first.' })
      await restart()
      await say('second')
      const item = chats.chatPage(home).items.findLast((each) => each.kind === 'user')!
      await chats.rewind(home, item.stageId, item.id, 'second, edited')
      await expect.poll(() => chats.agentIdle(home)).toBe(true)
      expect(sent().at(-1)).toBe(update('second, edited'))
      expect(await say('third')).toBe('third')
    })

    describe('once its session compacted its context', () => {
      const compact = () => daemon.emit(chats.get(home).sessionId!, { type: 'system', subtype: 'compact_boundary', compact_metadata: { trigger: 'auto', pre_tokens: 100_000 } })

      it('says again what a message had told it, once for each compaction', async () => {
        save({ instructions: 'Review first.' })
        await restart()
        expect(await say('second')).toBe(update('second'))
        compact()
        // The compaction is in the chat's log by now, and is not taken for another one.
        await reopen()
        expect(await say('third')).toBe(update('third'))
        await reopen()
        await restart()
        expect(await say('fourth')).toBe('fourth')
        compact()
        expect(await say('fifth')).toBe(update('fifth'))
      })

      it('hears of one that came while core was down', async () => {
        save({ instructions: 'Review first.' })
        await restart()
        await say('second')
        const { deliver } = daemon
        daemon.deliver = () => {}
        compact()
        daemon.deliver = deliver
        await reopen()
        expect(await say('third')).toBe(update('third'))
      })

      it('says nothing where its session has only what it was started with', async () => {
        compact()
        expect(await say('second')).toBe('second')
      })

      it('says who the agent is where it was put back as it was started, as the version between may be remembered', async () => {
        const { name } = worker
        save({ name: 'Shipper' })
        await restart()
        expect(await say('second')).toBe(update('second'))
        compact()
        save({ name })
        await restart()
        expect(await say('third')).toBe(update('third'))
        expect(await say('fourth')).toBe('fourth')
      })
    })

    it('leaves the agent\'s other conversations as they were started', async () => {
      const other = await chats.create('claude', [], true, { profile: profiles.get(worker.id) })
      save({ instructions: 'Review first.' })
      await chats.send(other.id, 'hello')
      expect(daemon.writes.filter((write) => write.sessionId === chats.get(other.id).sessionId).map((write) => JSON.stringify(write.frame)).join()).not.toContain('Review first.')
      expect(conversations.homeTold(other.id)).toBeNull()
    })
  })

  describe('on an agent whose session takes no newer instructions', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
    const asked = (sessionId: string, method: string) => daemon.written(sessionId).some((frame) => JSON.stringify(frame).includes(`"method":"${method}"`))
    // Answers a Codex start as app-server does, and says how the thread was asked for.
    const opens = async (thread: string) => {
      const sessionId = `pipe-${daemon.spawns.length + 1}`
      const starting = chats.continue(home)
      while (!asked(sessionId, 'initialize')) await settle()
      daemon.emit(sessionId, { id: 'antumi-init', result: {} })
      while (!asked(sessionId, 'thread/start') && !asked(sessionId, 'thread/resume')) await settle()
      const how = asked(sessionId, 'thread/resume') ? 'resumed' : 'started'
      daemon.emit(sessionId, { id: 'antumi-thread', result: { thread: { id: thread }, model: 'gpt-x' } })
      await starting
      return how
    }
    const turn = async (text: string) => {
      await chats.send(home, text)
      const sessionId = chats.get(home).sessionId!
      const inputs = daemon.written(sessionId).flatMap((frame) => {
        const params = typeof frame === 'object' && frame !== null && Reflect.get(frame, 'method') === 'turn/start' ? Reflect.get(frame, 'params') : null
        const input = params ? Reflect.get(params, 'input') : null
        return Array.isArray(input) ? [String(Reflect.get(input[0], 'text'))] : []
      })
      daemon.emit(sessionId, { method: 'turn/started', params: { turn: { id: text } } })
      daemon.emit(sessionId, { method: 'item/completed', params: { item: { type: 'agentMessage', id: `m-${text}`, text: `re: ${text}` } } })
      daemon.emit(sessionId, { method: 'turn/completed', params: { turn: { id: text, status: 'completed', error: null } } })
      await expect.poll(() => chats.agentIdle(home)).toBe(true)
      return inputs.at(-1)!
    }
    beforeEach(async () => {
      worker = profiles.save({ name: 'Coder', agent: 'codex', capability: 'develop', instructions: 'Ship it.' })
      home = (await profiles.openHome(worker.id)).id
      expect(await opens('thread-1')).toBe('started')
      expect(await turn('first')).toBe('first')
      await chats.stop(home)
    })

    it('goes on in a new session, core started again or not, and names the handoff with the next message', async () => {
      save({ instructions: 'Review first.' })
      await reopen()
      expect(await opens('thread-2')).toBe('started')
      // Core goes again before a message does: the new session still hears of the handoff, once.
      await reopen()
      const carried = await turn('second')
      expect(hasRenewedHomeNote(carried)).toBe(true)
      expect(withoutMessageNotes(carried)).toBe('second')
      expect(readFileSync(handoffIn(carried), 'utf8')).toContain('first')
      expect(await turn('third')).toBe('third')
      await chats.stop(home)
      expect(await opens('thread-2')).toBe('resumed')
      expect(await turn('fourth')).toBe('fourth')
    })

    it('renews its session once a start that failed is tried again', async () => {
      save({ instructions: 'Review first.' })
      const { request } = daemon
      const failing = vi.spyOn(daemon, 'request').mockImplementation(async (method, params) => {
        if (method === 'spawnPipe') throw new Error('no spawn')
        return request(method, params)
      })
      await expect(chats.continue(home)).rejects.toThrow('no spawn')
      failing.mockRestore()
      await reopen()
      expect(await opens('thread-2')).toBe('started')
      expect(hasRenewedHomeNote(await turn('second'))).toBe(true)
    })

    it('goes on in the session it has where the agent was put back as it was', async () => {
      const { instructions } = worker
      save({ instructions: 'Review first.' })
      save({ instructions })
      expect(await opens('thread-1')).toBe('resumed')
      expect(await turn('second')).toBe('second')
    })
  })
})
