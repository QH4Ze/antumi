import { describe, expect, it } from 'vitest'
import { Conversation, Discussion, MAX_TASK_REPOS, Task } from '@antumi/protocol'
import { conversationItem, discussionItem, taskItem } from '../conversation-list-items'
import { appendSourceFolder, partitionMovableConversations, removeSourceFolder } from './ProjectEditDialog'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const chat = (n: number, patch: Partial<Conversation> = {}) => conversationItem(Conversation.parse({
  id: id(n),
  title: `会话 ${n}`,
  titleLocked: false,
  agent: 'claude',
  workspacePath: '/code/app',
  projectPaths: ['/code/app'],
  managedWorkspace: false,
  sessionId: null,
  createdAt: n,
  updatedAt: n,
  ...patch
}))

describe('ProjectEditDialog helpers', () => {
  it('appends and removes source folders while preventing duplicates and honoring the repo limit', () => {
    expect(appendSourceFolder(['/code/app'], '/code/app/')).toEqual(['/code/app'])
    expect(appendSourceFolder(['/code/app'], '  /code/web  ')).toEqual(['/code/app', '/code/web'])
    expect(appendSourceFolder(['/code/app'], '   ')).toEqual(['/code/app'])

    const full = Array.from({ length: MAX_TASK_REPOS }, (_, index) => `/code/p${index}`)
    expect(appendSourceFolder(full, '/code/overflow')).toEqual(full)

    expect(removeSourceFolder(['/code/app', '/code/web'], '/code/app/')).toEqual(['/code/web'])
  })

  it('partitions movable standalone conversations from tasks, discussions, running or delegating items', () => {
    const idle = chat(1)
    const running = chat(2, { sessionId: 's', chat: { turn: 'running' } })
    const delegating = chat(3, { delegation: { open: 1, awaiting: 0, writing: false } })
    const taskChat = chat(4)
    if (taskChat.kind !== 'conversation') throw new Error('expected conversation')
    const task = taskItem(Task.parse({
      id: id(5), title: '任务', details: '', status: 'running', repos: [], dependsOn: [], agent: 'codex', conversationId: taskChat.id, createdAt: 5, updatedAt: 5
    }), taskChat.conversation)
    const discussion = discussionItem(Discussion.parse({
      id: id(6), title: '群聊', topic: '主题', projectPaths: ['/code/app'], members: [], chairId: id(99), maxRounds: 2, anonymous: false,
      state: 'done', step: 'summary', round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: 6, updatedAt: 6
    }))

    const { movable, fixed } = partitionMovableConversations([idle, running, delegating, task, discussion])
    expect(movable.map((each) => each.id)).toEqual([id(1)])
    expect(fixed).toBe(4)
  })
})
