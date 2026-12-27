import { isUserQuestion, type ChatItem } from '@antumi/protocol'

type RequestItem = Extract<ChatItem, { kind: 'approval' | 'question' }>

// What the dock offers to answer, and whether the composer steps aside for it. With no agent
// running only a question left with ask_user can be answered; one may stay open for days, so it
// alone leaves the composer there to write something else.
export function dockRequests<T extends Pick<RequestItem, 'requestId'>>(pending: readonly T[], running: boolean): { shown: readonly T[]; holdsComposer: boolean } {
  const shown = running ? pending : pending.filter((item) => isUserQuestion(item.requestId))
  return { shown, holdsComposer: shown.some((item) => !isUserQuestion(item.requestId)) }
}
