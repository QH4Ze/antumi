import { conversationFinished, type Conversation } from '@antumi/protocol'
import { useEffect, useMemo, useRef } from 'react'
import { entryKey, finalReplies, type TimelineEntry } from '../chat-state'
import { usePreferences } from '../preferences'
import { readAloud, stopReading, useReading } from './read-aloud-player'
import { useCanReadAloud } from './read-aloud-readiness'

// The answer the chat's latest turn ended with, and that turn.
export function latestReply(entries: readonly TimelineEntry[]): { key: string; text: string; stageId: string; turnId: string } | null {
  const at = entries.findLastIndex((entry) => entry.kind === 'item' && entry.item.kind === 'turn')
  const turn = entries[at]
  const reply = entries[at - 1]
  if (turn?.kind !== 'item' || reply?.kind !== 'item' || reply.item.kind !== 'assistant' || reply.item.quiet) return null
  const key = entryKey(reply)
  return finalReplies([reply, turn]).has(key) ? { key, text: reply.item.text, stageId: turn.item.stageId, turnId: turn.item.id } : null
}

// Reading aloud in an open chat: a reading ends when the chat is left or the user sends something
// (`lastSent`), and with it set to, a turn that ends while the chat is open is read. One already
// being read is not cut short for it.
export function useChatReading(conversation: Conversation, entries: readonly TimelineEntry[], lastSent: string | undefined, main: boolean): void {
  const { id } = conversation
  const prefs = usePreferences((state) => state.readAloud)
  const can = useCanReadAloud(prefs)
  const auto = can && prefs.auto && main
  useEffect(() => () => stopReading(id), [id])

  const sent = useRef({ id, lastSent })
  useEffect(() => {
    const before = sent.current
    sent.current = { id, lastSent }
    if (before.id === id && before.lastSent !== undefined && before.lastSent !== lastSent) stopReading(id)
  }, [id, lastSent])

  const latest = useMemo(() => auto ? latestReply(entries) : null, [auto, entries])
  const previous = useRef(conversation)
  // The turn core says is over: its last words may reach the chat a moment later.
  const over = useRef<{ stageId: string; id: string } | null>(null)
  useEffect(() => {
    const before = previous.current
    previous.current = conversation
    if (before.id !== id) over.current = null
    else if (before !== conversation && conversationFinished(before, conversation)) over.current = conversation.lastTurn ?? null
    if (!auto) over.current = null
    const turn = over.current
    if (!turn || !latest || latest.turnId !== turn.id || latest.stageId !== turn.stageId) return
    over.current = null
    if (!useReading.getState().reading) void readAloud({ key: latest.key, conversationId: id, markdown: latest.text })
  }, [conversation, id, auto, latest])
}
