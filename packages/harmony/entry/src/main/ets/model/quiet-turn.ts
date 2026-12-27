import type { ChatItem } from './chat'
import { mayEndQuietly } from './message-notes'

// A turn nobody waits on may end with only a mark for nothing to say (protocol's quiet-reply.ts and
// quiet-turn.ts): core says so of the reply once the turn is over (ChatItem.quiet). Until then the
// replies that may be no more than that are held back, so the mark never shows.

const QUIET_REPLY = 'NO_REPLY'
const BEFORE = /^(?:```[^\n`]*(?:\n|$))?[`*"'“”「」\s]*/
const AFTER = /^[`*"'“”「」。.!！…\s]*$/

export function mayBecomeQuietReply(text: string): boolean {
  const said = text.trimStart().replace(BEFORE, '')
  const mark = said.slice(0, QUIET_REPLY.length).toUpperCase()
  return QUIET_REPLY.startsWith(mark) && AFTER.test(said.slice(QUIET_REPLY.length))
}

// With a word from the user in it, the turn is theirs too, and shows as any does.
export function heldReplies(items: ChatItem[]): Set<ChatItem> {
  const held = new Set<ChatItem>()
  let asked = items.length - 1
  while (asked >= 0 && items[asked].kind !== 'user') asked--
  if (asked < 0 || items[asked].steer || !mayEndQuietly(items[asked].text)) return held
  const turn = items.slice(asked + 1).filter((item: ChatItem) => item.stageId === items[asked].stageId)
  if (turn.some((item: ChatItem) => item.kind === 'turn')) return held
  for (const item of turn) {
    if (item.kind === 'assistant' && !item.quiet && mayBecomeQuietReply(item.text)) held.add(item)
  }
  return held
}
