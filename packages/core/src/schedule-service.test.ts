import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { conversationAlert, scheduledRunMessage, Task, WAKE_NOTE, type AgentKind, type AgentUsage, type ChatItem, type Routine, type ScheduledRun, type ScheduleTaskBlocker, type UnattendedMode } from '@antumi/protocol'
import { CONTINUE_TEXT, SCHEDULED_GO_TEXT, UNATTENDED_NOTE } from './agent-prompt'
import { memoriesIn, memoryFixture, REMEMBERED } from './memory-fixtures'
import { AttachmentStore } from './attachment-store'
import { pngBytes } from './image-fixtures'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { fakeChatDaemon } from './fake-chat-agent'
import { ProjectRegistry } from './project-registry'
import { Rejection } from './rejection'
import { ScheduleService, type PinnedAccount } from './schedule-service'
import { UsageLimitResumes } from './usage-limit-resume'
import { TaskStore } from './task-store'
import { UserQuestions } from './user-questions'
import { CredentialStore } from './credential-store'
import { ModelProviderStore } from './model-providers'
import { withTestDatabase } from './test-database'

const HOUR = 3_600_000

const pendingTask = (): Task => Task.parse({
  id: 'task-1', title: 'Dark mode', details: '', status: 'pending', repos: [], dependsOn: [], agent: 'claude', createdAt: 0, updatedAt: 0
})

describe('ScheduleService', () => {
  let root: string
  let database: string
  let tasks: TaskStore
  let store: ConversationStore
  let projects: ProjectRegistry
  let daemon: ReturnType<typeof fakeChatDaemon>
  let conversations: ConversationService
  let schedules: ScheduleService
  let clock: number
  let usage: AgentUsage[]
  // Readings of accounts chosen for a conversation; the agent's active one is in usage.
  let pinnedUsage: Record<string, AgentUsage[]>
  let refreshed: AgentKind[][]
  let mode: UnattendedMode
  let announced: ScheduledRun[]
  // The task the fake task service knows, how its start goes, and the starts asked of it.
  let task: Task | null
  let blocker: ScheduleTaskBlocker | null
  let startFails: Error | null
  let starts: Array<{ id: string; unattended: UnattendedMode }>
  let dependencies: Map<string, Task>
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  let limits: UsageLimitResumes
  let emitted: ChatItem[]
  // The one routine the fake routine service knows, the agent it picks for 'auto', and the runs
  // it heard of.
  let routine: Routine | null
  let picked: AgentKind
  let routinePass: () => Promise<void>
  let heard: ScheduledRun[]
  let beforeQuotaWait: ((agent: AgentKind) => Promise<void>) | undefined

  const readings = (pinned?: PinnedAccount) => (pinned ? pinnedUsage[pinned.account] ?? [] : usage)

  function serve(autoRun = false): void {
    conversations = new ConversationService(store, daemon, path.join(root, 'sessions'),
      (event) => {
        if (event.type !== 'chatItems') return
        limits.observe(event.conversationId, event.items)
        schedules.observe(event.conversationId, event.items)
      },
      projects, attachments())
    const target = conversations
    daemon.deliver = (event) => {
      if (event.event === 'data') target.handleData(event)
      else if (event.event === 'exit') target.handleExit(event.sessionId, event.exitCode)
      else target.handleStderr(event.sessionId, event.data)
    }
    schedules = new ScheduleService(database, {
      beforeQuotaWait: (agent) => beforeQuotaWait?.(agent) ?? Promise.resolve(),
      tasks: {
        get: (id) => (task?.id === id ? task : dependencies.get(id) ?? null),
        autoRuns: autoRun ? () => task?.autoRun ? [task] : [] : undefined,
        disableAutoRun: (id) => { if (task?.id === id) task = { ...task, autoRun: false } },
        scheduleBlocker: () => blocker,
        start: async (id, _allowBypass, unattended) => {
          starts.push({ id, unattended })
          if (startFails) throw startFails
          const started: Task = { ...pendingTask(), status: 'running', conversationId: 'chat-of-task' }
          task = started
          return started
        },
        resumeChat: async () => pendingTask()
      },
      conversations,
      usage: { list: readings, refresh: async (agents) => { refreshed.push([...agents]); return usage } },
      mode: () => mode,
      emit: (runs) => { announced = runs },
      limitChanged: (conversationId, limit) => limits.announce(conversationId, limit),
      routines: {
        pass: () => routinePass(),
        get: (id) => (routine?.id === id ? routine : null),
        pickAgent: () => picked,
        runChanged: (changed) => { heard.push(changed) }
      }
    }, () => clock)
    limits = new UsageLimitResumes(schedules, conversations, { list: readings }, (_conversationId, items) => emitted.push(...items), () => clock)
  }

  // The first `turns` messages Claude Code gets run into the five-hour limit; later ones go through.
  function limitTurns(turns: number, resetsAt: number | null): void {
    const answer = daemon.reply
    let left = turns
    daemon.reply = (sessionId, text) => {
      if (left <= 0) return answer(sessionId, text)
      left -= 1
      if (resetsAt !== null) daemon.emit(sessionId, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: resetsAt / 1000 } })
      daemon.emit(sessionId, { type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit", duration_ms: 20 })
    }
  }

  async function limitedChat(resetsAt: number | null = clock + HOUR) {
    limitTurns(1, resetsAt)
    const conversation = await conversations.create('claude', [])
    await conversations.send(conversation.id, 'refactor the payments module')
    await settle()
    const item = conversations.chatPage(conversation.id).items.find((each) => each.kind === 'usageLimit')
    if (!item) throw new Error('no usage limit item')
    return { id: conversation.id, item }
  }

  const statusOf = (item: ChatItem) => {
    const [decorated] = limits.decorate([item])
    return decorated?.kind === 'usageLimit' ? decorated : null
  }
  const continues = (id: string) => userTexts(id).filter((text) => text === CONTINUE_TEXT)
  const modeSwitches = (id: string) => daemon.written(conversations.get(id).sessionId ?? '').filter((frame) => JSON.stringify(frame).includes('set_permission_mode'))

  function attachments(): AttachmentStore {
    const dir = path.join(root, 'attachments')
    mkdirSync(dir, { recursive: true })
    return new AttachmentStore(dir)
  }

  function offersOpusAndSonnet(): void {
    const models = ['opus', 'sonnet'].map((id) => ({ id, label: id, description: null, efforts: [], isDefault: id === 'sonnet' }))
    vi.spyOn(conversations, 'chatCatalog').mockResolvedValue({ models })
    daemon.models = models.map(({ id }) => ({ value: id, displayName: id }))
  }

  function exhausted(resetsAt: number | null): AgentUsage[] {
    return [{ agent: 'claude', status: 'ok', plan: null, error: null, updatedAt: clock, resetCredits: null,
      windows: [{ kind: 'session', model: null, usedPercent: 100, windowMinutes: 300, resetsAt }] }]
  }

  // Ticks, then lets the started agent answer.
  async function due(): Promise<void> {
    await schedules.tick()
    await settle()
  }

  const userTexts = (id: string) => conversations.chatPage(id).items.flatMap((item) => (item.kind === 'user' ? [item.text] : []))
  const run = (id: string) => schedules.list().find((each) => each.id === id)

  beforeEach(() => {
    beforeQuotaWait = undefined
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-schedule-'))
    database = path.join(root, 'antumi.db')
    tasks = new TaskStore(database)
    store = new ConversationStore(database)
    projects = new ProjectRegistry(database)
    daemon = fakeChatDaemon()
    clock = Date.now()
    usage = []
    pinnedUsage = {}
    refreshed = []
    mode = 'acceptEdits'
    announced = []
    emitted = []
    task = null
    blocker = null
    startFails = null
    starts = []
    dependencies = new Map()
    routine = null
    routinePass = async () => {}
    picked = 'claude'
    heard = []
    serve()
  })

  afterEach(async () => {
    await schedules.stop()
    projects.close()
    store.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('rejects Cursor scheduling and rechecks a target whose agent changed before dispatch', async () => {
    task = { ...pendingTask(), agent: 'cursor' }
    expect(() => schedules.create({ kind: 'task', taskId: task!.id }, clock + HOUR)).toThrow(expect.objectContaining({ reason: 'agent-unattended-unsupported' }))
    task = pendingTask()
    const scheduled = schedules.create({ kind: 'task', taskId: task.id }, clock + HOUR)
    task = { ...task, agent: 'cursor' }
    clock += HOUR
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'failed', error: 'agent-unattended-unsupported' })
    expect(starts).toEqual([])
  })

  it('gives a scheduled message what the memory store has on it, and asks nothing about going on in Antumi\'s words', async () => {
    let outside = false
    const store2 = memoryFixture({ conversation: (id) => ({ ...conversations.get(id), ...(outside ? { autoInvestigationId: 'a' } : {}) }) })
    schedules.setMemory(store2.additions)
    const conversation = await conversations.create('claude', [])
    schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'Tidy the docs' }, clock)
    await due()
    expect(memoriesIn(conversations.chatPage(conversation.id).items)).toEqual([[REMEMBERED]])
    expect(store2.asked()).toEqual(['Tidy the docs'])
    schedules.create({ kind: 'conversation', conversationId: conversation.id, text: '' }, clock)
    await due()
    outside = true
    schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'And the tests' }, clock)
    await due()
    expect(memoriesIn(conversations.chatPage(conversation.id).items)).toEqual([[REMEMBERED], [], []])
    expect(store2.asked()).toHaveLength(1)
    expect(store2.remember).not.toHaveBeenCalled()
  })

  it('runs a conversation on a model provider whatever the agent\'s own quota says, and waits on no reset of it', async () => {
    const credentials = new CredentialStore(path.join(root, 'credentials.json'))
    await credentials.load()
    const providers = new ModelProviderStore(path.join(root, 'model-providers.json'), credentials)
    await providers.load()
    conversations.setModelProviders(providers)
    const { id: modelProvider } = await providers.save({
      id: null, name: 'Gateway', preset: 'custom', agents: ['claude'], apiKey: 'k',
      anthropic: { baseUrl: 'http://127.0.0.1:4000', auth: 'auth_token', env: {} }, openai: null,
      models: [{ id: 'gw', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'gw', smallModel: 'gw'
    })
    usage = exhausted(clock + 2 * HOUR)
    const conversation = await conversations.create('claude', [], undefined, { modelProvider })
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'Implement the plan' }, clock)
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'started', conversationId: conversation.id })
    // A limit the provider sets says when it lifts, or nothing: never the agent's own reset.
    limitTurns(1, null)
    await conversations.send(conversation.id, 'again')
    await settle()
    const item = conversations.chatPage(conversation.id).items.find((each) => each.kind === 'usageLimit')
    expect(item && statusOf(item)?.resetsAt).toBeNull()
    expect(refreshed).toEqual([])
  })

  it('sends a conversation\'s message once its time has come and the quota has reset, unattended', async () => {
    const conversation = await conversations.create('claude', [])
    const resetsAt = clock + 2 * HOUR
    usage = exhausted(resetsAt)
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'Implement the plan' }, clock + HOUR)
    expect(scheduled).toMatchObject({ status: 'waiting', title: '新会话', agent: 'claude', notBefore: clock + HOUR })
    expect(announced.map((each) => each.id)).toEqual([scheduled.id])

    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'waiting', resetsAt: null })
    clock += HOUR
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'waiting', resetsAt })
    expect(userTexts(conversation.id)).toEqual([])

    usage = []
    clock = resetsAt + 5_000
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'started', conversationId: conversation.id, settledAt: clock })
    expect(userTexts(conversation.id)).toEqual([`${UNATTENDED_NOTE}\n\nImplement the plan`])
    expect(daemon.written(conversations.get(conversation.id).sessionId ?? '')).toEqual(expect.arrayContaining([
      expect.objectContaining({ request: { subtype: 'set_permission_mode', mode: 'acceptEdits' } })
    ]))

    await due()
    expect(userTexts(conversation.id)).toHaveLength(1)
    expect(new Set(refreshed.flat())).toEqual(new Set(['claude']))
  })

  it.each([false, true])('rejects creating a run for a forced read-only conversation (bypass=%s)', async (bypass) => {
    mode = bypass ? 'bypass' : 'acceptEdits'
    const conversation = await conversations.create('claude', [], false, { readOnly: true })
    expect(() => schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'later' }, clock + HOUR))
      .toThrow(expect.objectContaining({ reason: 'chat-option-invalid' }))
    expect(schedules.list()).toEqual([])
  })

  it('leaves the manual turn awaiting approval while a busy scheduled run waits for retry', async () => {
    const conversation = await conversations.create('claude', [])
    daemon.reply = () => {}
    await conversations.send(conversation.id, 'manual turn')
    mode = 'bypass'
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'later' }, clock)
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'waiting', error: 'chat-busy', attempts: 1 })
    daemon.emit(conversation.sessionId!, { type: 'control_request', request_id: 'manual-approval',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'fixture-command' }, tool_use_id: 'command' } })
    await settle()
    expect(conversations.chatPage(conversation.id).items.find((item) => item.kind === 'approval')).toMatchObject({ resolution: null })
    expect(conversations.isUnattended(conversation.id)).toBe(false)
  })

  it('rejects a persisted run when its conversation becomes forced read-only before execution', async () => {
    const conversation = await conversations.create('claude', [])
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'later' }, clock + HOUR)
    store.setWorkspaceReadOnly(conversation.id, true)
    await schedules.stop()
    serve()
    mode = 'bypass'
    clock += HOUR
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'failed', error: 'chat-option-invalid' })
    expect(userTexts(conversation.id)).toEqual([])
    expect(conversations.isUnattended(conversation.id)).toBe(false)
  })

  it('keeps instruction-only read-only members schedulable', async () => {
    const conversation = await conversations.create('claude', [])
    store.setWorkspaceReadOnly(conversation.id, true, true)
    mode = 'bypass'
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'later' }, clock)
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'started' })
  })

  it('sends the pictures a message was scheduled with, and pictures alone as they are', async () => {
    const image = (await new AttachmentStore(path.join(root, 'attachments')).put(pngBytes(4, 3))).id
    const conversation = await conversations.create('claude', [])
    schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'What is wrong here?', images: [image] }, null)
    await due()
    const pictures = () => conversations.chatPage(conversation.id).items.flatMap((item) => (item.kind === 'user' ? [item.images.map((each) => each.id)] : []))
    expect(userTexts(conversation.id)).toEqual([`${UNATTENDED_NOTE}\n\nWhat is wrong here?`])
    expect(pictures()).toEqual([[image]])

    const alone = await conversations.create('claude', [])
    schedules.create({ kind: 'conversation', conversationId: alone.id, text: '', images: [image] }, null)
    await due()
    // Not the go-ahead to carry out a plan: the pictures are the message.
    expect(userTexts(alone.id)).toEqual([UNATTENDED_NOTE])
  })

  it('starts a released agent again in the unattended mode, and goes on with its plan when told nothing more', async () => {
    const conversation = await conversations.create('claude', [])
    await conversations.stop(conversation.id)
    mode = 'bypass'
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: '' }, null)
    await due()
    expect(run(scheduled.id)?.status).toBe('started')
    expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions']))
    expect(userTexts(conversation.id)).toEqual([`${UNATTENDED_NOTE}\n\n${SCHEDULED_GO_TEXT}`])
  })

  it('approves a plan the agent waits on, rather than sending into its turn', async () => {
    const conversation = await conversations.create('claude', [])
    const sessionId = conversations.get(conversation.id).sessionId ?? ''
    daemon.reply = (id) => daemon.emit(id, {
      type: 'control_request', request_id: 'plan-1',
      request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan' }, tool_use_id: 'toolu_plan-1' }
    })
    await conversations.send(conversation.id, 'Plan the refactor')
    await settle()
    expect(conversations.get(conversation.id).chat?.turn).toBe('awaiting')

    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: '' }, null)
    await due()
    expect(run(scheduled.id)?.status).toBe('started')
    expect(daemon.written(sessionId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'control_response', response: expect.objectContaining({ request_id: 'plan-1' }) })
    ]))
    expect(userTexts(conversation.id)).toEqual(['Plan the refactor'])
  })

  it('drops a scheduled approval once the user answers the plan themselves', async () => {
    const conversation = await conversations.create('claude', [])
    daemon.reply = (id) => daemon.emit(id, {
      type: 'control_request', request_id: 'plan-1',
      request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan' }, tool_use_id: 'toolu_plan-1' }
    })
    await conversations.send(conversation.id, 'Plan the refactor')
    await settle()
    const approval = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: '' }, clock + HOUR)
    const message = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'and add tests' }, clock + HOUR)
    expect(approval.target).toMatchObject({ plan: 'plan-1' })

    await conversations.respond(conversation.id, 'plan-1', { decision: 'allow' })
    await settle()
    expect(run(approval.id)).toMatchObject({ status: 'cancelled', error: 'plan-answered' })
    expect(run(message.id)?.status).toBe('waiting')
  })

  it('runs the pass asked for during one that fails, then and later, and only logs the failure', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    let passes = 0
    let failing = true
    routinePass = async () => {
      passes += 1
      if (failing) {
        failing = false
        throw new Error('disk I/O error')
      }
    }
    for (const total of [2, 4]) {
      failing = total === 2
      schedules.kick()
      schedules.kick()
      await vi.waitFor(() => expect(passes).toBe(total))
      await settle()
    }
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })

  it('goes one run per agent at a time, in the order the user put them', async () => {
    const first = await conversations.create('claude', [])
    const second = await conversations.create('claude', [])
    // The first run's turn keeps going until the test ends it.
    const answer = daemon.reply
    daemon.reply = () => {}
    const a = schedules.create({ kind: 'conversation', conversationId: first.id, text: 'first' }, clock + HOUR)
    const b = schedules.create({ kind: 'conversation', conversationId: second.id, text: 'second' }, clock + HOUR)
    schedules.reorder([b.id, a.id])
    expect(schedules.list().map((each) => each.id)).toEqual([b.id, a.id])

    clock += HOUR
    await due()
    expect(run(b.id)?.status).toBe('started')
    expect(run(a.id)?.status).toBe('waiting')
    await due()
    expect(run(a.id)).toMatchObject({ status: 'waiting', heldBy: run(b.id)?.title })

    daemon.reply = answer
    const sessionId = conversations.get(second.id).sessionId ?? ''
    daemon.emit(sessionId, { type: 'result', subtype: 'success', is_error: false, result: 'done', terminal_reason: 'completed', duration_ms: 5 })
    await due()
    expect(run(a.id)?.status).toBe('started')
  })

  it('lets the next run go once the user carries the running one\'s conversation on themselves', async () => {
    const first = await conversations.create('claude', [])
    const second = await conversations.create('claude', [])
    daemon.reply = () => {}
    const a = schedules.create({ kind: 'conversation', conversationId: first.id, text: 'first' }, clock + HOUR)
    const b = schedules.create({ kind: 'conversation', conversationId: second.id, text: 'second' }, clock + HOUR)
    clock += HOUR
    await due()
    await due()
    expect(run(b.id)?.status).toBe('waiting')

    clock += 1
    schedules.userActed(first.id, clock)
    await due()
    expect(run(b.id)).toMatchObject({ status: 'started', heldBy: null })
  })

  it('starts runs of an agent side by side while its quota has room, but not just after it came back', async () => {
    const quota = (usedPercent: number): AgentUsage[] => [{ agent: 'claude', status: 'ok', plan: null, error: null, updatedAt: clock, resetCredits: null,
      windows: [{ kind: 'session', model: null, usedPercent, windowMinutes: 300, resetsAt: clock + 4 * HOUR }] }]
    const chats = await Promise.all([1, 2, 3].map(() => conversations.create('claude', [])))
    daemon.reply = () => {}
    usage = exhausted(clock + HOUR)
    const [a, b, c] = chats.map((chat, index) => schedules.create({ kind: 'conversation', conversationId: chat.id, text: `run ${index}` }, null))
    await due()
    expect(run(a!.id)?.status).toBe('waiting')

    clock += HOUR + 10_000
    usage = quota(10)
    await due()
    await due()
    expect([run(a!.id)?.status, run(b!.id)?.status]).toEqual(['started', 'waiting'])

    clock += 30 * 60_000
    usage = quota(70)
    await due()
    expect(run(b!.id)?.status).toBe('waiting')
    usage = quota(20)
    await due()
    expect([run(b!.id)?.status, run(c!.id)?.status]).toEqual(['started', 'waiting'])
    await due()
    expect(run(c!.id)?.status).toBe('started')
  })

  describe('with a cap on one model', () => {
    const capped = (resetsAt: number): AgentUsage[] => [{ agent: 'claude', status: 'ok', plan: null, error: null, updatedAt: clock, resetCredits: null, windows: [
      { kind: 'session', model: null, usedPercent: 10, windowMinutes: 300, resetsAt: clock + 4 * HOUR },
      { kind: 'weekly', model: 'Opus', usedPercent: 100, windowMinutes: 10_080, resetsAt }
    ] }]
    beforeEach(() => { offersOpusAndSonnet() })
    const message = async (model?: string) => {
      const chat = await conversations.create('claude', [], undefined, { model })
      return schedules.create({ kind: 'conversation', conversationId: chat.id, text: 'go' }, null)
    }

    it('holds back the runs on that model until it resets, and starts the others side by side', async () => {
      const resetsAt = clock + 48 * HOUR
      usage = capped(resetsAt)
      daemon.reply = () => {}
      const opus = await message('opus')
      const others = [await message('sonnet'), await message()]
      await due()
      await due()
      expect(run(opus.id)).toMatchObject({ status: 'waiting', resetsAt })
      expect(others.map((each) => run(each.id)?.status)).toEqual(['started', 'started'])

      clock = resetsAt + 5_000
      usage = []
      for (const { conversationId } of others.map((each) => run(each.id)!)) schedules.userActed(conversationId!, clock)
      await due()
      expect(run(opus.id)?.status).toBe('started')
    })

    it('looks again before the reset, as the conversation may be on another model by then', async () => {
      usage = capped(clock + 48 * HOUR)
      const chat = await conversations.create('claude', [], undefined, { model: 'opus' })
      const scheduled = schedules.create({ kind: 'conversation', conversationId: chat.id, text: 'go' }, null)
      await due()
      expect(run(scheduled.id)?.status).toBe('waiting')
      await conversations.setOption(chat.id, 'model', 'sonnet')
      clock += 15 * 60_000
      usage = capped(clock + 47 * HOUR)
      await due()
      expect(run(scheduled.id)?.status).toBe('started')
    })

    it('goes by the model a task is set to start on', async () => {
      usage = capped(clock + 48 * HOUR)
      task = { ...pendingTask(), launch: { model: 'opus' } }
      const scheduled = schedules.create({ kind: 'task', taskId: 'task-1' }, null)
      await due()
      expect(run(scheduled.id)?.status).toBe('waiting')
      expect(starts).toEqual([])
      task = { ...pendingTask(), launch: { model: 'sonnet' } }
      clock += 15 * 60_000
      usage = capped(clock + 47 * HOUR)
      await due()
      expect(starts).toHaveLength(1)
    })

    it('asks for no other account or reset, which the cap on one model is not for', async () => {
      const asked: AgentKind[] = []
      beforeQuotaWait = async (agent) => { asked.push(agent) }
      usage = capped(clock + 48 * HOUR)
      await message('opus')
      await due()
      expect(asked).toEqual([])
    })
  })

  it('starts a task carried out unattended, and drops it once the task is started by hand or deleted', async () => {
    task = pendingTask()
    blocker = 'dependencies-unfinished'
    expect(() => schedules.create({ kind: 'task', taskId: 'task-1' }, null)).toThrow(expect.objectContaining({ reason: 'dependencies-unfinished' }))
    blocker = null
    const scheduled = schedules.create({ kind: 'task', taskId: 'task-1' }, clock + HOUR)
    expect(() => schedules.create({ kind: 'task', taskId: 'task-1' }, null)).toThrow(expect.objectContaining({ reason: 'already-scheduled' }))

    mode = 'bypass'
    expect(await schedules.runNow(scheduled.id)).toMatchObject({ status: 'started', conversationId: 'chat-of-task' })
    expect(starts).toEqual([{ id: 'task-1', unattended: 'bypass' }])

    task = pendingTask()
    const again = schedules.create({ kind: 'task', taskId: 'task-1' }, clock + HOUR)
    schedules.taskChanged({ id: 'task-1', status: 'running', conversationId: null })
    expect(run(again.id)).toMatchObject({ status: 'cancelled', error: 'task-started' })
    const third = schedules.create({ kind: 'task', taskId: 'task-1' }, clock + HOUR)
    schedules.taskDeleted('task-1')
    expect(run(third.id)).toMatchObject({ status: 'cancelled', error: 'task-not-found' })
  })

  it('tries again after a start that failed, and gives up on one its rules refuse', async () => {
    task = pendingTask()
    const scheduled = schedules.create({ kind: 'task', taskId: 'task-1' }, clock + HOUR)
    clock += HOUR
    startFails = new Error('spawn failed')
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'waiting', attempts: 1, error: 'spawn failed' })
    await due()
    expect(starts).toHaveLength(1)

    clock += 60_000
    startFails = new Rejection('missing-repo')
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'failed', attempts: 2, error: 'missing-repo' })
    // Dismissed, it stays in the list, seen, and clients are told.
    announced = []
    schedules.dismiss(scheduled.id)
    expect(announced).toMatchObject([{ id: scheduled.id, seenAt: clock }])
    announced = []
    schedules.dismiss(scheduled.id)
    expect(announced).toEqual([])
    expect(run(scheduled.id)).toMatchObject({ status: 'failed', error: 'missing-repo', seenAt: clock })
    schedules.clear()
    expect(schedules.list()).toEqual([])
  })

  it('waits out a provider route that is still shutting down instead of failing the run', async () => {
    task = pendingTask()
    const scheduled = schedules.create({ kind: 'task', taskId: 'task-1' }, clock + HOUR)
    clock += HOUR
    startFails = new Rejection('provider-route-busy')
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'waiting', attempts: 1, error: 'provider-route-busy' })
    expect(starts).toHaveLength(1)

    startFails = null
    clock += 60_000
    await due()
    expect(run(scheduled.id)).toMatchObject({ status: 'started' })
  })

  it('keeps a capacity-blocked run queued without using retry attempts and starts when a slot opens', async () => {
    conversations.setCapacity({ maxConcurrentAgents: 1, agentConcurrency: { claude: 1 } }, () => { void schedules.tick() })
    // At work, so it is not let go to make room.
    daemon.reply = () => {}
    const live = await conversations.create('claude', [])
    await conversations.send(live.id, 'still going')
    task = pendingTask()
    const queued = schedules.create({ kind: 'task', taskId: 'task-1' }, null)
    await due()
    expect(run(queued.id)).toMatchObject({ status: 'waiting', attempts: 0 })
    expect(starts).toHaveLength(0)

    daemon.exit(live.sessionId!, 0)
    await due()
    expect(run(queued.id)).toMatchObject({ status: 'started', attempts: 0 })
    expect(starts).toHaveLength(1)
  })

  it('starts a run whose slots only idle agents hold, without waiting for them to go', async () => {
    conversations.setCapacity({ maxConcurrentAgents: 1, agentConcurrency: { claude: 1 } }, () => { void schedules.tick() })
    const idle = await conversations.create('claude', [])
    await conversations.send(idle.id, 'done already')
    task = pendingTask()
    const queued = schedules.create({ kind: 'task', taskId: 'task-1' }, null)
    await due()
    // The idle one is stopped once the run's own chat launches (ConversationService.room).
    expect(run(queued.id)).toMatchObject({ status: 'started', attempts: 0 })
    expect(starts).toHaveLength(1)
  })

  it('does not exhaust retries if capacity becomes full between admission and launch', async () => {
    task = pendingTask()
    startFails = new Rejection('agent-capacity')
    const queued = schedules.create({ kind: 'task', taskId: 'task-1' }, null)
    await due()
    expect(run(queued.id)).toMatchObject({ status: 'waiting', attempts: 0, error: 'agent-capacity' })
    clock += 60_000
    startFails = null
    await due()
    expect(run(queued.id)).toMatchObject({ status: 'started', attempts: 0 })
  })

  it('takes a start core was making when it stopped as made, once its message went out', async () => {
    const conversation = await conversations.create('claude', [])
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'go' }, clock + HOUR)
    await conversations.send(conversation.id, 'go', [], false, false, `schedule:${scheduled.id}`)
    await settle()
    withTestDatabase(database, (raw) => raw.prepare("UPDATE scheduled_runs SET status = 'starting' WHERE id = ?").run(scheduled.id))
    await schedules.stop()
    serve()
    schedules.start()
    expect(run(scheduled.id)).toMatchObject({ status: 'started', conversationId: conversation.id })
    expect(schedules.openCount()).toBe(0)
  })

  it('lets the user edit, cancel and run a waiting run, and not one that is settled', async () => {
    const conversation = await conversations.create('claude', [])
    const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: 'first draft' }, clock + HOUR)
    expect(schedules.update(scheduled.id, { text: 'second draft', notBefore: clock + 2 * HOUR }))
      .toMatchObject({ target: { text: 'second draft' }, notBefore: clock + 2 * HOUR })
    expect(schedules.openCount()).toBe(1)
    expect(schedules.cancel(scheduled.id)).toMatchObject({ status: 'cancelled' })
    expect(() => schedules.cancel(scheduled.id)).toThrow(expect.objectContaining({ reason: 'schedule-settled' }))
    await expect(schedules.runNow(scheduled.id)).rejects.toMatchObject({ reason: 'schedule-settled' })
    expect(schedules.openCount()).toBe(0)
  })

  describe('resuming after a usage limit', () => {
    it('checks automatic resets before the natural reset deadline and resumes immediately once quota is restored', async () => {
      const resetsAt = clock + HOUR
      usage = exhausted(resetsAt)
      const { id } = await limitedChat(resetsAt)
      const checked: AgentKind[] = []
      beforeQuotaWait = async (agent) => { checked.push(agent); usage = []; schedules.quotaRestored(agent) }
      await due()
      expect(checked).toEqual(['claude'])
      expect(continues(id)).toHaveLength(1)
      expect(schedules.list()[0]).toMatchObject({ status: 'started', notBefore: null })
    })

    it('preserves a user-edited future deadline when quota is restored', async () => {
      const resetsAt = clock + HOUR
      const { id } = await limitedChat(resetsAt)
      const waiting = schedules.list()[0]
      if (!waiting) throw new Error('missing scheduled resume')
      schedules.update(waiting.id, { notBefore: clock + 2 * HOUR })
      schedules.quotaRestored('claude')
      await due()
      expect(continues(id)).toHaveLength(0)
      expect(run(waiting.id)?.notBefore).toBe(clock + 2 * HOUR)
    })

    it('schedules a resume ahead of the queue, and resumes once the limit lifts, keeping the mode', async () => {
      const resetsAt = clock + HOUR
      const { id, item } = await limitedChat(resetsAt)
      const [run] = schedules.list()
      expect(run).toMatchObject({ target: { kind: 'resume', conversationId: id, stageId: item.stageId, itemId: item.id }, status: 'waiting', notBefore: resetsAt + 5_000 })
      expect(statusOf(item)).toMatchObject({ status: 'waiting', autoContinue: true, resetsAt, continueAt: resetsAt + 5_000, runId: run?.id })

      await due()
      expect(continues(id)).toHaveLength(0)
      clock = resetsAt + 5_000
      await due()
      expect(continues(id)).toHaveLength(1)
      expect(modeSwitches(id)).toEqual([])
      expect(userTexts(id).at(-1)).not.toContain(UNATTENDED_NOTE)
      expect(statusOf(item)).toMatchObject({ status: 'continued', continuedAt: clock, continueAt: null })
      expect(emitted.at(-1)).toMatchObject({ kind: 'usageLimit', status: 'continued' })

      clock += HOUR
      await due()
      expect(continues(id)).toHaveLength(1)
    })

    it('moves to another account with quota and goes on at once there, resuming the same session', async () => {
      let active = 'default'
      conversations.setAccounts({
        exists: () => true,
        activeOf: () => active,
        launch: async () => ({ id: active, env: active === 'default' ? null : { CLAUDE_CONFIG_DIR: `/accounts/${active}` } })
      })
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, (_conversationId, items) => emitted.push(...items), () => clock,
        (_agent, spent) => (spent === active ? (active = 'work') : active))
      const { id, item } = await limitedChat(clock + HOUR)
      const session = conversations.stages(id).at(-1)?.providerSessionId
      expect(schedules.list()[0]).toMatchObject({ target: { kind: 'resume', switchedTo: 'work' }, notBefore: null })
      expect(statusOf(item)).toMatchObject({ switchedTo: 'work' })
      await due()
      expect(continues(id)).toHaveLength(1)
      const stage = conversations.stages(id).at(-1)
      expect(stage).toMatchObject({ account: 'work', providerSessionId: session })
      expect(daemon.spawns.at(-1)?.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/work' })
      expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--resume', session]))
      expect(statusOf(item)?.status).toBe('continued')
    })

    // Claude exits 143 when stopped, Codex 0; a stop core made is logged as one either way, so the held message moves.
    it.each([143, 0])('moves to another account when a limit interrupts a turn with a queued message held (stopped agent exits %i)', async (termExitCode) => {
      daemon.termExitCode = termExitCode
      let active = 'default'
      conversations.setAccounts({
        exists: () => true,
        activeOf: () => active,
        launch: async () => ({ id: active, env: active === 'default' ? null : { CLAUDE_CONFIG_DIR: `/accounts/${active}` } })
      })
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, (_conversationId, items) => emitted.push(...items), () => clock,
        (_agent, spent) => (spent === active ? (active = 'work') : active))
      const resetsAt = clock + HOUR
      const answer = daemon.reply
      let paused: string | null = null
      daemon.reply = (sessionId, text) => {
        if (paused === null) { paused = sessionId; return }
        answer(sessionId, text)
      }
      const conversation = await conversations.create('claude', [])
      const queueOfCurrentStage = () => {
        const stageId = conversations.stages(conversation.id).at(-1)?.id
        const state = conversations.chatPage(conversation.id).items.find((each) => each.kind === 'state' && each.stageId === stageId)
        return state?.kind === 'state' ? state.queue : null
      }
      await conversations.send(conversation.id, 'refactor the payments module')
      await settle()
      expect(paused).not.toBeNull()
      await conversations.send(conversation.id, 'queued while the turn runs', [], true)
      expect(queueOfCurrentStage()).toEqual([expect.objectContaining({ text: 'queued while the turn runs', held: false })])
      const session = conversations.stages(conversation.id).at(-1)?.providerSessionId

      daemon.emit(paused!, { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: resetsAt / 1000 } })
      daemon.emit(paused!, { type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit", duration_ms: 20 })
      await settle()
      const item = conversations.chatPage(conversation.id).items.find((each) => each.kind === 'usageLimit')
      if (!item) throw new Error('no usage limit item')
      expect(schedules.list()[0]).toMatchObject({ target: { kind: 'resume', switchedTo: 'work' }, notBefore: null })
      expect(conversations.stages(conversation.id).at(-1)).toMatchObject({ account: 'work', providerSessionId: session })
      expect(daemon.spawns.at(-1)?.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/work' })
      expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--resume', session]))
      expect(queueOfCurrentStage()).toEqual([expect.objectContaining({ text: 'queued while the turn runs', held: true })])
      await due()
      expect(continues(conversation.id)).toHaveLength(1)
      expect(statusOf(item)?.status).toBe('continued')
    })

    it.each(['rate limit', 'team member'])('keeps the %s out of ordinary quota resumes and automatic account switching', async (kind) => {
      conversations.setAccounts({ exists: () => true, activeOf: () => 'default', launch: async () => ({ id: 'default', env: null }) })
      const conversation = await conversations.create('claude', [])
      const stage = conversations.stages(conversation.id).at(-1)!
      const switchAccount = vi.fn(() => 'work')
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, () => {}, () => clock, switchAccount)
      const item: Extract<ChatItem, { kind: 'usageLimit' }> = {
        kind: 'usageLimit', stageId: stage.id, id: 'limit:1', revision: 0, at: clock, message: 'limit reached',
        resetsAt: clock + HOUR, autoContinue: false, status: 'waiting', continueAt: null, continuedAt: null, error: null,
        ...(kind === 'rate limit' ? { rateLimited: true } : {})
      }
      vi.spyOn(conversations, 'get').mockReturnValue({
        ...conversation, agent: 'workbuddy', ...(kind === 'team member' ? { squadRunId: 'squad-1' } : {})
      })
      vi.spyOn(conversations, 'chatItem').mockReturnValue(item)
      limits.observe(conversation.id, [item])
      expect(switchAccount).not.toHaveBeenCalled()
      expect(schedules.list()).toEqual([])
      const reason = kind === 'team member' ? 'squad-managed' : 'usage-limit-settled'
      expect(() => limits.setAutoContinue(conversation.id, stage.id, item.id, true)).toThrow(expect.objectContaining({ reason }))
      await expect(limits.retry(conversation.id, stage.id, item.id)).rejects.toMatchObject({ reason })

      // An old core could already have queued one before the current core replays the turn.
      const legacy = schedules.createResume(conversation.id, { stageId: stage.id, itemId: item.id }, item.resetsAt, { held: true })
      await expect(schedules.runNow(legacy.id)).rejects.toMatchObject({ reason })
      expect(continues(conversation.id)).toHaveLength(0)
    })

    it('keeps a conversation on the account chosen for it: it starts and waits out its limit there, and moves only when switched', async () => {
      let active = 'default'
      const homes: Record<string, string> = { work: '/accounts/work', cn: '/accounts/cn' }
      conversations.setAccounts({
        exists: (_agent, id) => id === 'default' || id in homes,
        activeOf: () => active,
        launch: async (_agent, picked) => { const id = picked ?? active; return { id, env: homes[id] ? { CLAUDE_CONFIG_DIR: homes[id] } : null } }
      })
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, (_conversationId, items) => emitted.push(...items), () => clock,
        (_agent, spent) => (spent === active ? (active = 'work') : active))
      limitTurns(1, clock + HOUR)
      await expect(conversations.create('claude', [], undefined, { account: 'gone' })).rejects.toMatchObject({ reason: 'account-unknown' })
      const created = await conversations.create('claude', [], undefined, { account: 'cn' })
      expect(created.chatOptions?.account).toBe('cn')
      await conversations.send(created.id, 'refactor the payments module')
      await settle()
      expect(daemon.spawns.at(-1)?.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/cn' })
      const session = conversations.stages(created.id).at(-1)?.providerSessionId
      // Its limit waits for that account's reset: the agent's active account is not moved for it.
      expect(schedules.list()[0]?.target).not.toHaveProperty('switchedTo')
      expect(active).toBe('default')
      await expect(conversations.setAccount(created.id, 'gone')).rejects.toMatchObject({ reason: 'account-unknown' })
      // Switched while idle: its agent starts again on the new one, resuming the session.
      const switched = await conversations.setAccount(created.id, 'work')
      expect(switched.chatOptions?.account).toBe('work')
      await settle()
      expect(conversations.stages(created.id).at(-1)).toMatchObject({ account: 'work', providerSessionId: session })
      expect(daemon.spawns.at(-1)?.env).toMatchObject({ CLAUDE_CONFIG_DIR: '/accounts/work' })
      expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--resume', session]))
      // Cleared, it follows the agent's active account again.
      expect((await conversations.setAccount(created.id, null)).chatOptions?.account).toBeNull()
    })

    describe('on an account chosen for the conversation', () => {
      async function pinnedLimit() {
        conversations.setAccounts({ exists: () => true, activeOf: () => 'default', launch: async (_agent, picked) => ({ id: picked ?? 'default', env: null }) })
        limitTurns(1, null)
        const { id } = await conversations.create('claude', [], undefined, { account: 'cn' })
        await conversations.send(id, 'refactor the payments module')
        await settle()
        return id
      }

      it("waits for that account's reset, not the active one's", async () => {
        const resetsAt = clock + 2 * HOUR
        usage = exhausted(clock + HOUR)
        pinnedUsage = { cn: exhausted(resetsAt) }
        const id = await pinnedLimit()
        expect(schedules.list()[0]).toMatchObject({ resetsAt, notBefore: resetsAt + 5_000 })
        clock += HOUR + 10_000
        await due()
        expect(continues(id)).toHaveLength(0)
        clock = resetsAt + 5_000
        await due()
        expect(continues(id)).toHaveLength(1)
      })

      it('goes on once that account has quota, though the active one is used up', async () => {
        const checked: AgentKind[] = []
        beforeQuotaWait = async (agent) => { checked.push(agent) }
        usage = exhausted(clock + 5 * HOUR)
        const id = await pinnedLimit()
        await due()
        expect(continues(id)).toHaveLength(1)
        expect(checked).toEqual([])
      })

      it('is held while that account is used up, though the active one has quota', async () => {
        pinnedUsage = { cn: exhausted(null) }
        const id = await pinnedLimit()
        await due()
        expect(continues(id)).toHaveLength(0)
        const resetsAt = clock + HOUR
        pinnedUsage = { cn: exhausted(resetsAt) }
        clock += 16 * 60_000
        await due()
        expect(continues(id)).toHaveLength(0)
        expect(schedules.list()[0]).toMatchObject({ status: 'waiting', resetsAt })
      })
    })

    it('starts an idle agent again before a message once its account was signed in as another, resuming the session', async () => {
      let owner: string | null = 'first'
      conversations.setAccounts({ exists: () => true, activeOf: () => 'default', launch: async () => ({ id: 'default', env: null }), signInOwner: async () => owner })
      const { id } = await conversations.create('claude', [])
      await conversations.send(id, 'refactor the payments module')
      await settle()
      const session = conversations.stages(id).at(-1)?.providerSessionId
      const spawned = daemon.spawns.length
      // The same sign-in, and one that cannot be read for now, leave it running.
      await conversations.send(id, 'go on')
      await settle()
      owner = null
      await conversations.send(id, 'go on')
      await settle()
      expect(daemon.spawns).toHaveLength(spawned)
      owner = 'second'
      await conversations.send(id, 'on the other account')
      await settle()
      expect(daemon.spawns).toHaveLength(spawned + 1)
      expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--resume', session]))
      expect(userTexts(id).at(-1)).toContain('on the other account')
      await conversations.send(id, 'and on')
      await settle()
      expect(daemon.spawns).toHaveLength(spawned + 1)
    })

    it('resumes from a limit in a new process once its account was signed in as another', async () => {
      let owner = 'first'
      conversations.setAccounts({ exists: () => true, activeOf: () => 'default', launch: async () => ({ id: 'default', env: null }), signInOwner: async () => owner })
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, (_conversationId, items) => emitted.push(...items), () => clock, () => null)
      const { id } = await limitedChat(clock + HOUR)
      const spawned = daemon.spawns.length
      owner = 'second'
      clock += HOUR + 5_000
      await due()
      expect(daemon.spawns).toHaveLength(spawned + 1)
      expect(continues(id)).toHaveLength(1)
    })

    it('waits for the reset as before when no other account has quota', async () => {
      conversations.setAccounts({ exists: () => true, activeOf: () => 'default', launch: async () => ({ id: 'default', env: null }) })
      limits = new UsageLimitResumes(schedules, conversations, { list: () => usage }, (_conversationId, items) => emitted.push(...items), () => clock, () => null)
      const resetsAt = clock + HOUR
      await limitedChat(resetsAt)
      expect(schedules.list()[0]).toMatchObject({ target: { kind: 'resume' }, notBefore: resetsAt + 5_000 })
      expect(schedules.list()[0]?.target).not.toHaveProperty('switchedTo')
    })

    it('goes on in a new stage when the agent was released meanwhile, resuming its session', async () => {
      const { id, item } = await limitedChat()
      await conversations.releaseIdle(Date.now() + 31 * 60_000)
      expect(conversations.get(id).sessionId).toBeNull()
      clock += 2 * HOUR
      await due()
      expect(conversations.get(id).sessionId).not.toBeNull()
      expect(daemon.spawns.at(-1)?.args).toEqual(expect.arrayContaining(['--resume']))
      expect(continues(id)).toHaveLength(1)
      expect(statusOf(item)?.status).toBe('continued')
    })

    it('waits on when the fresh reading says the limit has not lifted, and learns the reset from it when the agent did not say', async () => {
      const { id, item } = await limitedChat()
      const later = clock + 3 * HOUR
      usage = exhausted(later)
      clock += 2 * HOUR
      await due()
      expect(continues(id)).toHaveLength(0)
      expect(statusOf(item)).toMatchObject({ status: 'waiting', resetsAt: later, continueAt: later + 5_000 })

      clock = Date.now()
      usage = exhausted(clock + HOUR)
      const second = await limitedChat(null)
      expect(statusOf(second.item)).toMatchObject({ resetsAt: clock + HOUR, continueAt: clock + HOUR + 5_000 })
    })

    it('settles the card when the user goes on, and lets an unticked card be checked again', async () => {
      const first = await limitedChat()
      // A limit the user's own message ran into, while it was being sent, stays.
      limits.cancelFor(first.id, clock - 1)
      expect(statusOf(first.item)?.status).toBe('waiting')
      limits.cancelFor(first.id, clock + 1)
      clock += 2 * HOUR
      await due()
      expect(continues(first.id)).toHaveLength(0)
      expect(statusOf(first.item)).toMatchObject({ status: 'cancelled', autoContinue: false })
      expect(() => limits.setAutoContinue(first.id, first.item.stageId, first.item.id, true)).toThrow(expect.objectContaining({ reason: 'usage-limit-settled' }))

      clock = Date.now()
      const second = await limitedChat(clock + HOUR)
      limits.setAutoContinue(second.id, second.item.stageId, second.item.id, false)
      clock += 2 * HOUR
      await due()
      expect(continues(second.id)).toHaveLength(0)
      // Unchecked, the card stays for the user to check again or retry.
      expect(statusOf(second.item)).toMatchObject({ status: 'waiting', autoContinue: false, continueAt: null })
      expect(schedules.openCount()).toBe(0)
      limits.setAutoContinue(second.id, second.item.stageId, second.item.id, true)
      await due()
      expect(continues(second.id)).toHaveLength(1)
    })

    it('lets one retry through at a time, and continues at once without waiting for the reset', async () => {
      const { id, item } = await limitedChat()
      const [first, second] = await Promise.allSettled([
        limits.retry(id, item.stageId, item.id),
        limits.retry(id, item.stageId, item.id)
      ])
      expect(first.status).toBe('fulfilled')
      expect(second).toMatchObject({ status: 'rejected', reason: expect.objectContaining({ reason: 'usage-limit-busy' }) })
      await settle()
      expect(continues(id)).toHaveLength(1)
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-settled' })
    })

    it('does not send again for a try that went out before core stopped, under either name', async () => {
      const { id, item } = await limitedChat()
      const [run] = schedules.list()
      await conversations.send(id, CONTINUE_TEXT, [], false, false, `usage-limit:${run?.id}`)
      await settle()
      withTestDatabase(database, (raw) => raw.prepare("UPDATE scheduled_runs SET status = 'starting'").run())
      await schedules.stop()
      serve()
      schedules.start()
      expect(statusOf(item)?.status).toBe('continued')
      expect(continues(id)).toHaveLength(1)
    })

    it('only shows a limit a replayed log brings back from before it was seen', async () => {
      const { id, item } = await limitedChat()
      const old = { ...item, id: 'limit:old', at: clock - HOUR }
      limits.observe(id, [old])
      expect(schedules.openCount()).toBe(1)
      expect(statusOf(old)).toMatchObject({ status: 'cancelled', autoContinue: false, runId: null })
      expect(statusOf({ ...item, id: 'limit:unknown' })).toMatchObject({ status: 'cancelled', autoContinue: false, continueAt: null })
    })

    it('drops the resume of a task chat whose task is no longer worked on, and of a chat handed to the other agent', async () => {
      const first = await limitedChat()
      schedules.taskChanged({ id: 'task-9', status: 'review', conversationId: first.id })
      expect(statusOf(first.item)?.status).toBe('cancelled')
      clock = Date.now()
      const second = await limitedChat()
      schedules.conversationChanged({ id: second.id, agent: 'codex' })
      expect(statusOf(second.item)?.status).toBe('cancelled')
      expect(schedules.openCount()).toBe(0)
    })

    it('lets a run the user scheduled take a limit over, continuing the stopped turn in its words', async () => {
      limitTurns(1, clock + HOUR)
      const conversation = await conversations.create('claude', [])
      const scheduled = schedules.create({ kind: 'conversation', conversationId: conversation.id, text: '' }, clock + 2 * HOUR)
      await conversations.send(conversation.id, 'refactor the payments module')
      await settle()
      const item = conversations.chatPage(conversation.id).items.find((each) => each.kind === 'usageLimit')
      expect(schedules.list().filter((run) => run.status === 'waiting')).toHaveLength(1)
      expect(run(scheduled.id)?.target).toMatchObject({ kind: 'conversation', resumes: { stageId: item?.stageId, itemId: item?.id } })
      expect(item && statusOf(item)).toMatchObject({ status: 'waiting', autoContinue: true, continueAt: clock + 2 * HOUR, runId: scheduled.id })

      clock += 2 * HOUR
      await due()
      expect(userTexts(conversation.id)).toEqual(['refactor the payments module', `${UNATTENDED_NOTE}\n\n${CONTINUE_TEXT}`])
      expect(item && statusOf(item)?.status).toBe('continued')
    })

    it('turns a waiting resume into the run the user schedules on that chat, under the same id', async () => {
      const { id, item } = await limitedChat()
      const [resume] = schedules.list()
      const converted = schedules.create({ kind: 'conversation', conversationId: id, text: 'and then run the tests' }, null)
      expect(converted.id).toBe(resume?.id)
      expect(converted.target).toMatchObject({ kind: 'conversation', text: 'and then run the tests', resumes: { stageId: item.stageId, itemId: item.id } })
      expect(schedules.list()).toHaveLength(1)

      await due()
      expect(userTexts(id)).toEqual(['refactor the payments module', `${UNATTENDED_NOTE}\n\nand then run the tests`])
      expect(statusOf(item)?.status).toBe('continued')
    })

    it('resumes before a run the user scheduled that is due at the same time', async () => {
      const other = await conversations.create('claude', [])
      usage = exhausted(clock + HOUR)
      const user = schedules.create({ kind: 'conversation', conversationId: other.id, text: 'nightly' }, null)
      await due()
      const { id } = await limitedChat(clock + HOUR)
      expect(schedules.list().map((each) => each.target.kind)).toEqual(['resume', 'conversation'])

      usage = []
      clock += HOUR + 5_000
      await due()
      expect(continues(id)).toHaveLength(1)
      expect(run(user.id)?.status).toBe('waiting')
    })

    it('waits a while before resuming again when the resume itself ran into the limit', async () => {
      // Items carry the real time, so the reset stays within a few minutes of it.
      const MINUTE = 60_000
      limitTurns(2, null)
      usage = exhausted(clock + MINUTE)
      const conversation = await conversations.create('claude', [])
      await conversations.send(conversation.id, 'go')
      await settle()
      expect(schedules.list()[0]?.notBefore).toBe(clock + MINUTE + 5_000)

      usage = []
      clock += MINUTE + 5_000
      await due()
      expect(continues(conversation.id)).toHaveLength(1)
      const again = schedules.list().find((each) => each.status === 'waiting')
      expect(again?.notBefore).toBe(clock + 15 * 60_000)
      await due()
      expect(continues(conversation.id)).toHaveLength(1)
    })

    it('stops going on by itself after three resumes in a row each ran straight back into the limit', async () => {
      limitTurns(5, null)
      const conversation = await conversations.create('claude', [])
      await conversations.send(conversation.id, 'go')
      await settle()
      // The first resume goes at once (no reset is known); the ones after it wait a while: sent now here.
      for (let waiting = schedules.list().find((each) => each.status === 'waiting'), tries = 0; waiting && tries < 10; waiting = schedules.list().find((each) => each.status === 'waiting'), tries++) {
        await schedules.runNow(waiting.id)
        await settle()
      }
      expect(continues(conversation.id)).toHaveLength(3)
      expect(schedules.list().filter((each) => each.status === 'waiting')).toEqual([])
      const limited = conversations.chatPage(conversation.id).items.filter((each) => each.kind === 'usageLimit')
      const last = limited.at(-1)
      if (!last) throw new Error('no usage limit item')
      expect(statusOf(last)).toMatchObject({ status: 'waiting', autoContinue: false, autoContinueStopped: true })
      expect(statusOf(limited[0]!)).toMatchObject({ status: 'continued' })

      // Retried by hand, it goes on now; ticked again, core goes on by itself as at first.
      await limits.retry(conversation.id, last.stageId, last.id)
      await settle()
      expect(continues(conversation.id)).toHaveLength(4)
      const next = conversations.chatPage(conversation.id).items.filter((each) => each.kind === 'usageLimit').at(-1)
      if (!next || next.id === last.id) throw new Error('no new usage limit item')
      expect(statusOf(next)).toMatchObject({ status: 'waiting', autoContinue: true })
    })

    it('retries an unticked card at once', async () => {
      const { id, item } = await limitedChat(clock + HOUR)
      limits.setAutoContinue(id, item.stageId, item.id, false)
      await limits.retry(id, item.stageId, item.id)
      await settle()
      expect(continues(id)).toHaveLength(1)
      expect(statusOf(item)).toMatchObject({ status: 'continued' })
    })

    it('retries a failed card at once and stays retryable until one attempt succeeds', async () => {
      const { id, item } = await limitedChat(clock + HOUR)
      const failContinue = vi.spyOn(conversations, 'continue')
        .mockRejectedValueOnce(new Rejection('start-failed', 'first launch failed'))
        .mockRejectedValueOnce(new Rejection('start-failed', 'second launch failed'))
      try {
        await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-retry-failed' })
        expect(statusOf(item)).toMatchObject({ status: 'waiting', autoContinue: false, error: 'start-failed' })

        // Retrying a failed card creates a fresh try instead of rejecting as usage-limit-settled.
        await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-retry-failed' })
        expect(statusOf(item)).toMatchObject({ status: 'waiting', autoContinue: false, error: 'start-failed' })
      } finally {
        failContinue.mockRestore()
      }

      await limits.retry(id, item.stageId, item.id)
      await settle()
      expect(continues(id)).toHaveLength(1)
      expect(statusOf(item)).toMatchObject({ status: 'continued', error: null })
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-settled' })
    })

    it('retries a failed card without sending a separately scheduled message early', async () => {
      const resetsAt = clock + HOUR
      const { id, item } = await limitedChat(resetsAt)
      const failContinue = vi.spyOn(conversations, 'continue')
        .mockRejectedValueOnce(new Rejection('start-failed', 'launch failed'))
      try {
        clock = resetsAt + 5_000
        await due()
      } finally {
        failContinue.mockRestore()
      }
      expect(statusOf(item)).toMatchObject({ status: 'waiting', autoContinue: false, error: 'start-failed' })

      const sendAt = clock + HOUR
      const later = schedules.create({ kind: 'conversation', conversationId: id, text: 'send an hour later' }, sendAt)

      await limits.retry(id, item.stageId, item.id)
      await settle()
      expect(continues(id)).toHaveLength(1)
      expect(userTexts(id).some((text) => text.includes('send an hour later'))).toBe(false)
      expect(statusOf(item)).toMatchObject({ status: 'continued', error: null })
      expect(run(later.id)).toMatchObject({ status: 'waiting', notBefore: sendAt, target: { kind: 'conversation', conversationId: id, text: 'send an hour later' } })
      expect(run(later.id)?.target).not.toHaveProperty('resumes')

      clock = sendAt
      await due()
      expect(run(later.id)).toMatchObject({ status: 'started' })
      expect(userTexts(id).at(-1)).toContain('send an hour later')
    })

    it('keeps a failed card settled across restart after the user sends another message', async () => {
      const { id, item } = await limitedChat()
      const failedRun = statusOf(item)?.runId
      vi.spyOn(conversations, 'continue').mockRejectedValueOnce(new Rejection('start-failed'))
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-retry-failed' })

      clock += 1
      const since = limits.mark()
      await conversations.send(id, 'go on here')
      limits.cancelFor(id, since)
      await settle()
      await schedules.stop()
      serve()

      expect(statusOf(item)).toMatchObject({ status: 'cancelled', autoContinue: false })
      expect(run(failedRun ?? '')).toMatchObject({ status: 'failed', error: 'start-failed' })
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-settled' })
      expect(continues(id)).toHaveLength(0)
    })

    it('settles an earlier failed card when a new limit arrives in the same conversation', async () => {
      const { id, item } = await limitedChat()
      vi.spyOn(conversations, 'continue').mockRejectedValueOnce(new Rejection('start-failed'))
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-retry-failed' })

      const newer = { ...item, id: 'limit:newer', resetsAt: clock + 2 * HOUR }
      limits.observe(id, [newer])
      const scheduled = statusOf(newer)?.runId
      expect(statusOf(item)).toMatchObject({ status: 'cancelled', autoContinue: false })
      await expect(limits.retry(id, item.stageId, item.id)).rejects.toMatchObject({ reason: 'usage-limit-settled' })
      expect(continues(id)).toHaveLength(0)
      expect(run(scheduled ?? '')).toMatchObject({ status: 'waiting', resetsAt: newer.resetsAt })
    })

    it('does not send a resume that was superseded while the agent was being readied', async () => {
      const { id, item } = await limitedChat()
      let ready = () => {}
      const pending = new Promise<void>((resolve) => { ready = resolve })
      vi.spyOn(conversations, 'continue').mockImplementationOnce(async () => {
        await pending
        return conversations.get(id)
      })
      const retrying = limits.retry(id, item.stageId, item.id)
      await settle()

      const newer = { ...item, id: 'limit:newer', resetsAt: clock + 2 * HOUR }
      limits.observe(id, [newer])
      ready()
      await expect(retrying).rejects.toMatchObject({ reason: 'usage-limit-retry-failed' })
      expect(statusOf(item)).toMatchObject({ status: 'cancelled', autoContinue: false })
      expect(statusOf(newer)).toMatchObject({ status: 'waiting', autoContinue: true })
      expect(continues(id)).toHaveLength(0)
    })

    it('counts limits in a row afresh once a turn finishes between them', async () => {
      limitTurns(1, null)
      const conversation = await conversations.create('claude', [])
      for (let round = 0; round < 4; round++) {
        await conversations.send(conversation.id, `go ${round}`)
        await settle()
        // The first message ran into the limit; its resume goes through and finishes the turn.
        const waiting = schedules.list().find((each) => each.status === 'waiting')
        if (waiting) {
          await schedules.runNow(waiting.id)
          await settle()
        }
        limitTurns(1, null)
      }
      const limited = conversations.chatPage(conversation.id).items.filter((each) => each.kind === 'usageLimit')
      expect(limited.map((each) => statusOf(each)?.autoContinueStopped ?? false)).not.toContain(true)
    })
  })

  describe("a routine's runs", () => {
    const ROUTINE_ID = '00000000-0000-4000-8000-000000000101'
    function daily(patch: Partial<Extract<Routine['target'], { kind: 'new' }>> = {}, enabled = true): Routine {
      return {
        id: ROUTINE_ID, title: '日报', enabled, schedule: { kind: 'daily', time: '09:00' },
        target: { kind: 'new', agent: 'claude', projectPaths: [], text: '写今天的日报', ...patch },
        nextRunAt: null, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 0, updatedAt: 0
      }
    }
    const rows = () => withTestDatabase(database, (raw) => raw.prepare('SELECT id, status, conversation_id AS conversationId, routine_id AS routineId, due_at AS dueAt, finished_at AS finishedAt, outcome, seen_at AS seenAt, error FROM scheduled_runs ORDER BY created_at').all())

    it('waits for the cap on the model a routine is set to, not on another', async () => {
      const resetsAt = clock + 48 * HOUR
      offersOpusAndSonnet()
      usage = [{ agent: 'claude', status: 'ok', plan: null, error: null, updatedAt: clock, resetCredits: null,
        windows: [{ kind: 'weekly', model: 'Opus', usedPercent: 100, windowMinutes: 10_080, resetsAt }] }]
      routine = daily({ model: 'opus' })
      const made = schedules.insertRoutineRun(routine, clock - 60_000, 'claude')!
      await due()
      expect(run(made.id)).toMatchObject({ status: 'waiting', resetsAt })
      routine = daily({ model: 'sonnet' })
      clock += 15 * 60_000
      await due()
      expect(rows()[0]).toMatchObject({ id: made.id, status: 'started' })
    })

    it('runs a routine on its saved provider despite exhausted native quota', async () => {
      const credentials = new CredentialStore(path.join(root, 'credentials.json'))
      await credentials.load()
      const providers = new ModelProviderStore(path.join(root, 'model-providers.json'), credentials)
      await providers.load()
      conversations.setModelProviders(providers)
      const saved = await providers.save({
        id: null, name: 'Routine gateway', preset: 'custom', agents: ['claude'], apiKey: 'routine-key',
        anthropic: { baseUrl: 'http://127.0.0.1:4000', auth: 'auth_token', env: {} }, openai: null,
        models: [{ id: 'routine-model', label: null, contextWindow: null, maxOutput: null, efforts: [] }],
        defaultModel: 'routine-model', smallModel: 'routine-model'
      })
      usage = exhausted(clock + 2 * HOUR)
      routine = daily({ modelProvider: saved.id, model: 'routine-model' })
      const made = schedules.insertRoutineRun(routine, clock - 60_000, 'claude')!
      await due()
      expect(rows()[0]).toMatchObject({ id: made.id, status: 'started' })
      expect(conversations.get(made.id).modelProvider).toBe(saved.id)
      expect(daemon.spawns.at(-1)?.args).toContain('routine-model')
      expect(daemon.spawns.at(-1)?.env?.ANTHROPIC_AUTH_TOKEN).toBe('routine-key')
      await providers.remove(saved.id)
    })

    it('opens a conversation under its own id, named for the routine, and sends the instruction unattended', async () => {
      routine = daily()
      const made = schedules.insertRoutineRun(routine, clock - 60_000, 'claude')!
      expect(made).toMatchObject({ target: { kind: 'routine', routineId: ROUTINE_ID }, routineId: ROUTINE_ID, dueAt: clock - 60_000, title: '日报', status: 'waiting' })
      await due()
      const conversation = conversations.get(made.id)
      expect(conversation).toMatchObject({ id: made.id, routineId: ROUTINE_ID, titleLocked: true, agent: 'claude' })
      expect(conversation.title.startsWith('日报 · ')).toBe(true)
      expect(userTexts(made.id)).toEqual([scheduledRunMessage(UNATTENDED_NOTE, '写今天的日报', '日报', true)])
      expect(rows()).toEqual([expect.objectContaining({ id: made.id, status: 'started', conversationId: made.id, finishedAt: null })])
      expect(heard.map((each) => each.status)).toContain('started')
      // The list keeps the run while it is open only; once started it is the routine's history.
      expect(schedules.list()).toEqual([])
    })

    it('makes one run per occurrence, however often the routine comes round to it', () => {
      routine = daily()
      const first = schedules.insertRoutineRun(routine, 1000, 'claude')
      expect(first).not.toBeNull()
      expect(schedules.insertRoutineRun(routine, 1000, 'claude')).toBeNull()
      expect(schedules.recordSkippedRun(routine, 1000, 'previous-running', 'claude')).toBeNull()
      expect(schedules.insertRoutineRun(routine, 2000, 'claude')).not.toBeNull()
      expect(rows()).toHaveLength(2)
    })

    it('keeps the conversation it already made when a start is tried again', async () => {
      routine = daily()
      const made = schedules.insertRoutineRun(routine, clock - 60_000, 'claude')!
      // Core stopped after opening the conversation, before sending: the run was still starting.
      await conversations.create('claude', [], undefined, {}, { id: ROUTINE_ID, title: '日报 · 早' }, made.id)
      withTestDatabase(database, (raw) => raw.prepare("UPDATE scheduled_runs SET status = 'starting', conversation_id = ? WHERE id = ?").run(made.id, made.id))
      await schedules.stop()
      serve()
      schedules.start()
      expect(rows()[0]).toMatchObject({ status: 'waiting', conversationId: made.id })
      await due()
      expect(rows()[0]).toMatchObject({ status: 'started', conversationId: made.id })
      expect(store.list().map((each) => each.id)).toEqual([made.id])
      expect(userTexts(made.id)).toEqual([scheduledRunMessage(UNATTENDED_NOTE, '写今天的日报', '日报', true)])
    })

    it('blocks the next occurrence while a run is open or at work, skipped records notwithstanding', async () => {
      routine = daily()
      const made = schedules.insertRoutineRun(routine, 1000, 'claude')!
      expect(schedules.hasBlockingRun(ROUTINE_ID)).toBe(true)
      await due()
      expect(schedules.hasBlockingRun(ROUTINE_ID)).toBe(true)
      schedules.recordSkippedRun(routine, 2000, 'previous-running', 'claude')
      expect(schedules.hasBlockingRun(ROUTINE_ID)).toBe(true)
      expect(schedules.markFinished(made.id, 'awaiting', clock)).toBe(true)
      expect(schedules.hasBlockingRun(ROUTINE_ID)).toBe(false)
      expect(schedules.unfinishedRoutineRuns().map((each) => each.id)).toEqual([made.id])
      expect(schedules.markFinished(made.id, 'completed', clock + 1)).toBe(true)
      expect(schedules.unfinishedRoutineRuns()).toEqual([])
    })

    it('settles an outcome once, reopens a question that was answered, and counts what is unread', async () => {
      routine = daily()
      const made = schedules.insertRoutineRun(routine, 1000, 'claude')!
      await due()
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(0)
      expect(schedules.markFinished(made.id, 'awaiting', clock)).toBe(true)
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(1)
      expect(schedules.markSeen(made.id)).toBe(true)
      expect(schedules.markSeen(made.id)).toBe(false)
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(0)
      // The question answered, the turn ends: that is new to look at.
      expect(schedules.markFinished(made.id, 'completed', clock + 1)).toBe(true)
      expect(rows()[0]).toMatchObject({ outcome: 'completed', seenAt: null })
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(1)
      // A turn replayed from the log changes nothing more.
      expect(schedules.markFinished(made.id, 'failed', clock + 2, 'again')).toBe(false)
      expect(rows()[0]).toMatchObject({ outcome: 'completed', error: null })
      expect(schedules.markAllSeen(ROUTINE_ID)).toBe(true)
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(0)
      expect(schedules.runsFor(ROUTINE_ID, null, 10).map((each) => each.id)).toEqual([made.id])
      expect(schedules.lastRunFor(ROUTINE_ID)?.id).toBe(made.id)
      schedules.clear()
      expect(rows()).toHaveLength(1)
      schedules.deleteRoutineRuns(ROUTINE_ID)
      expect(rows()).toHaveLength(0)
    })

    it('fails a run whose routine is gone or paused, and says which', async () => {
      routine = daily()
      const made = schedules.insertRoutineRun(routine, 1000, 'claude')!
      routine = daily({}, false)
      await due()
      expect(rows()[0]).toMatchObject({ id: made.id, status: 'failed', error: 'routine-paused' })
      expect(schedules.unreadCount(ROUTINE_ID)).toBe(1)
      routine = daily()
      const second = schedules.insertRoutineRun(routine, 2000, 'claude')!
      routine = null
      await due()
      expect(rows()[1]).toMatchObject({ id: second.id, status: 'cancelled', error: 'routine-not-found' })
      const third = schedules.insertRoutineRun(daily(), 3000, 'claude')!
      schedules.cancelRoutineRuns(ROUTINE_ID, 'routine-paused')
      expect(rows()[2]).toMatchObject({ id: third.id, status: 'cancelled', error: 'routine-paused' })
    })

    it("gives an 'auto' routine's run the agent with quota when it starts, and keeps it from then on", async () => {
      routine = daily({ agent: 'auto' })
      // Codex had the quota when the run was made; by the time it starts, Claude does.
      const made = schedules.insertRoutineRun(routine, 1000, 'codex')!
      picked = 'claude'
      await due()
      expect(rows()[0]).toMatchObject({ status: 'started', conversationId: made.id })
      expect(conversations.get(made.id).agent).toBe('claude')
      expect(run(made.id)).toBeUndefined()
      expect(heard.find((each) => each.status === 'started')?.agent).toBe('claude')
    })
  })

  describe('automatic dependency runs', () => {
    async function arm(): Promise<void> {
      await schedules.stop()
      serve(true)
      task = { ...pendingTask(), autoRun: true, dependsOn: ['first', 'second'] }
      dependencies.set('first', { ...pendingTask(), id: 'first', status: 'done' })
      dependencies.set('second', { ...pendingTask(), id: 'second', status: 'review' })
    }

    function complete(): void {
      dependencies.set('second', { ...pendingTask(), id: 'second', status: 'done' })
    }

    it('waits for every dependency to be accepted, then starts exactly once across competing ticks', async () => {
      await arm()
      await due()
      const queued = schedules.list()[0]
      expect(queued).toMatchObject({ target: { kind: 'task', taskId: 'task-1', afterDependencies: true }, status: 'waiting', attempts: 0 })
      expect(starts).toEqual([])
      dependencies.set('second', { ...pendingTask(), id: 'second', status: 'abandoned' })
      await due()
      expect(starts).toEqual([])
      complete()
      schedules.taskChanged(dependencies.get('second') ?? pendingTask())
      await Promise.all([schedules.tick(), schedules.tick(), schedules.tick()])
      expect(starts).toEqual([{ id: 'task-1', unattended: 'acceptEdits' }])
      expect(run(queued?.id ?? '')).toMatchObject({ status: 'started' })
      expect(task?.autoRun).toBeFalsy()
      await due()
      expect(starts).toHaveLength(1)
      expect(schedules.list()).toHaveLength(1)
    })

    it('cannot force an automatic run to ignore its unfinished dependencies', async () => {
      await arm()
      await due()
      const queued = schedules.list()[0]
      await expect(schedules.runNow(queued?.id ?? '')).rejects.toMatchObject({ reason: 'dependencies-unfinished' })
      expect(run(queued?.id ?? '')?.status).toBe('waiting')
      expect(task?.autoRun).toBe(true)
      expect(starts).toEqual([])
    })

    it('cancels when the switch is turned off and permits one fresh run when rearmed', async () => {
      await arm()
      await due()
      const first = schedules.list()[0]
      task = { ...pendingTask(), autoRun: false, dependsOn: ['first', 'second'] }
      schedules.taskChanged(task)
      complete()
      await due()
      expect(run(first?.id ?? '')?.status).toBe('cancelled')
      expect(starts).toEqual([])
      task = { ...task, autoRun: true }
      await due()
      expect(starts).toHaveLength(1)
      expect(schedules.list()).toHaveLength(2)
    })

    it('turns the switch off when the user cancels the queued run', async () => {
      await arm()
      await due()
      schedules.cancel(schedules.list()[0]?.id ?? '')
      expect(task?.autoRun).toBe(false)
      complete()
      await due()
      expect(starts).toEqual([])
      expect(schedules.list()).toHaveLength(1)
    })

    it('restores the same queue row after a restart and recovers a switch disabled before queue cancellation', async () => {
      await arm()
      await due()
      const queued = schedules.list()[0]
      await schedules.stop()
      serve(true)
      schedules.start()
      await due()
      expect(schedules.list()).toHaveLength(1)
      expect(schedules.list()[0]?.id).toBe(queued?.id)
      task = { ...pendingTask(), autoRun: false, dependsOn: ['first', 'second'] }
      await schedules.stop()
      serve(true)
      await due()
      expect(run(queued?.id ?? '')?.status).toBe('cancelled')
      expect(starts).toEqual([])
    })

    it('finds an armed task without a queue row after a restart and starts once dependencies completed offline', async () => {
      await arm()
      complete()
      await schedules.stop()
      serve(true)
      schedules.start()
      await due()
      expect(starts).toHaveLength(1)
      expect(schedules.list()).toHaveLength(1)
      expect(schedules.list()[0]?.status).toBe('started')
    })

    it('keeps waiting for quota after dependencies finish, using the unattended mode', async () => {
      await arm()
      complete()
      usage = exhausted(clock + HOUR)
      mode = 'bypass'
      await due()
      expect(starts).toEqual([])
      expect(task?.autoRun).toBe(true)
      expect(schedules.list()[0]).toMatchObject({ status: 'waiting', resetsAt: clock + HOUR })
      clock += HOUR + 5_001
      usage = []
      await due()
      expect(starts).toEqual([{ id: 'task-1', unattended: 'bypass' }])
    })

    it('leaves a failed start in history and does not create an endless series of retries', async () => {
      await arm()
      complete()
      startFails = new Rejection('missing-repo')
      await due()
      expect(schedules.list()[0]).toMatchObject({ status: 'failed', error: 'missing-repo' })
      expect(task?.autoRun).toBe(false)
      clock += HOUR
      await due()
      expect(starts).toHaveLength(1)
      expect(schedules.list()).toHaveLength(1)
    })

    it('does not duplicate or cancel a task already scheduled by hand when auto-run is disabled', async () => {
      await arm()
      complete()
      task = { ...pendingTask(), dependsOn: ['first', 'second'] }
      const manual = schedules.create({ kind: 'task', taskId: task.id }, clock + HOUR)
      task = { ...task, autoRun: true }
      await due()
      expect(schedules.list()).toHaveLength(1)
      task = { ...task, autoRun: false }
      schedules.taskChanged(task)
      await due()
      expect(run(manual.id)?.status).toBe('waiting')
      schedules.cancel(manual.id)
    })

    it('does not start if a prerequisite is missing or a task loses all dependencies', async () => {
      await arm()
      dependencies.delete('second')
      await due()
      expect(starts).toEqual([])
      task = { ...pendingTask(), autoRun: true, dependsOn: [] }
      schedules.taskChanged(task)
      await due()
      expect(task?.autoRun).toBe(false)
      expect(starts).toEqual([])
    })
  })

  describe("an agent's wake-ups for its own conversation", () => {
    const wakeText = (note: string) => scheduledRunMessage(WAKE_NOTE, note, null, true)
    const asks = (id: string) => daemon.emit(id, {
      type: 'control_request', request_id: 'ask-1',
      request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'rm -rf build' }, tool_use_id: 'toolu_ask-1' }
    })
    const lastMode = () => daemon.spawns.map((spawn) => spawn.args).filter((args) => args.includes('stream-json')).map((args) => args[args.indexOf('--permission-mode') + 1]).at(-1)
    async function chatIn(permissionMode: 'ask' | 'plan' | 'bypass') {
      const chat = await conversations.create('claude', [], permissionMode === 'bypass' || undefined, { permissionMode })
      conversations.setWakes(schedules)
      return chat
    }

    it('keeps one over a restart of core, and starts the agent let go with it once it is time', async () => {
      const chat = await chatIn('ask')
      const { wake, waiting } = conversations.wakeMe(chat.id, { after_minutes: 20, note: '看 CI 过了没有' })
      expect(waiting).toEqual([{ id: wake.id, at: clock + 20 * 60_000, note: '看 CI 过了没有' }])
      expect(run(wake.id)).toMatchObject({ status: 'waiting', target: { kind: 'conversation', conversationId: chat.id, wake: true } })
      expect(await conversations.releaseIdle(Date.now() + 31 * 60_000)).toBe(1)

      await schedules.stop()
      serve()
      conversations.setWakes(schedules)
      await conversations.reconcile((await daemon.request('list', {})).sessions)
      schedules.start()
      await due()
      expect(userTexts(chat.id)).toEqual([])
      clock += 20 * 60_000
      await due()
      expect(userTexts(chat.id)).toEqual([wakeText('看 CI 过了没有')])
      expect(run(wake.id)).toMatchObject({ status: 'started', conversationId: chat.id })
      expect(schedules.wakes(chat.id)).toEqual([])
      await due()
      expect(userTexts(chat.id)).toHaveLength(1)
    })

    it.each([true, false])('stays in the mode the conversation is in and leaves what it asks to the user (agent running: %s)', async (running) => {
      mode = 'bypass'
      const chat = await chatIn('ask')
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '清理构建' })
      if (!running) await conversations.releaseIdle(Date.now() + 31 * 60_000)
      const before = conversations.get(chat.id)
      daemon.reply = asks
      clock += 60_000
      await due()
      expect(lastMode()).toBe('default')
      expect(modeSwitches(chat.id)).toEqual([])
      expect(conversations.get(chat.id).chatOptions?.permissionMode).toBe('ask')
      expect(conversations.chatPage(chat.id).items.find((item) => item.kind === 'approval')).toMatchObject({ resolution: null })
      expect(conversations.isUnattended(chat.id)).toBe(true)
      // Told of as any conversation that comes to wait on the user is.
      expect(conversationAlert(before, conversations.get(chat.id), () => false)).toBe('waiting')
    })

    it('tells nobody of a wake-up with nothing to say, and says how to say so', async () => {
      const chat = await chatIn('ask')
      const { wake } = conversations.wakeMe(chat.id, { after_minutes: 1, note: '看 CI' })
      const before = conversations.get(chat.id)
      daemon.reply = (id) => {
        daemon.emit(id, { type: 'assistant', uuid: 'u1', message: { id: 'm1', content: [{ type: 'text', text: 'NO_REPLY' }] }, parent_tool_use_id: null })
        daemon.emit(id, { type: 'result', subtype: 'success', is_error: false, result: 'NO_REPLY', terminal_reason: 'completed', duration_ms: 5 })
      }
      clock += 60_000
      await due()
      expect(run(wake.id)).toMatchObject({ status: 'started' })
      const after = conversations.get(chat.id)
      expect(after.lastTurn).toMatchObject({ state: 'completed', quiet: true })
      expect(conversationAlert(before, after, () => false)).toBeNull()
    })

    it('approves no plan waiting for the user, and goes after them', async () => {
      mode = 'bypass'
      const chat = await chatIn('plan')
      daemon.reply = (id) => daemon.emit(id, { type: 'control_request', request_id: 'plan-1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan' }, tool_use_id: 'toolu_plan' } })
      await conversations.send(chat.id, '先出计划')
      await settle()
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '开始实现' })
      clock += 60_000
      await due()
      expect(conversations.chatPage(chat.id).items.find((item) => item.kind === 'approval')).toMatchObject({ resolution: null })
      expect(modeSwitches(chat.id)).toEqual([])
      expect(userTexts(chat.id)).toEqual(['先出计划'])
    })

    it("goes by an automatic investigation's own rules while that has the conversation", async () => {
      const chat = await chatIn('ask')
      conversations.setAutomaticInvestigation({ owns: () => true, takeover: () => {}, unattended: () => ({ mode: 'acceptEdits', permission: 'ask', reads: 'only' }) })
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '看看回复' })
      daemon.reply = asks
      clock += 60_000
      await due()
      expect(conversations.chatPage(chat.id).items.find((item) => item.kind === 'approval')).toMatchObject({ resolution: 'denied' })
    })

    it('lets 24 follow one another with nothing done by the user, counting from the database, and then no more', async () => {
      const chat = await chatIn('ask')
      let refused: unknown = null
      let turns = 0
      const reply = daemon.reply
      daemon.reply = (sessionId, text) => {
        turns++
        try { conversations.wakeMe(chat.id, { after_minutes: 1, note: `第 ${turns} 次` }) } catch (error) { refused = error }
        reply(sessionId, text)
      }
      await conversations.send(chat.id, '盯着 CI')
      await settle()
      for (let index = 0; index < 25; index++) {
        if (index === 10) {
          // A turn a delegation's result began is no word of the user's either.
          expect(refused).toBeNull()
          conversations.cancelWake(chat.id, schedules.wakes(chat.id)[0]!.id)
          await conversations.send(chat.id, '委派结果', [], false, false, 'agent-result:1')
          await settle()
          await schedules.stop()
          serve()
          conversations.setWakes(schedules)
          await conversations.reconcile((await daemon.request('list', {})).sessions)
        }
        clock += 60_000
        await due()
      }
      expect(refused).toMatchObject({ reason: 'wake-relay', message: expect.stringContaining('ask_user') })
      expect(schedules.wakes(chat.id)).toEqual([])
      // The user back in it, the count begins again.
      refused = null
      schedules.userActed(chat.id, clock)
      await conversations.send(chat.id, '接着盯')
      await settle()
      expect(refused).toBeNull()
      expect(schedules.wakes(chat.id)).toHaveLength(1)
    })

    it('counts from nothing for a wake-up already booked when the user does something, and in the turn of their schedule', async () => {
      const chat = await chatIn('ask')
      const nth = () => { const target = schedules.openFor(chat.id).at(-1)?.target; return target?.kind === 'conversation' ? target.nth : null }
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '一' })
      expect(nth()).toBe(1)
      const reply = daemon.reply
      daemon.reply = (sessionId, text) => { conversations.wakeMe(chat.id, { after_minutes: 1, note: '再' }); reply(sessionId, text) }
      clock += 60_000
      await due()
      expect(nth()).toBe(2)
      schedules.userSeen(chat.id)
      clock += 60_000
      await due()
      expect(nth()).toBe(1)
      conversations.cancelWake(chat.id, schedules.wakes(chat.id)[0]!.id)
      schedules.create({ kind: 'conversation', conversationId: chat.id, text: '用户约的' }, clock)
      await due()
      expect(nth()).toBe(1)
    })

    it("keeps no computer awake, unlike the user's own, and goes late once it wakes", async () => {
      const chat = await chatIn('ask')
      conversations.wakeMe(chat.id, { after_minutes: 5, note: '看 CI' })
      expect(schedules.openCount()).toBe(0)
      schedules.create({ kind: 'conversation', conversationId: chat.id, text: '用户约的' }, clock + 48 * HOUR)
      expect(schedules.openCount()).toBe(1)
      clock += 10 * HOUR
      await due()
      expect(userTexts(chat.id)).toEqual([wakeText('看 CI')])
    })

    it('leaves the conversation not done until it comes, and tells one called off with its agent let go', async () => {
      const chat = await chatIn('ask')
      expect(conversations.leftOpen(chat.id)).toBeNull()
      const { wake } = conversations.wakeMe(chat.id, { after_minutes: 5, note: '看 CI' })
      expect(conversations.leftOpen(chat.id)).toBe('wake')
      await conversations.releaseIdle(Date.now() + 31 * 60_000)
      expect(conversations.wakeCalledOff(chat.id)).toBe(false)
      clock = Date.now() + 60_000
      conversations.cancelWake(chat.id, wake.id)
      expect(conversations.leftOpen(chat.id)).toBeNull()
      expect(conversations.wakeCalledOff(chat.id)).toBe(true)
    })

    it('leaves one that allows everything so', async () => {
      const chat = await chatIn('bypass')
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '继续' })
      await conversations.releaseIdle(Date.now() + 31 * 60_000)
      clock += 60_000
      await due()
      expect(lastMode()).toBe('bypassPermissions')
      expect(userTexts(chat.id)).toEqual([wakeText('继续')])
    })

    it('holds five to a conversation, and takes another once one is cancelled', async () => {
      const chat = await chatIn('ask')
      const other = await conversations.create('claude', [])
      const booked = [5, 4, 3, 2, 1].map((after_minutes) => conversations.wakeMe(chat.id, { after_minutes, note: String(after_minutes) }))
      expect(booked.at(-1)!.waiting.map((each) => each.note)).toEqual(['1', '2', '3', '4', '5'])
      expect(() => conversations.wakeMe(chat.id, { after_minutes: 6, note: '6' })).toThrow(expect.objectContaining({ reason: 'wake-limit', message: expect.stringContaining('先取消一个') }))
      expect(() => conversations.cancelWake(other.id, booked[0]!.wake.id)).toThrow(expect.objectContaining({ reason: 'wake-not-found' }))
      expect(conversations.cancelWake(chat.id, booked[0]!.wake.id).waiting).toHaveLength(4)
      expect(run(booked[0]!.wake.id)).toMatchObject({ status: 'cancelled' })
      expect(conversations.wakeMe(chat.id, { after_minutes: 6, note: '6' }).waiting).toHaveLength(5)
      expect(() => conversations.wakeMe(other.id, { note: '没给时间' })).toThrow(expect.objectContaining({ reason: 'wake-time' }))
    })

    it('cancels them, and not what the user scheduled, once the conversation is put away or its task is over', async () => {
      const chat = await chatIn('ask')
      const own = schedules.create({ kind: 'conversation', conversationId: chat.id, text: '用户约的', wake: true }, clock + HOUR)
      expect(own.target).not.toHaveProperty('wake')
      const first = conversations.wakeMe(chat.id, { after_minutes: 20, note: '一' }).wake
      schedules.conversationChanged(await conversations.setArchived(chat.id, true))
      expect(run(first.id)).toMatchObject({ status: 'cancelled', error: 'wake-archived' })
      expect(() => conversations.wakeMe(chat.id, { after_minutes: 20, note: '二' })).toThrow(expect.objectContaining({ reason: 'conversation-archived' }))
      await conversations.setArchived(chat.id, false)
      const second = conversations.wakeMe(chat.id, { after_minutes: 20, note: '二' }).wake
      for (const status of ['running', 'review'] as const) {
        schedules.taskChanged({ id: 'task-9', status, conversationId: chat.id })
        expect(run(second.id)).toMatchObject({ status: 'waiting' })
      }
      schedules.taskChanged({ id: 'task-9', status: 'abandoned', conversationId: chat.id })
      expect(run(second.id)).toMatchObject({ status: 'cancelled', error: 'task-finished' })
      expect(run(own.id)).toMatchObject({ status: 'waiting' })
      const third = conversations.wakeMe(chat.id, { after_minutes: 20, note: '三' }).wake
      schedules.conversationDeleted(chat.id)
      expect(run(third.id)).toMatchObject({ status: 'cancelled', error: 'conversation-not-found' })
    })

    it("leaves a question left for the user open, being no message of theirs", async () => {
      const chat = await chatIn('ask')
      const questions = new UserQuestions(database, { chats: conversations, ready: async () => {} })
      conversations.setUserQuestions(questions)
      conversations.askUser(chat.id, { questions: [{ question: '发到哪个分支？' }] })
      conversations.wakeMe(chat.id, { after_minutes: 1, note: '看 CI' })
      clock += 60_000
      await due()
      expect(userTexts(chat.id)).toEqual([wakeText('看 CI')])
      expect(conversations.get(chat.id).userQuestion).toMatchObject({ title: '发到哪个分支？' })
      await questions.stop()
    })

    it('takes no usage limit over: the stopped turn goes on once the quota is back', async () => {
      const chat = await chatIn('ask')
      const { wake } = conversations.wakeMe(chat.id, { after_minutes: 600, note: '晚点再看' })
      limitTurns(1, clock + HOUR)
      await conversations.send(chat.id, 'refactor the payments module')
      await settle()
      expect(run(wake.id)?.target).not.toHaveProperty('resumes')
      expect(schedules.openFor(chat.id).map((each) => each.target.kind)).toEqual(['resume', 'conversation'])
    })

    it('tells its agent of the tool as it starts, only where it may', async () => {
      await chatIn('ask')
      const chat = await conversations.create('claude', [])
      expect(JSON.stringify(daemon.spawns.at(-1))).toContain('wake_me 约一次叫醒')
      expect(conversations.mayWake(chat.id)).toBe(true)
      conversations.setHandedOutTask(() => true)
      const handed = store.create('claude', root, [root], undefined, {}, tasks.create('T'))
      expect(conversations.mayWake(handed.id)).toBe(false)
      expect(() => conversations.wakeMe(handed.id, { after_minutes: 5, note: '看看' })).toThrow(expect.objectContaining({ reason: 'wake-unavailable' }))
    })

    it('says nothing of the tool where the user turned it off, and still wakes the chat for a pull request', async () => {
      await chatIn('ask')
      conversations.setToolsOff(['wakes'])
      const chat = await conversations.create('claude', [])
      expect(JSON.stringify(daemon.spawns.at(-1))).not.toContain('wake_me')
      expect(conversations.mayWake(chat.id)).toBe(true)
    })
  })
})
