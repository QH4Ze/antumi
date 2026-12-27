import type { ChatItem } from './chat'
import { mayBecomeQuietReply } from './quiet-reply'
import { mayEndQuietly } from './scheduled-run-note'

// Of the turn under way, where it may end with nothing to say (a routine's run, one its agent's own
// wake-up began): the replies that so far may be no more than the agent's mark for that. Held back
// until they say something else or the turn ends, when core has read them. With a word from the
// user in it, the turn is theirs too, and shows as any does.
export function heldReplies(items: readonly ChatItem[]): ReadonlySet<ChatItem> {
  const asked = items.findLastIndex((item) => item.kind === 'user')
  const message = items[asked]
  if (message?.kind !== 'user' || message.steer || !mayEndQuietly(message.text)) return NONE
  const turn = items.slice(asked + 1).filter((item) => item.stageId === message.stageId)
  if (turn.some((item) => item.kind === 'turn')) return NONE
  return new Set(turn.filter((item) => item.kind === 'assistant' && !item.quiet && mayBecomeQuietReply(item.text)))
}

const NONE: ReadonlySet<ChatItem> = new Set()
