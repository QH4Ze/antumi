import { Task, type Conversation } from '@antumi/protocol'
import { describe, expect, it, vi } from 'vitest'
import { readyTaskChat } from './plugin-task-chat'
import { Rejection } from './rejection'

function setup(patch: object = {}) {
  const chat: Conversation = { id: 'c1', title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/code/app', projectPaths: ['/code/app'], managedWorkspace: false, sessionId: 's1', taskId: 't1', createdAt: 1, updatedAt: 1 }
  const task = Task.parse({ id: 't1', title: 'Fix', details: '', status: 'running', agent: 'claude', repos: [], dependsOn: [], conversationId: chat.id, createdAt: 1, updatedAt: 1, ...patch })
  const tasks = { get: () => task, checkResumeChat: vi.fn(), checkChatSend: vi.fn(), resumeChat: vi.fn(async () => task) }
  const taken = vi.fn()
  const takeover = <T>(id: string, act: () => T): T => { taken(id); return act() }
  const ready = () => readyTaskChat({ tasks, chats: { get: () => chat, leaveStaleLaunch: async () => false }, takeover }, 't1', chat.id)
  return { tasks, taken, ready }
}

describe('a task\'s chat readied for a plugin\'s message', () => {
  it('leaves an agent that is up as it is, and takes the task over from automation', async () => {
    const { tasks, taken, ready } = setup()
    await ready()
    expect(taken).toHaveBeenCalledWith('t1')
    expect(tasks.resumeChat).not.toHaveBeenCalled()
  })

  it('goes on from the task where its chat needs it, never as the user', async () => {
    const { tasks, ready } = setup({ status: 'review' })
    tasks.checkChatSend.mockImplementation(() => { throw new Rejection('task-chat-needs-resume') })
    await ready()
    expect(tasks.resumeChat).toHaveBeenCalledWith('t1')
    tasks.checkChatSend.mockImplementation(() => { throw new Rejection('run-in-progress') })
    await expect(ready()).rejects.toMatchObject({ reason: 'run-in-progress' })
    expect(tasks.resumeChat).toHaveBeenCalledTimes(1)
  })

  it.each([
    { patch: { status: 'done' }, reason: 'task-finished' },
    { patch: { squadId: '00000000-0000-4000-8000-0000000000aa' }, reason: 'squad-managed' }
  ])('refuses without touching the task: $reason', async ({ patch, reason }) => {
    const { tasks, taken, ready } = setup(patch)
    await expect(ready()).rejects.toMatchObject({ reason })
    expect(taken).not.toHaveBeenCalled()
    expect(tasks.resumeChat).not.toHaveBeenCalled()
  })

  it('refuses what the task itself refuses before taking it over', async () => {
    const { tasks, taken, ready } = setup()
    tasks.checkResumeChat.mockImplementation(() => { throw new Rejection('abandoned') })
    await expect(ready()).rejects.toMatchObject({ reason: 'abandoned' })
    expect(taken).not.toHaveBeenCalled()
  })
})
