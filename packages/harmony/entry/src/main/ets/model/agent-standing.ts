import { conversationAsking, conversationWaiting } from './conversation'
import type { Conversation } from './conversation'
import type { RoutineSummary } from './routines'
import type { Task } from './task'

// How a saved agent stands, as protocol's agent-standing.ts reads it: what waits on the user, else
// what it is at, else which of its routines runs next, else idle. Written apart, and held to the
// same cases (protocol's agent-standing.cases.ts, run by test/agents.test.ts). A phone is told of
// no bookings but the routines', so a wake-up to come is not among them.

export interface AgentFacts {
  conversations: Iterable<Conversation>
  tasks: Iterable<Task>
  routines: RoutineSummary[]
  // Its home conversation; null for none.
  home: string | null
}

export interface AgentStanding {
  // awaiting, running, scheduled or idle
  state: string
  // While it waits: one, several, or review for nothing but work to accept; '' else.
  about: string
  // What the user is to do about the one thing: answer, confirm or review; '' else.
  asks: string
  count: number
  // What the one thing is about, the conversation at work or the routine; null for nothing to add.
  title: string | null
  // The conversation asking or at work; null for none.
  conversation: Conversation | null
  routine: RoutineSummary | null
  // When anything of its last moved; null before anything has.
  latest: number | null
}

interface Waiting {
  asks: string
  count: number
  title: string | null
  conversation: Conversation | null
  updatedAt: number
}

function asksUser(conversation: Conversation): boolean {
  return conversationWaiting(conversation) || conversationAsking(conversation)
}

// How much of what it handed out waits on the user; what asks the conversation itself does not.
function heldOnUser(conversation: Conversation): number {
  return conversation.delegationAwaiting > 0 ? conversation.delegationAwaiting - conversation.delegationAsksCaller : 0
}

function atWork(conversation: Conversation): boolean {
  if (conversation.fetchFailed) return false
  return conversation.starting || conversation.delegationOpen > 0 || (conversation.sessionId !== null && conversation.turn === 'running') ||
    (conversation.fetching && conversation.turn !== 'idle')
}

function byLatest(a: Waiting, b: Waiting): number {
  return b.updatedAt - a.updatedAt
}

export function agentStanding(profileId: string, facts: AgentFacts): AgentStanding {
  const all: Conversation[] = []
  for (const each of facts.conversations) {
    if (each.profileId === profileId) all.push(each)
  }
  const tasks: Task[] = []
  const taskOf = new Map<string, Task>()
  for (const each of facts.tasks) {
    if (each.profileId !== profileId) continue
    tasks.push(each)
    if (each.conversationId !== null) taskOf.set(each.conversationId, each)
  }
  // A task's chat goes by the task, the home by nothing more, being the agent itself.
  const named = (conversation: Conversation): string | null => {
    const task = taskOf.get(conversation.id)
    return task !== undefined ? task.title : conversation.id === facts.home ? null : conversation.title
  }
  // One put away counts too: the agent was used.
  let latest: number | null = null
  for (const each of all) latest = Math.max(latest ?? each.updatedAt, each.updatedAt)
  for (const each of tasks) latest = Math.max(latest ?? each.updatedAt, each.updatedAt)

  const own = all.filter((each: Conversation) => !each.archived)
  const asked = new Set<string>()
  const asking: Waiting[] = []
  const handed: Waiting[] = []
  const reviews: Waiting[] = []
  for (const each of own) {
    if (asksUser(each)) {
      asked.add(each.id)
      const request = each.request
      const answers = request !== null && request.kind === 'question' && !request.requestId.startsWith('ask-user:proposal:')
      const title = request !== null && request.title.length > 0 ? request.title : named(each)
      asking.push({ asks: answers ? 'answer' : 'confirm', count: 1, title: title, conversation: each, updatedAt: each.updatedAt })
    }
    if (heldOnUser(each) > 0) handed.push({ asks: 'confirm', count: heldOnUser(each), title: named(each), conversation: each, updatedAt: each.updatedAt })
    if (each.delegationReview > 0) reviews.push({ asks: 'review', count: each.delegationReview, title: named(each), conversation: each, updatedAt: each.updatedAt })
  }
  const waiting = asking.concat(
    tasks.filter((each: Task) => each.status === 'running' && each.awaitingInput && !(each.conversationId !== null && asked.has(each.conversationId)))
      .map((each: Task): Waiting => ({ asks: 'answer', count: 1, title: each.title, conversation: null, updatedAt: each.updatedAt })),
    handed, reviews
  ).sort(byLatest)
  if (waiting.length > 0) {
    let count = 0
    for (const each of waiting) count += each.count
    const about = waiting.every((each: Waiting) => each.asks === 'review') ? 'review' : count === 1 ? 'one' : 'several'
    return { state: 'awaiting', about: about, asks: waiting[0].asks, count: count, title: waiting[0].title, conversation: waiting[0].conversation, routine: null, latest: latest }
  }

  const working = own.filter((each: Conversation) => atWork(each)).sort((a: Conversation, b: Conversation) => b.updatedAt - a.updatedAt)
  if (working.length > 0) {
    return { state: 'running', about: '', asks: '', count: working.length, title: named(working[0]), conversation: working[0], routine: null, latest: latest }
  }

  let next: RoutineSummary | null = null
  for (const each of facts.routines) {
    if (each.profileId !== profileId || !each.enabled || each.nextRunAt === null) continue
    if (next === null || each.nextRunAt < (next.nextRunAt ?? 0)) next = each
  }
  if (next !== null) return { state: 'scheduled', about: '', asks: '', count: 0, title: next.title, conversation: null, routine: next, latest: latest }
  return { state: 'idle', about: '', asks: '', count: 0, title: null, conversation: null, routine: null, latest: latest }
}
