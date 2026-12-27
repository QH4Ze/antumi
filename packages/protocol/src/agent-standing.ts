import { isWake } from './agent-wake'
import type { Conversation } from './conversation'
import { conversationAsking, openRequestOf } from './conversation-alerts'
import { conversationGlyph, delegationNeedsInput } from './conversation-standing'
import type { Routine } from './routine'
import { isScheduleOpen, type ScheduledRun } from './schedule'
import type { Task } from './task'
import { isProposalRequest } from './user-question'

// How a saved agent stands, one reading for wherever it is listed: what waits on the user, else
// what it is at, else what is booked, else that it is idle. All of it is read from what a client
// already holds, and said by each client in its own words. The HarmonyOS app cannot run this and
// follows it by the same cases (agent-standing.cases.ts).

export type AgentState = 'awaiting' | 'running' | 'scheduled' | 'idle'
// Where the line leads: the one thing it names, or the agent's page where there are several.
export type AgentStatusTarget = { kind: 'conversation' | 'task'; id: string } | { kind: 'section'; section: 'work' | 'routines' }

// A routine as the computer has it, or a phone's summary of it, which names its agent alone.
export type AgentRoutine = Pick<Routine, 'id' | 'title' | 'enabled' | 'nextRunAt' | 'patrol'> & Partial<Pick<Routine, 'target' | 'unread'>> & { profileId?: string | null }
// schedules, unseen: empty where the client is not told of them. home: the agent's home
// conversation, where it has one.
export type AgentFacts<R extends AgentRoutine = Routine> = {
  conversations: Readonly<Record<string, Conversation>>
  tasks: Readonly<Record<string, Task>>
  schedules: readonly ScheduledRun[]
  routines: readonly R[]
  unseen: Readonly<Record<string, unknown>>
  home?: string | null
}

const NONE: readonly never[] = []
// Read for every agent on a page at a time, so what is whose is worked out once for each store.
function grouped<T>(of: (each: T) => string | null | undefined): (all: Readonly<Record<string, T>>, profileId: string) => readonly T[] {
  const known = new WeakMap<object, Map<string, T[]>>()
  return (all, profileId) => {
    let groups = known.get(all)
    if (!groups) {
      groups = new Map()
      for (const each of Object.values(all)) {
        const owner = of(each)
        if (owner == null) continue
        const own = groups.get(owner)
        if (own) own.push(each)
        else groups.set(owner, [each])
      }
      known.set(all, groups)
    }
    return groups.get(profileId) ?? NONE
  }
}
// Its home, its chats, the delegations to it, its routines' runs, its threads on chat platforms and
// the chats of tasks given to it all run as it.
const conversationsOf = grouped<Conversation>((conversation) => conversation.profile?.id)
const tasksOf = grouped<Task>((task) => task.profileId)
type Held = Pick<AgentFacts<AgentRoutine>, 'conversations' | 'tasks' | 'home'>
const ownConversations = (profileId: string, { conversations }: Held) => conversationsOf(conversations, profileId).filter((conversation) => conversation.archivedAt == null)
const runsAs = (routine: AgentRoutine, profileId: string) => (routine.target ? routine.target.kind === 'profile' && routine.target.profileId === profileId : routine.profileId === profileId)
const byLatest = (a: { updatedAt: number }, b: { updatedAt: number }) => b.updatedAt - a.updatedAt

// Held up on the user itself, or done with its turn and a question or a proposal of its left open.
const asksUser = (conversation: Conversation) => conversationGlyph({ ...conversation, delegation: undefined }, false) === 'awaiting' || conversationAsking(conversation)
// How much of what it handed out waits on the user; what asks the conversation itself does not.
const heldOnUser = (conversation: Conversation) => delegationNeedsInput(conversation) ? (conversation.delegation?.awaiting ?? 0) - (conversation.delegation?.asksCaller ?? 0) : 0

// What a conversation goes by under its agent's name: a task's chat by the task, the home by nothing
// more, being the agent itself.
export function agentConversationNames(profileId: string, facts: Held): (conversation: Conversation) => string | null {
  const taskOf = new Map(tasksOf(facts.tasks, profileId).flatMap((task) => task.conversationId ? [[task.conversationId, task] as const] : []))
  return (conversation) => taskOf.get(conversation.id)?.title ?? (conversation.id === facts.home ? null : conversation.title)
}

// asks: what the user is to do about it. count: how many things it stands for. title: about what.
export type AgentWaiting = {
  key: string; kind: 'conversation' | 'task' | 'handedOut' | 'review'; asks: 'answer' | 'confirm' | 'review'; count: number; title: string | null
  target: AgentStatusTarget; updatedAt: number
}

// All of an agent's that waits on the user, the latest first. A task given to it that is back for
// acceptance is the board's to say; one it handed out itself is told of in its chat.
export function agentWaiting(profileId: string, facts: Held): AgentWaiting[] {
  const named = agentConversationNames(profileId, facts)
  const own = ownConversations(profileId, facts)
  const asking = own.filter(asksUser)
  const asked = new Set(asking.map((conversation) => conversation.id))
  const conversationTarget = ({ id }: Conversation): AgentStatusTarget => ({ kind: 'conversation', id })
  return [
    ...asking.map((conversation): AgentWaiting => {
      const request = openRequestOf(conversation)
      const asks = request?.kind === 'question' && !isProposalRequest(request.requestId) ? 'answer' : 'confirm'
      return { key: conversation.id, kind: 'conversation', asks, count: 1, title: request?.title || named(conversation), target: conversationTarget(conversation), updatedAt: conversation.updatedAt }
    }),
    ...tasksOf(facts.tasks, profileId).filter((task) => task.status === 'running' && task.awaitingInput && !(task.conversationId && asked.has(task.conversationId)))
      .map((task): AgentWaiting => ({ key: `task:${task.id}`, kind: 'task', asks: 'answer', count: 1, title: task.title, target: { kind: 'task', id: task.id }, updatedAt: task.updatedAt })),
    ...own.flatMap((conversation): AgentWaiting[] => {
      const count = heldOnUser(conversation)
      return count > 0 ? [{ key: `handed:${conversation.id}`, kind: 'handedOut', asks: 'confirm', count, title: named(conversation), target: conversationTarget(conversation), updatedAt: conversation.updatedAt }] : []
    }),
    ...own.flatMap((conversation): AgentWaiting[] => {
      const count = conversation.delegation?.review ?? 0
      return count > 0 ? [{ key: `review:${conversation.id}`, kind: 'review', asks: 'review', count, title: named(conversation), target: conversationTarget(conversation), updatedAt: conversation.updatedAt }] : []
    })
  ].sort(byLatest)
}

// Its conversations at work, the latest first; one held up on the user is not among them, and what
// asks a conversation itself is its to answer, so it reads as at work.
export function agentWorking(profileId: string, facts: Held): Conversation[] {
  return ownConversations(profileId, facts).filter((conversation) => !asksUser(conversation) && heldOnUser(conversation) === 0)
    .map((conversation) => conversation.delegation?.awaiting ? { ...conversation, delegation: { ...conversation.delegation, awaiting: 0 } } : conversation)
    .filter((conversation) => conversationGlyph(conversation, false) === 'running').sort(byLatest)
}

// What is booked: a wake-up of its own, or the next run of a routine that runs it.
export type AgentUpcoming<R extends AgentRoutine = Routine> =
  | { kind: 'wake'; key: string; at: number; run: ScheduledRun; conversationId: string; note: string }
  | { kind: 'routine'; key: string; at: number; routine: R }

export function agentUpcoming<R extends AgentRoutine>(profileId: string, facts: AgentFacts<R>): AgentUpcoming<R>[] {
  const own = new Set(ownConversations(profileId, facts).map((conversation) => conversation.id))
  return [
    ...facts.schedules.flatMap((run): AgentUpcoming<R>[] => {
      const { target } = run
      if (target.kind !== 'conversation' || !isWake(run) || !isScheduleOpen(run) || !own.has(target.conversationId)) return []
      // Past its time it goes once the quota is back.
      return [{ kind: 'wake', key: run.id, at: Math.max(run.notBefore ?? 0, run.resetsAt ?? 0) || run.createdAt, run, conversationId: target.conversationId, note: target.text }]
    }),
    ...facts.routines.flatMap((routine): AgentUpcoming<R>[] => routine.enabled && routine.nextRunAt !== null && runsAs(routine, profileId)
      ? [{ kind: 'routine', key: routine.id, at: routine.nextRunAt, routine }] : [])
  ].sort((a, b) => a.at - b.at)
}

// What the line under its name is to say. waiting: one thing (asked), several, or only work to
// accept. working: the latest at work, and how many are. unread: something of its finished unseen.
// latest: when anything of its last moved, null before anything has.
export type AgentStanding<R extends AgentRoutine = Routine> = { unread: boolean; latest: number | null; target: AgentStatusTarget | null } & (
  | { state: 'awaiting'; about: 'one' | 'several' | 'review'; asked: AgentWaiting; count: number }
  | { state: 'running'; conversation: Conversation; count: number }
  | { state: 'scheduled'; next: AgentUpcoming<R> }
  | { state: 'idle' }
)

export function agentStanding<R extends AgentRoutine>(profileId: string, facts: AgentFacts<R>): AgentStanding<R> {
  const own = ownConversations(profileId, facts)
  const unread = own.some((conversation) => facts.unseen[conversation.id]) || facts.routines.some((routine) => runsAs(routine, profileId) && (routine.unread ?? 0) > 0)
  // One put away counts too: the agent was used.
  const latest = [...conversationsOf(facts.conversations, profileId), ...tasksOf(facts.tasks, profileId)].reduce<number | null>((max, { updatedAt }) => Math.max(max ?? updatedAt, updatedAt), null)
  const several: AgentStatusTarget = { kind: 'section', section: 'work' }

  const waiting = agentWaiting(profileId, facts)
  const [asked] = waiting
  if (asked) {
    const count = waiting.reduce((sum, each) => sum + each.count, 0)
    const about = waiting.every((each) => each.kind === 'review') ? 'review' : count === 1 ? 'one' : 'several'
    return { state: 'awaiting', about, asked, count, unread, latest, target: waiting.length === 1 ? asked.target : several }
  }
  const working = agentWorking(profileId, facts)
  const [conversation] = working
  if (conversation) return { state: 'running', conversation, count: working.length, unread, latest, target: working.length === 1 ? { kind: 'conversation', id: conversation.id } : several }
  const [next] = agentUpcoming(profileId, facts)
  if (next) return { state: 'scheduled', next, unread, latest, target: next.kind === 'wake' ? { kind: 'conversation', id: next.conversationId } : { kind: 'section', section: 'routines' } }
  return { state: 'idle', unread, latest, target: null }
}
