import { isLocked } from './channel'
import { isHelper, type Conversation } from './conversation'
import { isProposalRequest } from './user-question'

// When a conversation is worth telling the user about, between two states of it: the desktop's
// notifications and the phone gateway's pushes both ask this, and word it themselves.

export const conversationWaiting = (conversation: Conversation) => conversation.sessionId !== null && conversation.chat?.turn === 'awaiting'
// A turn that has gone without a data frame from the agent for so long that it may be stuck.
export const conversationStuck = (conversation: Conversation) => conversation.chat?.turn === 'running' && conversation.chat.stuckSince != null
// The turn is over with a question the agent asked in passing still open. One left with ask_user is
// open whether or not the agent still runs.
export const conversationAsking = (conversation: Conversation) => (conversation.sessionId !== null && conversation.chat?.turn === 'idle' && conversation.chat.request?.async === true)
  || (conversation.userQuestion != null && (conversation.chat?.turn ?? 'idle') === 'idle')
// What a list shows it asks the user: what its chat holds open, else the question left with ask_user.
export const openRequestOf = (conversation: Conversation) => conversation.chat?.request ?? conversation.userQuestion ?? null
// Whether what it asks holds its work up. A proposal does not: nothing the agent does waits on it.
export function heldByRequest(conversation: Conversation): boolean {
  const request = openRequestOf(conversation)
  return request !== null && !isProposalRequest(request.requestId)
}
export const conversationWorking = (conversation: Conversation) => Boolean(conversation.delegation?.open) || conversation.chat?.turn === 'running' || conversation.chat?.turn === 'awaiting'
export const conversationCrashed = (conversation: Conversation) => conversation.sessionId === null && (conversation.lastExit?.code ?? 0) !== 0

export type ConversationAlert = 'crashed' | 'waiting' | 'finished' | 'finishedAsking' | 'stuck'

// How many conversations a phone's app icon counts: those waiting on the user, or holding a
// question the agent asked in passing, as the phone's own list has them first. Helpers, archived
// ones and those locked down for a chat platform are on no phone's list.
export function waitingCount(conversations: Iterable<Conversation>): number {
  let count = 0
  for (const conversation of conversations) {
    if (isHelper(conversation) || conversation.archivedAt != null || isLocked(conversation)) continue
    if (conversationWaiting(conversation) || conversationAsking(conversation)) count += 1
  }
  return count
}

export function conversationFinished(before: Conversation, conversation: Conversation): boolean {
  if (conversation.delegation?.open) return false
  if (conversation.lastTurn !== undefined) {
    const turn = conversation.lastTurn
    return turn?.state === 'completed' && !turn.quiet && (turn.stageId !== before.lastTurn?.stageId || turn.id !== before.lastTurn?.id)
  }
  return (before.chat?.turn === 'running' || before.chat?.turn === 'awaiting') &&
    !conversationWorking(conversation) && conversation.chat?.turn === 'idle'
}

// Judged on the turn, not the task, so a task's chat is told of once. A routine's conversation is
// told of through its run, not here, and a conversation first seen now is not told of at all.
// inSquad: whether a task belongs to a team, whose members are told of only when held up.
export function conversationAlert(before: Conversation | undefined, conversation: Conversation, inSquad: (taskId: string) => boolean): ConversationAlert | null {
  if (isHelper(conversation) || !before || before === conversation || conversation.routineId) return null
  const waitingNow = conversationWaiting(conversation) && !conversationWaiting(before)
  const stuckNow = conversationStuck(conversation) && !conversationStuck(before)
  // A group chat's member finishes a turn every round: only one waiting on the user or suddenly
  // stuck is told of.
  if ((conversation.discussionId || conversation.squadRunId || conversation.parentConversationId) && !waitingNow && !stuckNow) return null
  if (conversation.taskId && inSquad(conversation.taskId) && !(conversationWaiting(conversation) || conversationAsking(conversation) || stuckNow)) return null
  if (conversationCrashed(conversation) && !conversationCrashed(before)) return 'crashed'
  if (waitingNow) return 'waiting'
  if (stuckNow) return 'stuck'
  if (conversationFinished(before, conversation)) return conversationAsking(conversation) ? 'finishedAsking' : 'finished'
  return null
}
