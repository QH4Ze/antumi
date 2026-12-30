import { isLocked, type ChatItem, type Conversation } from '@antumi/protocol'
import { quickApproval, type ActionableItem } from './attention'
import type { HostRow, OverviewRow } from './overview'
import { popupKind } from './request-popup'
import { plainLine } from './sent-messages'

export type StreamSection = 'mine' | 'unread'

// What a row lets the user do where it stands. look: only the chat itself has the answer, or room
// for it. page: what failed has no chat, only a line on the routines' or schedules' page.
export type RowOffer = 'approve' | 'question' | 'plan' | 'look' | 'reply' | 'retry' | 'review' | 'page' | 'read'

export function itemOffer(item: ActionableItem): RowOffer {
  if (item.primaryReason === 'review') return 'review'
  if (item.primaryReason === 'crashed') return item.conversationId ? 'retry' : 'look'
  if (!item.conversationId) return 'look'
  const { request } = item
  if (!request) return item.primaryReason === 'reply' ? 'reply' : 'look'
  if (request.kind === 'question') return 'question'
  if (quickApproval(request)) return 'approve'
  return popupKind(request) === 'plan' ? 'plan' : 'look'
}

export function rowOffer(row: OverviewRow, section: StreamSection): RowOffer {
  if (section === 'unread') return 'read'
  if (row.failed || !row.attention) return 'page'
  return itemOffer(row.attention)
}

// The chat a row is about: the one that waits, where a task has several.
export const rowChat = (row: OverviewRow): string | null => row.attention?.conversationId ?? row.conversationId ?? null

// The last the agent said, as plain text, of what of the chat is loaded.
export function lastSaid(items: readonly ChatItem[]): string {
  const said = items.findLast((item) => item.kind === 'assistant' && !item.quiet && item.text.trim() !== '')
  return said?.kind === 'assistant' ? plainLine(said.text) : ''
}

// Whether a message to it can be written outside its chat: none that only its caller, or nobody,
// speaks in, and none still waiting for its first message or the issue it starts from.
export function takesReply(conversation: Conversation, features: readonly string[]): boolean {
  return features.includes('deferred-conversation-start') && !isLocked(conversation) && !conversation.preparing && conversation.archivedAt == null
    && !conversation.parentConversationId && !conversation.squadRunId
}

// The chats waiting on the user besides the one open, and the one to go to from it: the next in the
// list, round again from its end. What waits to be looked over is answered on its task's page.
export function nextWaiting(rows: readonly HostRow[], current: string | null): { id: string | null; count: number } {
  const waiting = [...new Set(rows.flatMap((row) => {
    const items = [...(row.attention ? [row.attention] : []), ...(row.members ?? [])]
    return items.flatMap((item) => item.primaryReason !== 'review' && item.conversationId ? [item.conversationId] : [])
  }))]
  const at = current === null ? -1 : waiting.indexOf(current)
  const others = waiting.filter((id) => id !== current)
  return { id: waiting.slice(at + 1).find((id) => id !== current) ?? others[0] ?? null, count: others.length }
}

// A row the user answered here: kept as it was while the answer is on its way, then said to be done,
// then folding away. gone: folded, though the data still has it as it was.
export type AnsweredRow = {
  row: HostRow
  section: StreamSection
  // Where it stood, to stay there once the data has moved it on.
  index: number
  mark: string
  phase: 'sending' | 'done' | 'leaving' | 'gone'
  text: string
}
export type AnsweredRows = ReadonlyMap<string, AnsweredRow>
export type StreamRow = { row: HostRow; answered: AnsweredRow | null }

// What a row asks, to tell it from what the same chat asks next.
export function rowMark(row: OverviewRow): string {
  const { attention } = row
  return JSON.stringify([row.failed ?? false, attention?.conversationId ?? null, attention?.primaryReason ?? null, attention?.request?.requestId ?? null, row.members?.map((member) => member.request?.requestId ?? null) ?? null])
}

export const rowId = (row: HostRow): string => `${row.host} ${row.key}`

export function streamRows(rows: readonly HostRow[], answered: AnsweredRows, section: StreamSection): StreamRow[] {
  const shown = rows.flatMap((row): StreamRow[] => {
    const own = answered.get(rowId(row))
    if (!own) return [{ row, answered: null }]
    // One folded away comes back once it asks something else.
    if (own.phase === 'gone') return own.section === section && own.mark === rowMark(row) ? [] : [{ row, answered: null }]
    // Until it has left where it was answered it stands there only.
    return own.section === section ? [{ row: own.row, answered: own }] : []
  })
  const here = new Set(shown.map(({ row }) => rowId(row)))
  const kept = [...answered.values()].filter((own) => own.section === section && own.phase !== 'gone' && !here.has(rowId(own.row))).sort((a, b) => a.index - b.index)
  for (const own of kept) shown.splice(Math.min(own.index, shown.length), 0, { row: own.row, answered: own })
  return shown
}
