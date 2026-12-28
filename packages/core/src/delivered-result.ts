import { clip } from './chat-items'

// How much of a member's or delegated work's result a single delivery carries.
export const DELIVERED_RESULT_LIMIT = 20_000

// A finished work's result as its caller receives it. When it is cut, the note says how much
// there was and which of the caller's own tools returns it whole. Not the conversation's id:
// history_read does not serve members' conversations and would call it deleted.
export function deliveredResult(result: string | null, tool: string): string | null {
  return result === null ? null : clip(result, DELIVERED_RESULT_LIMIT, `完整结果用 ${tool} 查看`)
}
