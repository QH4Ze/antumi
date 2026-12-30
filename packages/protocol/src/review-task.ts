import type { Conversation } from './conversation'
import { heldByRequest } from './conversation-alerts'
import { pullRequestPageHost } from './pull-request'
import type { Task, TaskStatus } from './task'

type ReviewTask = Pick<Task, 'status'> & Partial<Pick<Task, 'source' | 'sourceInvestigationOnly' | 'sourceInvestigationConversationId'>>

// A pull request analysed automatically never becomes work to start: its review is the work, and its
// task stays pending underneath until the pull request is merged or closed.
export const isReviewTask = (task: ReviewTask): boolean =>
  task.status === 'pending' && task.sourceInvestigationOnly === true && !!task.source && pullRequestPageHost(task.source.url) !== null

// Whether its review is under way; not while it waits for the user's answer or approval.
export function reviewWorking(conversation: Conversation | undefined): boolean {
  if (!conversation || conversation.chat?.turn === 'awaiting' || heldByRequest(conversation)) return false
  return Boolean(conversation.starting || (conversation.preparing && !conversation.preparing.error) || conversation.chat?.turn === 'running'
    || conversation.delegation?.open || conversation.delegationDelivery || conversation.delegationWaiting)
}

// The review tasks whose agent is at work, as one string: it changes only as one starts or ends,
// not with every line a chat adds.
export function workingReviews(tasks: Readonly<Record<string, ReviewTask & Pick<Task, 'id'>>>, conversations: Readonly<Record<string, Conversation>>): string {
  return Object.values(tasks).filter((task) => isReviewTask(task) && reviewWorking(conversations[task.sourceInvestigationConversationId ?? ''])).map((task) => task.id).join(' ')
}

// The status a board shows a task under: its own, but a review's by how far it is.
export const boardStatus = (task: ReviewTask & Pick<Task, 'id'>, working: ReadonlySet<string>): TaskStatus =>
  isReviewTask(task) ? (working.has(task.id) ? 'running' : 'review') : task.status
