import type { AttachmentStore } from './attachment-store'
import type { ConversationService } from './conversation-service'
import type { WatchedChat } from './pull-request-watcher'
import type { TaskService } from './task-service'

type Dependencies = {
  conversations: Pick<ConversationService, 'find' | 'mayWake' | 'turnOver' | 'sourceDeliveryReceipt' | 'sendQueued' | 'permissionModeOf' | 'runScheduled' | 'continue' | 'placePullRequestNote'>
  tasks: Pick<TaskService, 'get' | 'resumeChat'>
  attachments: Pick<AttachmentStore, 'putText'>
  // Automatic investigations and their tasks hand pull requests back themselves (SourceFixService).
  followed(conversationId: string, taskId: string | null): boolean
  // It is about to be told text from outside (AgentMemoryService.readOutside).
  outside(conversationId: string): void
}

// The chat of whoever a pull request is watched for, as PullRequestWatcher needs it.
export function pullRequestChat({ conversations, tasks, attachments, followed, outside }: Dependencies): WatchedChat {
  return {
    allowed: ({ conversationId, task }) => {
      const conversation = conversationId === null ? null : conversations.find(conversationId)
      return !!conversation && conversation.archivedAt == null && (!task || task.status === 'running' || task.status === 'review')
        && conversations.mayWake(conversation.id) && !followed(conversation.id, conversation.taskId ?? null)
    },
    idle: (id) => {
      const conversation = conversations.find(id)
      if (!conversation || conversation.userQuestion || conversation.starting) return false
      return conversation.sessionId === null || conversations.turnOver(id)
    },
    outside,
    wake: async ({ conversationId, task }, text, ref) => {
      if (conversationId === null) return
      if (conversations.sourceDeliveryReceipt(conversationId, ref, 'uncertain')?.state === 'held') return conversations.sendQueued(conversationId, ref)
      const goOn = () => task ? tasks.resumeChat(task.id) : conversations.continue(conversationId)
      // One handed in goes back to work with it, whether or not its agent still runs.
      if (task && tasks.get(task.id).status === 'review') await tasks.resumeChat(task.id)
      // As a wake-up the agent booked goes: in the mode the conversation is in, the user asked what it asks.
      await conversations.runScheduled(conversationId, text, [], 'acceptEdits', goOn, ref, undefined, false,
        { permission: conversations.permissionModeOf(conversationId) ?? 'ask', waits: true, wake: true, told: true })
    },
    receipt: (id, ref) => conversations.sourceDeliveryReceipt(id, ref, 'uncertain')?.state ?? null,
    note: (id, itemId, note) => conversations.placePullRequestNote(id, itemId, note),
    putText: (id, text) => attachments.putText(id, Buffer.from(text, 'utf8'))
  }
}
