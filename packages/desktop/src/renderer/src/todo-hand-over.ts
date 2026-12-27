import { forChannels, type Conversation, type TodoItem } from '@antumi/protocol'
import { openAgentHome } from './agent-home'
import { insertIntoComposer } from './composer-insertions'
import { receiveTodos } from './conversation-todos'
import { perform, selectConversation, selectTask, useCore } from './core-store'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Whether the item can be handed over: it says what to ask, and core notes that it was.
export function useCanHandOver(item: TodoItem): boolean {
  const supported = useCore((s) => s.rpc?.features.includes('todo-asks') ?? false)
  return supported && !item.done && item.ask !== undefined
}

// Puts the item's ask into an agent's composer, for the user to change and send: the home of the
// saved agent whose conversation wrote it, else that conversation. A task's stays in the task, where
// its files are.
export async function handOver(host: HostKey, conversationId: string, groupId: string, item: TodoItem): Promise<void> {
  if (!item.ask) return
  const { conversations } = coreOf(host).getState()
  const to = await openFor(host, conversationId, conversations[conversationId])
  if (!to) return
  insertIntoComposer(to, { text: item.ask, images: [] })
  const groups = await perform(host, (rpc) => rpc.call('todos.handOver', { id: conversationId, groupId, itemId: item.id }))
  if (groups) receiveTodos(conversationId, groups)
}

async function openFor(host: HostKey, id: string, conversation: Conversation | undefined): Promise<string | null> {
  if (conversation?.taskId) {
    selectTask(conversation.taskId, 'chat')
    return id
  }
  const { agentProfiles, rpc } = coreOf(host).getState()
  const profile = conversation?.profile ? agentProfiles[conversation.profile.id] : undefined
  if (profile && profile.archivedAt === null && !forChannels(profile) && rpc?.features.includes('agent-home')) return openAgentHome(host, profile.id)
  selectConversation(id)
  return id
}
