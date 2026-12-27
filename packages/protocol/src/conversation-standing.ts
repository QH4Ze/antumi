import { conversationAsking, conversationWaiting } from './conversation-alerts'
import type { Conversation } from './conversation'

// Where a conversation stands, for every client to put into its own words. fetching and
// fetch-failed: the issue it starts from is on its way, or did not come. held: something it handed
// out waits. asking: its turn is over with a question of the agent's still open. crashed: its
// agent's process failed.
export type ConversationStanding = 'fetching' | 'fetch-failed' | 'awaiting' | 'held' | 'starting' | 'running' | 'delegating' | 'asking' | 'crashed' | 'idle'

export function delegationNeedsInput(conversation: Pick<Conversation, 'archivedAt' | 'delegation'>): boolean {
  return conversation.archivedAt == null && (conversation.delegation?.awaiting ?? 0) > 0
}

export function conversationStanding(conversation: Conversation): ConversationStanding {
  const { sessionId, lastExit, chat, preparing } = conversation
  if (preparing) return preparing.error ? 'fetch-failed' : 'fetching'
  if (conversationWaiting(conversation)) return 'awaiting'
  if (delegationNeedsInput(conversation)) return 'held'
  if (conversation.starting) return 'starting'
  if (sessionId && chat?.turn === 'running') return 'running'
  if (conversation.delegation?.open) return 'delegating'
  if (conversationAsking(conversation)) return 'asking'
  return !sessionId && lastExit?.code ? 'crashed' : 'idle'
}

// The mark before a conversation's name, most urgent first: it waits on the user, its agent is at
// work, it failed, a turn finished while the user was elsewhere, or nothing is going on.
export type ConversationGlyph = 'awaiting' | 'running' | 'failed' | 'unseen' | 'idle'

export function conversationGlyph(conversation: Conversation, unseen: boolean): ConversationGlyph {
  if (conversationWaiting(conversation) || delegationNeedsInput(conversation)) return 'awaiting'
  const standing = conversationStanding(conversation)
  if (standing === 'starting' || standing === 'running' || standing === 'delegating') return 'running'
  if (standing === 'fetching' && (conversation.starting || conversation.chat?.turn !== 'idle' || conversation.delegation?.open)) return 'running'
  if (standing === 'fetch-failed' || standing === 'crashed') return 'failed'
  return unseen ? 'unseen' : 'idle'
}
