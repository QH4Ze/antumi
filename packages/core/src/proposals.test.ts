import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_OPEN_PROPOSALS, Proposal, proposalOf, type AgentProfile, type AntumiToolGroup, type ChatItem, type Conversation, type Routine, type UnattendedMode } from '@antumi/protocol'
import { AgentProfileService } from './agent-profile-service'
import { AgentProfileStore } from './agent-profile-store'
import { AttachmentStore } from './attachment-store'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { fakeChatDaemon, forgetTestChats } from './fake-chat-agent'
import { withTestDatabase } from './test-database'
import { ProjectRegistry } from './project-registry'
import { Proposals } from './proposals'
import { RoutineService } from './routine-service'
import { ScheduleService } from './schedule-service'
import { TaskStore } from './task-store'
import { UserQuestions } from './user-questions'

const PICTURE = `${'a'.repeat(64)}.png`
const PROMPT = `看一遍失败的检查。\n${'很长的说明。'.repeat(200)}\n最后一行`
const daily = (title = '看检查', target: object = { kind: 'new', agent: 'claude', projectPaths: ['/repo'], text: PROMPT }): Proposal =>
  Proposal.parse({ kind: 'routine', reason: '你说以后每天早上看', fields: { title, schedule: { kind: 'daily', time: '09:00' }, target } })
const weekly = (name = '周报'): Proposal => Proposal.parse({ kind: 'agent', reason: '每周都要写', fields: { name, agent: 'claude', instructions: '写周报', description: '写周报用' } })
const create = { decision: 'allow' as const, answers: { q1: ['创建'] }, shownInFull: true }

describe('what an agent proposes the user make', () => {
  let root: string
  let tasks: TaskStore
  let store: ConversationStore
  let projects: ProjectRegistry
  let daemon: ReturnType<typeof fakeChatDaemon>
  let service: ConversationService
  let profileStore: AgentProfileStore
  let profiles: AgentProfileService
  let schedules: ScheduleService
  let routines: RoutineService
  let questions: UserQuestions
  let off: AntumiToolGroup[]
  let mode: UnattendedMode
  let announced: Routine[][]
  let saved: AgentProfile[]
  const services: ConversationService[] = []
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

  function serve(): void {
    const database = path.join(root, 'antumi.db')
    const attachments = path.join(root, 'attachments')
    mkdirSync(attachments, { recursive: true })
    const next = new ConversationService(store, daemon, path.join(root, 'sessions'), (event) => {
      if (event.type === 'changed') questions?.tick()
      else if (event.type === 'deleted') questions.forget(event.id)
    }, projects, new AttachmentStore(attachments))
    services.push(next)
    service = next
    daemon.deliver = (event) => {
      if (event.event === 'data') next.handleData(event)
      else if (event.event === 'exit') next.handleExit(event.sessionId, event.exitCode)
      else next.handleStderr(event.sessionId, event.data)
    }
    profileStore = new AgentProfileStore(database)
    profiles = new AgentProfileService(profileStore, next, { profile: (profile) => saved.push(profile), call: () => {} })
    schedules = new ScheduleService(database, {
      tasks: { get: () => null, scheduleBlocker: () => null, start: async () => { throw new Error('no tasks here') }, resumeChat: async () => { throw new Error('no tasks here') } },
      conversations: next, usage: { list: () => [], refresh: async () => [] }, mode: () => mode, emit: () => {}, limitChanged: () => {},
      routines: { pass: async () => {}, get: (id) => routines.get(id), pickAgent: (routine) => routines.pickAgent(routine), runChanged: () => {} }
    })
    routines = new RoutineService(database, {
      schedules, conversations: next, usage: { list: () => [] }, profiles: { saved: (id) => profiles.saved(id), home: true },
      precheck: async () => ({ kind: 'passed' }), emit: (list) => announced.push(list)
    })
    questions = new UserQuestions(database, {
      chats: next, ready: async ({ id }) => { if (!next.get(id).sessionId) await next.continue(id, undefined, undefined, false, true) },
      proposals: new Proposals({ profiles, routines, squad: () => null, providerName: () => null, toolsOff: () => off, unattendedMode: () => mode })
    })
    next.setUserQuestions(questions)
  }
  async function close(): Promise<void> {
    await questions.stop()
    await schedules.stop()
    routines.stop()
    await profiles.close()
  }
  async function restart(): Promise<void> {
    await close()
    serve()
    await service.reconcile((await daemon.request('list', {})).sessions)
    questions.tick()
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-proposals-'))
    const database = path.join(root, 'antumi.db')
    tasks = new TaskStore(database)
    store = new ConversationStore(database)
    projects = new ProjectRegistry(database)
    daemon = fakeChatDaemon()
    off = ['profiles', 'routines']
    mode = 'bypass'
    announced = []
    saved = []
    serve()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await close()
    services.splice(0).forEach(forgetTestChats)
    projects.close()
    store.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  type Question = Extract<ChatItem, { kind: 'question' }>
  const cards = (chat: Conversation) => service.chatPage(chat.id).items.filter((item): item is Question => item.kind === 'question')
  const openCards = (chat: Conversation) => cards(chat).filter((item) => item.resolution === null)
  const sent = () => daemon.writes.map((write) => JSON.stringify(write.frame)).filter((text) => text.includes('"type":"user"'))
  const told = () => sent().filter((text) => text.includes('用 antumi_propose 提的提议'))
  async function chatting(): Promise<Conversation> {
    const chat = await service.create('claude', [])
    await service.send(chat.id, '以后每天早上看一遍检查')
    await settle()
    return chat
  }

  it('makes nothing until the user agrees, then exactly what the card showed, by the way their own saves go, once', async () => {
    const chat = await chatting()
    expect(service.propose(chat.id, daily())).toEqual({ replaced: false })
    await service.releaseIdle(Date.now() + 31 * 60_000)
    await restart()
    expect(routines.list()).toEqual([])
    expect(service.get(chat.id)).toMatchObject({ sessionId: null, userQuestion: { title: '要创建定时任务「看检查」吗？', open: 1, async: true } })
    const [card] = openCards(chat)
    expect(proposalOf(card!)).toEqual(daily())
    // A client that knows only questions shows the instruction to its last line too.
    expect(card!.context).toContain(PROMPT)
    expect(card!.context).toMatch(/每天 09:00[\s\S]*Claude Code[\s\S]*全部放行[\s\S]*\/repo/)
    expect(card!.questions[0]!.options.map((option) => option.label)).toEqual(['创建', '不用'])

    announced = []
    await service.respond(chat.id, card!.requestId, create)
    await service.respond(chat.id, card!.requestId, create)
    const [made, ...more] = routines.list()
    expect(more).toEqual([])
    const proposed = daily()
    expect(made).toMatchObject({ ...proposed.fields, enabled: true, conversationMode: 'new' })
    expect([made!.patrol ?? false, made!.precheck ?? null]).toEqual([false, null])
    await expect.poll(() => announced.at(-1)?.map((each) => each.id)).toEqual([made!.id])
    await expect.poll(() => told().length).toBe(1)
    expect(told()[0]).toContain(made!.id)
    expect(service.get(chat.id).userQuestion).toBeUndefined()
    expect(proposalOf(cards(chat)[0]!)).toMatchObject({ outcome: { kind: 'created', id: made!.id, name: '看检查' } })
    await expect.poll(() => questions.delivering(chat.id)).toBe(false)
    await restart()
    await settle()
    expect(told()).toHaveLength(1)
  })

  it('makes an agent holding nothing only the user sets', async () => {
    const chat = await chatting()
    service.propose(chat.id, weekly())
    expect(profiles.list()).toEqual([])
    await service.respond(chat.id, openCards(chat)[0]!.requestId, create)
    expect(profiles.list()).toEqual([expect.objectContaining({ name: '周报', instructions: '写周报', capability: 'readOnly', delegationMode: null, audience: 'user' })])
    expect(profiles.list()[0]).toMatchObject({ permissions: null })
    expect(profiles.list()[0]).not.toHaveProperty('homeConversationId')
    expect(saved).toHaveLength(1)
  })

  it('turned down, makes and wakes nothing, and is told of with the next message', async () => {
    const chat = await chatting()
    service.propose(chat.id, daily())
    service.propose(chat.id, weekly())
    const [first, second] = openCards(chat)
    await service.releaseIdle(Date.now() + 31 * 60_000)
    await service.respond(chat.id, first!.requestId, { decision: 'deny' })
    await service.respond(chat.id, second!.requestId, { decision: 'allow', answers: { q1: ['不用'] } })
    await settle()
    expect([routines.list(), profiles.list()]).toEqual([[], []])
    expect(service.get(chat.id).sessionId).toBeNull()
    await service.continue(chat.id)
    await service.send(chat.id, '先做别的', [], false, false, undefined, undefined, true)
    expect(told()).toHaveLength(1)
    expect(told()[0]).toMatch(/没有采纳定时任务「看检查」.*没有采纳智能体「周报」.*先做别的/)
  })

  it('takes no yes from a client that did not show all of it, and a no from any', async () => {
    const chat = await chatting()
    service.propose(chat.id, daily())
    const { requestId } = openCards(chat)[0]!
    await expect(service.respond(chat.id, requestId, { decision: 'allow', answers: { q1: ['创建'] } })).rejects.toMatchObject({ reason: 'proposal-not-shown', message: expect.stringContaining('看过全部内容') })
    expect(routines.list()).toEqual([])
    expect(openCards(chat).map((item) => item.requestId)).toEqual([requestId])
    await service.respond(chat.id, requestId, { decision: 'allow', answers: { q1: ['不用'] } })
    expect(openCards(chat)).toEqual([])
    expect(told()).toEqual([])
  })

  it.each([['agent', weekly], ['routine', daily]] as const)('never makes a second %s where core stopped right after making the first', async (_kind, proposal) => {
    const chat = await chatting()
    service.propose(chat.id, proposal())
    const { requestId } = openCards(chat)[0]!
    const { make } = Proposals.prototype
    vi.spyOn(Proposals.prototype, 'make').mockImplementationOnce(function (this: Proposals, ...given) { make.apply(this, given); throw new Error('core stopped') })
    await expect(service.respond(chat.id, requestId, create)).rejects.toThrow('core stopped')
    await restart()
    const made = () => [...routines.list(), ...profiles.list()]
    expect(made()).toHaveLength(1)
    await service.respond(chat.id, requestId, create)
    await expect.poll(() => told().length).toBe(1)
    expect(made()).toHaveLength(1)
    expect(told()[0]).toContain(made()[0]!.id)
    expect(proposalOf(cards(chat)[0]!)).toMatchObject({ outcome: { kind: 'created', id: made()[0]!.id } })
  })

  it.each([['agent', weekly], ['routine', daily]] as const)('makes no %s where settling the proposal with it fails', async (_kind, proposal) => {
    const chat = await chatting()
    service.propose(chat.id, proposal())
    const { make } = Proposals.prototype
    vi.spyOn(Proposals.prototype, 'make').mockImplementationOnce(function (this: Proposals, ...given) {
      withTestDatabase(path.join(root, 'antumi.db'), (raw) => raw.exec("UPDATE user_questions SET state = 'dismissed'"))
      return make.apply(this, given)
    })
    await service.respond(chat.id, openCards(chat)[0]!.requestId, create)
    expect([routines.list(), profiles.list()]).toEqual([[], []])
  })

  it('makes nothing for words in place of the choice, which go to the agent', async () => {
    const chat = await chatting()
    service.propose(chat.id, daily())
    await service.respond(chat.id, openCards(chat)[0]!.requestId, { decision: 'allow', answers: { q1: ['创建', '改成十点'] } })
    expect(routines.list()).toEqual([])
    await expect.poll(() => told().length).toBe(1)
    expect(told()[0]).toContain('改成十点')
  })

  it('is refused where it could not be made now, saying why', async () => {
    const chat = await chatting()
    const runner = profiles.save({ name: 'Runner', agent: 'claude' })
    expect(() => service.propose(chat.id, weekly('runner'))).toThrow('已有同名智能体')
    const gone = { kind: 'profile', profileId: '00000000-0000-4000-8000-000000000009', into: 'new', projectPaths: [], text: '看' }
    expect(() => service.propose(chat.id, daily('看', gone))).toThrow(`Runner（${runner.id}）`)
    expect(() => service.propose(chat.id, daily('看', { kind: 'new', agent: 'claude', projectPaths: [], text: '' }))).toThrow()
    expect(() => service.propose(chat.id, daily('看', { kind: 'new', agent: 'claude', projectPaths: [], text: '看', images: [PICTURE] }))).toThrow(expect.objectContaining({ reason: 'proposal-images' }))
    const wrong = daily()
    if (wrong.kind === 'routine') wrong.fields.schedule = { kind: 'cron', expression: '99 99 * * *' }
    expect(() => service.propose(chat.id, wrong)).toThrow(expect.objectContaining({ reason: 'routine-invalid-schedule' }))
    expect(cards(chat)).toEqual([])
  })

  it('looked over again as the user agrees, says why it was not made and makes nothing', async () => {
    const chat = await chatting()
    service.propose(chat.id, weekly())
    const taken = profiles.save({ name: '周报', agent: 'codex' })
    const [card] = openCards(chat)
    await service.respond(chat.id, card!.requestId, create)
    expect(profiles.list()).toEqual([taken])
    expect(proposalOf(cards(chat)[0]!)).toMatchObject({ outcome: { kind: 'failed', code: 'profile-name-taken', reason: '已有同名智能体' } })
    await expect.poll(() => told().length).toBe(1)
    expect(told()[0]).toMatch(/没有建成.*已有同名智能体/)
  })

  it('made as the user edited it, tells the agent so; refused, stays open as it was', async () => {
    const chat = await chatting()
    profiles.save({ name: '占用', agent: 'codex' })
    service.propose(chat.id, weekly())
    const { requestId } = openCards(chat)[0]!
    expect(() => service.acceptProposal(chat.id, requestId, { kind: 'agent', fields: { name: '占用', agent: 'claude' } })).toThrow('已有同名智能体')
    expect(() => service.acceptProposal(chat.id, requestId, { kind: 'routine', fields: { title: 'x', schedule: { kind: 'manual' }, target: { kind: 'new', agent: 'claude', projectPaths: [], text: 'x' } } })).toThrow()
    expect(proposalOf(openCards(chat)[0]!)).toEqual(weekly())
    const made = service.acceptProposal(chat.id, requestId, { kind: 'agent', fields: { name: '月报', agent: 'claude', capability: 'develop', permissions: { mode: 'ask' } } })
    expect(made).toMatchObject({ kind: 'agent', profile: { name: '月报', permissions: { mode: 'ask' } } })
    expect(profiles.list().map((each) => each.name).sort()).toEqual(['占用', '月报'].sort())
    expect(() => service.acceptProposal(chat.id, requestId, { kind: 'agent', fields: { name: '又一个', agent: 'claude' } })).toThrow(expect.objectContaining({ reason: 'chat-request-gone' }))
    await expect.poll(() => told().length).toBe(1)
    expect(told()[0]).toMatch(/智能体「月报」已经建好.*以他保存的为准/)
  })

  it('stands beside a question and other proposals, up to a few, none taking the place of another', async () => {
    const chat = await chatting()
    service.propose(chat.id, daily('一'))
    service.askUser(chat.id, { questions: [{ question: '发到哪个分支？' }] })
    service.propose(chat.id, daily('二'))
    expect(service.propose(chat.id, daily('一'))).toEqual({ replaced: true })
    service.propose(chat.id, weekly())
    expect(() => service.propose(chat.id, daily('四'))).toThrow(expect.objectContaining({ reason: 'too-many-proposals' }))
    expect(service.get(chat.id).userQuestion).toMatchObject({ title: '发到哪个分支？', open: MAX_OPEN_PROPOSALS + 1 })
    expect(openCards(chat).map((item) => item.questions[0]!.question).sort()).toEqual(['发到哪个分支？', '要创建定时任务「一」吗？', '要创建定时任务「二」吗？', '要创建智能体「周报」吗？'].sort())
    await restart()
    expect(openCards(chat)).toHaveLength(4)
    // The user's own message is an answer to the question alone.
    await service.send(chat.id, '发到 beta', [], false, false, undefined, undefined, true)
    expect(openCards(chat)).toHaveLength(3)
    expect(service.get(chat.id).userQuestion).toMatchObject({ title: '要创建定时任务「二」吗？', open: 3 })
    expect(service.leftOpen(chat.id)).toBeNull()
    questions.close(chat.id)
    expect(openCards(chat)).toEqual([])
    expect([routines.list(), profiles.list()]).toEqual([[], []])
  })

  it('is never agreed to for the user in a run nobody watches', async () => {
    const chat = await service.create('claude', [])
    service.questionWaitMs = 5
    service.markUnattended(chat.id, 'bypass', 'bypass')
    await service.send(chat.id, '看一圈')
    await settle()
    service.propose(chat.id, daily())
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(openCards(chat)).toHaveLength(1)
    expect(routines.list()).toEqual([])
  })

  it('goes with the message the user took back', async () => {
    const chat = await chatting()
    await service.send(chat.id, '再说一遍')
    await settle()
    service.propose(chat.id, daily())
    const asked = service.chatPage(chat.id).items.filter((item) => item.kind === 'user').at(-1)!
    questions.takenBack(chat.id, asked.stageId, asked.at)
    expect(service.get(chat.id).userQuestion).toBeUndefined()
  })

  it('says how a routine of a saved agent runs with nobody there, as the agent is held now', () => {
    const line = (permission: 'ask' | 'bypass' | null, capability: 'develop' | 'readOnly' = 'develop') => {
      const runner = profiles.save({ name: `r${Math.random()}`, agent: 'claude', capability, permissions: permission && { mode: permission } })
      const proposals = new Proposals({ profiles, routines, squad: () => null, providerName: () => null, toolsOff: () => off, unattendedMode: () => mode })
      return proposals.card(daily('看', { kind: 'profile', profileId: runner.id, into: 'new', projectPaths: [], text: '看' })).context.split('\n').find((each) => each.startsWith('没人看着时'))
    }
    expect(line('ask')).toContain('停下等你')
    expect(line('bypass')).toContain('全部放行')
    expect(line(null, 'readOnly')).toMatch(/全部放行.*只看不改/)
  })

  it('tells an agent starting of the tool, for the kinds its own tools are off for', async () => {
    const prompt = async () => { await service.create('claude', []); return JSON.stringify(daemon.spawns.at(-1)) }
    expect(await prompt()).toContain('用户想要新的智能体或定时任务、而你没有直接创建它的工具时，用 antumi_propose')
    off = ['routines']
    expect(await prompt()).toContain('用户想要定时任务、而你')
    off = []
    expect(await prompt()).not.toContain('antumi_propose')
  })
})
