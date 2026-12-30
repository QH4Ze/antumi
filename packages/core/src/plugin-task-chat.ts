import type { Conversation } from '@antumi/protocol'
import { Rejection } from './rejection'
import type { TaskService } from './task-service'

export type PluginTaskChatDeps = {
  tasks: Pick<TaskService, 'get' | 'checkResumeChat' | 'checkChatSend' | 'resumeChat'>
  chats: { get(id: string): Conversation; leaveStaleLaunch(id: string): Promise<boolean> }
  // Source automation stops pushing a task once someone else drives it (taskUserActs).
  takeover<T>(taskId: string, act: () => T): T
}

// Readies a task's chat for a plugin's message, as going on from the task does: one still planned
// goes on planning, one in review goes back to running. What the user accepted stays accepted, and
// a team's leader is told what to do by its team.
export async function readyTaskChat({ tasks, chats, takeover }: PluginTaskChatDeps, taskId: string, conversationId: string): Promise<void> {
  const task = tasks.get(taskId)
  if (task.status === 'done') throw new Rejection('task-finished', '任务已完成，只有用户能重新打开')
  if (task.squadId && task.status !== 'pending') throw new Rejection('squad-managed', '团队任务的会话由团队管理')
  tasks.checkResumeChat(taskId, conversationId)
  await takeover(taskId, async () => {
    await chats.leaveStaleLaunch(conversationId)
    try {
      tasks.checkChatSend(taskId, chats.get(conversationId))
    } catch (error) {
      if (!(error instanceof Rejection) || error.reason !== 'task-chat-needs-resume') throw error
      await tasks.resumeChat(taskId)
    }
  })
}
