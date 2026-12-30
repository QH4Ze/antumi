import type { ChatBlock } from './chat-state'

export type SentMessage = { key: string; text: string }

// Enough for the few lines a preview shows, whatever the length of the reply.
const EXCERPT_SOURCE = 600

export function plainLine(markdown: string): string {
  return markdown.slice(0, EXCERPT_SOURCE)
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/^\s*\|?[\s:|-]*-{3}[\s:|-]*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// How the agent answered a message, as plain text: the last it said before the user's next one.
export function replyExcerpt(blocks: readonly ChatBlock[], key: string, sent: readonly SentMessage[]): string {
  const start = blocks.findIndex((block) => block.key === key)
  if (start < 0) return ''
  const keys = new Set(sent.map((message) => message.key))
  let reply = ''
  for (const block of blocks.slice(start + 1)) {
    if (keys.has(block.key)) break
    if (block.kind === 'entry' && block.entry.kind === 'item' && block.entry.item.kind === 'assistant' && block.entry.item.text.trim()) reply = block.entry.item.text
  }
  return plainLine(reply)
}

// The message being read: the last to have reached the top of the view, or the last of all once the
// view is at the end, where a short exchange never gets that far.
export function messageInView(tops: readonly number[], view: { top: number; height: number; content: number }, slack: number): number {
  if (view.content - view.top - view.height < slack) return tops.length - 1
  return Math.max(0, tops.findLastIndex((top) => top <= view.top + slack))
}
