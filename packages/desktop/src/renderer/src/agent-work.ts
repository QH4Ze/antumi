import { useEffect, useState } from 'react'
import { conversationWorking, openRequestOf, type AgentWork, type Conversation, type Routine } from '@antumi/protocol'
import type { AgentWaiting } from './agent-status'
import { useCore } from './core-store'
import { t } from './i18n'

type WorkRun = AgentWork['runs'][number]

// Tasks change in bursts as one starts or is handed in; the list is asked for once they settle.
const SETTLE_MS = 300

export function useAgentWorkSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-work') ?? false)
}

// What a saved agent has on its hands. core keeps nothing for it, so there is nothing to follow but
// what it is read from: asked once, each time the list comes into view, and as tasks change while
// it is `shown`. Null until core answers, and where core cannot say.
export function useAgentWork(profileId: string | null, shown: boolean): AgentWork | null {
  const rpc = useCore((s) => s.rpc)
  const supported = useAgentWorkSupported()
  const tasks = useCore((s) => (shown ? s.tasks : null))
  // Its open threads on chat platforms are conversations: asked again as one of them comes, goes,
  // or starts or stops working or waiting.
  const threads = useCore((s) => (shown ? openThreadsKey(s.conversations) : ''))
  // So are a question left or answered and a run of its routines started or ended.
  const asks = useCore((s) => (shown && profileId ? asksKey(s.conversations, profileId) : ''))
  const runs = useCore((s) => (shown && profileId ? runsKey(s.routines, profileId) : ''))
  // What its conversations handed out moves on without a task changing: a question, a member's turn.
  const [handedOut, setHandedOut] = useState(0)
  useEffect(() => {
    if (!rpc || !supported || !profileId || !shown) return
    const bump = () => setHandedOut((count) => count + 1)
    const off = [rpc.on('agentCalls.changed', bump), rpc.on('squadCalls.changed', bump), rpc.on('taskCalls.changed', bump)]
    return () => { for (const each of off) each() }
  }, [rpc, supported, profileId, shown])
  const [work, setWork] = useState<{ profileId: string; work: AgentWork } | null>(null)
  useEffect(() => {
    if (!rpc || !supported || !profileId) return
    let current = true
    const timer = setTimeout(() => {
      rpc.call('agentProfiles.work', { id: profileId }).then((found) => { if (current) setWork({ profileId, work: found }) }, () => {})
    }, SETTLE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [rpc, supported, profileId, shown, tasks, threads, asks, runs, handedOut])
  return work && work.profileId === profileId ? work.work : null
}

// What of the conversations would change an agent's open threads, as one string to compare.
export function openThreadsKey(conversations: Record<string, Conversation>): string {
  return Object.values(conversations).filter((conversation) => conversation.channel?.open)
    .map((conversation) => [conversation.id, conversation.chat?.turn ?? '', openRequestOf(conversation) ? 1 : 0, conversation.archivedAt ?? ''].join(':')).sort().join(',')
}

// What its conversations have left for the user, as one string to compare.
export function asksKey(conversations: Readonly<Record<string, Conversation>>, profileId: string): string {
  return Object.values(conversations).flatMap((conversation) => conversation.profile?.id === profileId && conversation.userQuestion && conversation.archivedAt == null
    ? [`${conversation.id}:${conversation.userQuestion.requestId}:${conversation.userQuestion.open}`] : []).sort().join(',')
}

// How the latest runs of the routines that run it stand, as one string to compare.
function runsKey(routines: readonly Routine[], profileId: string): string {
  return routines.flatMap(({ target, lastRun }) => target.kind === 'profile' && target.profileId === profileId && lastRun ? [`${lastRun.id}:${lastRun.status}:${lastRun.outcome ?? ''}:${lastRun.finishedAt ?? ''}`] : []).join(',')
}

type HandedOut = NonNullable<AgentWork['handedOut']>[number]
type Finished = { kind: 'task'; at: number; task: AgentWork['tasks'][number] } | { kind: 'run'; at: number; run: WorkRun }
// What core lists of its work, put with what this window knows of its conversations, each thing in
// one place only: what waits on the user (as its status counts it), what is under way, and what ended.
export type WorkListed = {
  waiting: AgentWaiting[]; heldOut: HandedOut[]
  tasks: AgentWork['tasks']; calls: AgentWork['calls']; handedOut: HandedOut[]; conversations: Conversation[]
  finished: Finished[]
}

export function workListed(work: AgentWork, waiting: readonly AgentWaiting[], working: readonly Conversation[]): WorkListed {
  const handedOut = work.handedOut ?? []
  const heldOut = handedOut.filter((item) => item.waits === 'owner' || item.waits === 'review')
  const named = new Set(heldOut.map((item) => `${item.waits === 'review' ? 'review' : 'handed'}:${item.parentId}`))
  const held = new Set(waiting.map((each) => each.key))
  const tasks = work.tasks.filter((task) => task.status !== 'done' && !held.has(`task:${task.id}`))
  const calls = work.calls.filter((call) => !held.has(call.conversationId))
  const listed = new Set([...work.tasks.map((task) => task.id), ...calls.map((call) => call.conversationId)])
  const parents = new Set(handedOut.map((item) => item.parentId))
  const ended = (run: WorkRun) => run.status === 'failed' || (run.status === 'started' && run.outcome !== null && run.outcome !== 'awaiting')
  return {
    // Each thing handed out goes by its own name, where core has it, rather than its conversation's.
    waiting: waiting.filter((each) => !named.has(each.key)), heldOut, tasks, calls,
    handedOut: handedOut.filter((item) => !heldOut.includes(item)),
    // One whose turn is over and only waits for what it handed out is told of by that.
    conversations: working.filter((conversation) => !listed.has(conversation.id) && !(conversation.taskId && listed.has(conversation.taskId))
      && (conversationWorking({ ...conversation, delegation: undefined }) || Boolean(conversation.starting) || !parents.has(conversation.id))),
    finished: [
      ...work.tasks.flatMap((task): Finished[] => task.status === 'done' ? [{ kind: 'task', at: task.updatedAt, task }] : []),
      ...work.runs.flatMap((run): Finished[] => ended(run) ? [{ kind: 'run', at: run.at, run }] : [])
    ].sort((a, b) => b.at - a.at)
  }
}

// Where something it handed out stands, in a word: on the user (to approve, answer or accept), on
// its own answer, or at work.
export function workHandedOutText(waits: NonNullable<AgentWork['handedOut']>[number]['waits']): string {
  return waits === 'owner' ? t('AgentWork.awaiting') : waits === 'review' ? t('HandedOutTasks.review') : waits === 'caller' ? t('AgentWork.handedOutAsking') : t('AgentWork.running')
}

// Where a delegation to it stands, in a word.
export function workCallText(state: string): string {
  return state === 'queued' ? t('AgentWork.queued') : state === 'awaiting' ? t('AgentWork.awaiting') : t('AgentWork.running')
}

// How a routine's run of it went, in a word.
export function workRunText(run: Pick<WorkRun, 'status' | 'outcome'>): string {
  switch (run.status) {
    case 'waiting':
    case 'starting':
      return t('AgentWork.runWaiting')
    case 'failed':
      return t('AgentWork.runNotStarted')
    case 'cancelled':
      return t('AgentWork.runSkipped')
    case 'started':
      return run.outcome === 'completed' ? t('AgentWork.runCompleted') : run.outcome === 'failed' ? t('AgentWork.runFailed')
        : run.outcome === 'interrupted' ? t('AgentWork.runInterrupted') : run.outcome === 'awaiting' ? t('AgentWork.awaiting') : t('AgentWork.running')
  }
}
