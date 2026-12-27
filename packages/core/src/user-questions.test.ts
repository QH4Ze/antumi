import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userQuestionRequestId, type ChatItem, type Conversation, type UserQuestionsInput } from '@antumi/protocol'
import { AttachmentStore } from './attachment-store'
import { ConversationService } from './conversation-service'
import { ConversationStore } from './conversation-store'
import { fakeChatDaemon, forgetTestChats } from './fake-chat-agent'
import { ProjectRegistry } from './project-registry'
import { TaskStore } from './task-store'
import { UserQuestions } from './user-questions'

const ASKED: UserQuestionsInput = { questions: [{ question: '发到哪个分支？', options: [{ label: 'main' }, { label: 'beta' }], recommended: 'beta' }] }

describe('questions left for the user', () => {
  let root: string
  let tasks: TaskStore
  let store: ConversationStore
  let projects: ProjectRegistry
  let daemon: ReturnType<typeof fakeChatDaemon>
  let service: ConversationService
  let questions: UserQuestions
  let items: ChatItem[]
  let resumed: number
  const services: ConversationService[] = []
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

  // Core as it starts: over the same database, with the daemon's sessions as they are.
  function serve(): void {
    const attachments = path.join(root, 'attachments')
    mkdirSync(attachments, { recursive: true })
    const next = new ConversationService(store, daemon, path.join(root, 'sessions'), (event) => {
      if (event.type === 'chatItems') items.push(...event.items)
      else if (event.type === 'changed') questions?.tick()
      else if (event.type === 'deleted') questions.forget(event.id)
    }, projects, new AttachmentStore(attachments))
    services.push(next)
    service = next
    daemon.deliver = (event) => {
      if (event.event === 'data') next.handleData(event)
      else if (event.event === 'exit') next.handleExit(event.sessionId, event.exitCode)
      else next.handleStderr(event.sessionId, event.data)
    }
    questions = new UserQuestions(path.join(root, 'antumi.db'), {
      chats: next,
      ready: async ({ id }) => {
        if (next.get(id).sessionId) return
        resumed++
        await next.continue(id, undefined, undefined, false, true)
      }
    })
    next.setUserQuestions(questions)
  }
  async function restart(): Promise<void> {
    await questions.stop()
    serve()
    await service.reconcile((await daemon.request('list', {})).sessions)
    questions.tick()
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-user-questions-'))
    const database = path.join(root, 'antumi.db')
    tasks = new TaskStore(database)
    store = new ConversationStore(database)
    projects = new ProjectRegistry(database)
    daemon = fakeChatDaemon()
    items = []
    resumed = 0
    serve()
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    await questions.stop()
    services.splice(0).forEach(forgetTestChats)
    projects.close()
    store.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  const card = (chat: Conversation, requestId: string) => service.chatPage(chat.id).items.find((item) => item.kind === 'question' && item.requestId === requestId)
  const open = (chat: Conversation) => service.get(chat.id).userQuestion?.requestId ?? ''
  const sent = () => daemon.writes.map((write) => JSON.stringify(write.frame)).filter((text) => text.includes('"type":"user"'))
  const answers = () => sent().filter((text) => text.includes('用户回答了你用 ask_user'))
  async function asking(): Promise<Conversation> {
    const chat = await service.create('claude', [])
    await service.send(chat.id, '准备发布')
    await settle()
    expect(service.askUser(chat.id, ASKED)).toEqual({ replaced: false })
    return chat
  }
  const main = { decision: 'allow' as const, answers: { q1: ['main'] } }

  it('shows an ordinary question in passing that does not hold the turn, to a client of any version', async () => {
    const chat = await asking()
    const requestId = open(chat)
    expect(service.get(chat.id).chat).toMatchObject({ turn: 'idle', request: { requestId, kind: 'question', async: true, title: '发到哪个分支？', open: 1 } })
    expect(items.at(-1)).toMatchObject({ kind: 'question', requestId, async: true, resolution: null })
    expect(service.agentIdle(chat.id)).toBe(true)
  })

  it('stays open and answerable with its agent let go and core restarted, and starts it with the answer, once', async () => {
    const chat = await asking()
    const requestId = open(chat)
    expect(await service.releaseIdle(Date.now() + 31 * 60_000)).toBe(1)
    expect(service.get(chat.id)).toMatchObject({ sessionId: null, chat: null, userQuestion: { requestId } })
    expect(card(chat, requestId)).toMatchObject({ resolution: null })

    await restart()
    expect(service.get(chat.id).userQuestion).toMatchObject({ requestId })
    expect(card(chat, requestId)).toMatchObject({ resolution: null })

    await service.respond(chat.id, requestId, main)
    await service.respond(chat.id, requestId, { decision: 'allow', answers: { q1: ['beta (Recommended)'] } })
    await expect.poll(() => answers().length).toBe(1)
    expect(answers()[0]).toContain('发到哪个分支？\\n→ main')
    expect(service.get(chat.id).userQuestion).toBeUndefined()
    expect(card(chat, requestId)).toMatchObject({ resolution: 'answered', answers: { q1: ['main'] } })
    await expect.poll(() => questions.delivering(chat.id)).toBe(false)
    expect(resumed).toBe(1)

    await restart()
    await settle()
    expect(answers()).toHaveLength(1)
  })

  it('sends an answer core stopped before sending, and none twice that core stopped before noting', async () => {
    const chat = await asking()
    const requestId = open(chat)
    await service.releaseIdle(Date.now() + 31 * 60_000)
    await questions.stop()
    // Settled in the database alone, as a core that stopped right then leaves it.
    questions = new UserQuestions(path.join(root, 'antumi.db'), { chats: service, ready: async () => { throw new Error('stopping') } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    questions.respond(chat.id, requestId, main)
    await restart()
    await expect.poll(() => answers().length).toBe(1)
    await settle()
    // As if core had stopped between the message going and its being noted.
    const { DatabaseSync } = await import('node:sqlite')
    const raw = new DatabaseSync(path.join(root, 'antumi.db'))
    raw.prepare('UPDATE user_questions SET told = 0').run()
    raw.close()
    await restart()
    await expect.poll(() => questions.delivering(chat.id)).toBe(false)
    expect(answers()).toHaveLength(1)
  })

  it('answers after the turn under way rather than into it', async () => {
    const chat = await service.create('claude', [])
    const reply = daemon.reply
    daemon.reply = () => {}
    await service.send(chat.id, '准备发布')
    await settle()
    service.askUser(chat.id, ASKED)
    expect(service.get(chat.id).chat).toMatchObject({ turn: 'running' })
    await service.respond(chat.id, open(chat), main)
    await settle()
    expect(answers()).toHaveLength(0)
    daemon.reply = reply
    reply(service.get(chat.id).sessionId!, '准备发布')
    await expect.poll(() => answers().length).toBe(1)
  })

  it('withdraws the one before when the agent asks again', async () => {
    const chat = await asking()
    const first = open(chat)
    expect(service.askUser(chat.id, { questions: [{ question: '叫什么版本？' }] })).toEqual({ replaced: true })
    expect(card(chat, first)).toMatchObject({ resolution: 'cancelled', closed: 'superseded' })
    expect(service.get(chat.id).userQuestion).toMatchObject({ title: '叫什么版本？' })
    await service.respond(chat.id, first, main)
    await settle()
    expect(answers()).toHaveLength(0)
  })

  it('put aside, wakes nothing and is told of once with the next message', async () => {
    const chat = await asking()
    const requestId = open(chat)
    await service.releaseIdle(Date.now() + 31 * 60_000)
    await service.respond(chat.id, requestId, { decision: 'deny' })
    await settle()
    expect(card(chat, requestId)).toMatchObject({ resolution: 'cancelled', closed: 'dismissed' })
    expect(service.get(chat.id).sessionId).toBeNull()
    await service.continue(chat.id)
    await service.send(chat.id, '先做别的', [], false, false, undefined, undefined, true)
    await settle()
    await service.send(chat.id, '再做别的', [], false, false, undefined, undefined, true)
    const [told, next] = sent().slice(-2)
    expect(told).toContain('用户关掉了你用 ask_user 留下的问题')
    expect(told).toContain('先做别的')
    expect(next).not.toContain('ask_user')
  })

  it("is passed over by the user's own message and by no other", async () => {
    const chat = await asking()
    const requestId = open(chat)
    // A delegation's result, a routine's or a scheduled message: not the user.
    await service.send(chat.id, '委派结果', [], false, false, 'agent-result:1')
    await settle()
    await service.runScheduled(chat.id, '看一圈', [], 'acceptEdits', async () => {}, 'schedule:1')
    await settle()
    expect(open(chat)).toBe(requestId)
    await service.send(chat.id, '发到 beta 吧', [], true, false, undefined, undefined, true)
    expect(service.get(chat.id).userQuestion).toBeUndefined()
    expect(card(chat, requestId)).toMatchObject({ resolution: 'cancelled', answers: null })
    expect(card(chat, requestId)).not.toHaveProperty('closed')
    expect(answers()).toHaveLength(0)
  })

  it('is never answered for the user in a run nobody watches', async () => {
    const chat = await service.create('claude', [])
    service.questionWaitMs = 5
    service.markUnattended(chat.id, 'bypass', 'bypass')
    await service.send(chat.id, '看一圈')
    await settle()
    service.askUser(chat.id, ASKED)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(service.get(chat.id).userQuestion).not.toBeUndefined()
    expect(card(chat, open(chat))).toMatchObject({ resolution: null })
  })

  it("points an unattended agent's own question, once nobody answered it, to ask_user", async () => {
    const chat = await service.create('claude', [])
    service.questionWaitMs = 5
    service.markUnattended(chat.id, 'bypass', 'bypass')
    daemon.reply = (sessionId) => daemon.emit(sessionId, { type: 'control_request', request_id: 'ask-1', request: {
      subtype: 'can_use_tool', tool_name: 'AskUserQuestion', tool_use_id: 'toolu_1',
      input: { questions: [{ question: 'Which?', header: 'W', multiSelect: false, options: [{ label: 'a', description: '' }, { label: 'b', description: '' }] }] }
    } })
    await service.send(chat.id, '看一圈')
    await expect.poll(() => daemon.writes.some((write) => /真要用户决定的事，用 \S*ask_user 留给他/.test(JSON.stringify(write.frame)))).toBe(true)
  })

  it('tells its agent of the tool as it starts', async () => {
    await service.create('claude', [])
    expect(JSON.stringify(daemon.spawns.at(-1))).toContain('用 ask_user 把问题留给他')
  })

  it('refuses a conversation that may not ask, and an answer with nothing in it', async () => {
    const chat = await asking()
    await expect(service.respond(chat.id, open(chat), { decision: 'allow', answers: { q1: [' '] } })).rejects.toMatchObject({ reason: 'invalid-params' })
    await expect(service.respond(chat.id, userQuestionRequestId('gone'), main)).rejects.toMatchObject({ reason: 'chat-request-gone' })
    service.setHandedOutTask(() => true)
    const task = tasks.create('T')
    const handed = store.create('claude', root, [root], undefined, {}, task)
    expect(() => service.askUser(handed.id, ASKED)).toThrow(expect.objectContaining({ reason: 'ask-user-unavailable' }))
  })

  it('keeps the card on the newest page however much came after it', async () => {
    const chat = await asking()
    const requestId = open(chat)
    for (const text of ['一', '二', '三']) {
      await service.send(chat.id, text)
      await settle()
    }
    const page = service.chatPage(chat.id, undefined, 2)
    expect(page.items.filter((item) => item.kind === 'question' && item.requestId === requestId)).toHaveLength(1)
  })
})
