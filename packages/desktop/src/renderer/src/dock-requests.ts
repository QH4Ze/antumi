import { isPlanApproval, isUserQuestion, type ChatItem, type ChatTurnActivity } from '@antumi/protocol'

type RequestItem = Extract<ChatItem, { kind: 'approval' | 'question' }>

// What the dock offers to answer, and whether the composer steps aside for it. With no agent
// running only a question left with ask_user can be answered; one may stay open for days, so it
// alone leaves the composer there to write something else. A plan left waiting while another turn
// runs, or waits on a request of its own (`planActionable` false), takes no answer until that turn
// ends: it steps aside.
export function dockRequests<T extends RequestItem>(
  pending: readonly T[],
  running: boolean,
  turn: ChatTurnActivity | null,
  planActionable?: boolean
): { shown: readonly T[]; holdsComposer: boolean } {
  const answerable = running ? pending : pending.filter((item) => isUserQuestion(item.requestId))
  const others = answerable.filter((item) => !isPlanApproval(item))
  const shown = turn === 'running' || planActionable === false ? others : [...others, ...answerable.filter(isPlanApproval)]
  return { shown, holdsComposer: shown.some((item) => !isUserQuestion(item.requestId)) }
}
