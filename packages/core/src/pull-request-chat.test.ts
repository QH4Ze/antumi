import { describe, expect, it, vi } from 'vitest'
import { Conversation, Task } from '@antumi/protocol'
import { pullRequestChat } from './pull-request-chat'
import { conversationOwner, taskOwner } from './pull-request-owner'

const CHAT = '00000000-0000-4000-8000-000000000001'
const plain = Conversation.parse({ id: CHAT, title: 't', titleLocked: false, agent: 'claude', workspacePath: '/repo', projectPaths: ['/repo'], managedWorkspace: false, sessionId: null, createdAt: 0, updatedAt: 0, taskId: null })
const task = (status: Task['status']) => Task.parse({ id: 'task', title: 'T', details: '', status, conversationId: CHAT, repos: [], dependsOn: [], agent: 'claude', createdAt: 0, updatedAt: 0 })

function setup(conversation: Partial<Conversation> = {}, { mayWake = true, followed = false, turnOver = true, status = 'review', held = false }: { mayWake?: boolean; followed?: boolean; turnOver?: boolean; status?: Task['status']; held?: boolean } = {}) {
  const runScheduled = vi.fn(async () => {})
  const sendQueued = vi.fn(async () => {})
  const resumeChat = vi.fn(async () => task('running'))
  const chat = pullRequestChat({
    conversations: {
      find: () => ({ ...plain, ...conversation }), mayWake: () => mayWake, turnOver: () => turnOver, permissionModeOf: () => 'plan', continue: async () => plain, runScheduled, sendQueued,
      sourceDeliveryReceipt: () => held ? { state: 'held' } : null, placePullRequestNote: () => {}
    },
    tasks: { get: () => task(status), resumeChat }, attachments: { putText: async () => '/tmp/x.md' }, followed: () => followed, outside: () => {}
  })
  return { chat, runScheduled, sendQueued, resumeChat }
}

describe('the chat a pull request is watched for', () => {
  it('is not one put away, of an agent that may not be woken, or one core hands pull requests back to already', () => {
    const owner = conversationOwner(plain)
    expect(setup().chat.allowed(owner)).toBe(true)
    expect(setup({ archivedAt: 1 }).chat.allowed(owner)).toBe(false)
    expect(setup({}, { mayWake: false }).chat.allowed(owner)).toBe(false)
    expect(setup({}, { followed: true }).chat.allowed(owner)).toBe(false)
    expect([task('review'), task('done'), task('pending')].map((each) => setup().chat.allowed(taskOwner(each)))).toEqual([true, false, false])
  })

  it('takes a message only with no turn under way and no question left for the user', () => {
    expect(setup().chat.idle(CHAT)).toBe(true)
    expect(setup({ sessionId: 's' }).chat.idle(CHAT)).toBe(true)
    expect(setup({ sessionId: 's' }, { turnOver: false }).chat.idle(CHAT)).toBe(false)
    expect(setup({ starting: true }).chat.idle(CHAT)).toBe(false)
    expect(setup({ userQuestion: { requestId: 'q', kind: 'question', tool: null, title: 'Which?', decisions: [], open: 1 } }).chat.idle(CHAT)).toBe(false)
  })

  it('wakes it in the mode it is in, a task handed in going back to work first', async () => {
    const { chat, runScheduled, resumeChat } = setup()
    await chat.wake(taskOwner(task('review')), 'news', 'pr-watch:1')
    expect(resumeChat).toHaveBeenCalledTimes(1)
    expect(runScheduled).toHaveBeenCalledWith(CHAT, 'news', [], 'acceptEdits', expect.any(Function), 'pr-watch:1', undefined, false, { permission: 'plan', waits: true, wake: true, told: true })
  })

  it('lets go one still held in the queue rather than sending it twice', async () => {
    const { chat, runScheduled, sendQueued } = setup({}, { held: true })
    await chat.wake(conversationOwner(plain), 'news', 'pr-watch:1')
    expect(sendQueued).toHaveBeenCalledWith(CHAT, 'pr-watch:1')
    expect(runScheduled).not.toHaveBeenCalled()
  })
})
