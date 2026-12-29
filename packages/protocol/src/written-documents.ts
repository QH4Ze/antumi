import type { ChatItem } from './chat'
import { chatItemKey } from './chat-merge'

// The Markdown documents a conversation's calls wrote, which a phone may open (feature
// mobile-documents). Read from the calls' file changes, so no agent has to do anything for it.

export function isMarkdownDocument(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path)
}

type Call = Pick<Extract<ChatItem, { kind: 'tool' }>, 'status' | 'diffs'>

// Only of a call that is done: one refused or failed wrote nothing.
export function writtenDocuments(call: Call): string[] {
  if (call.status !== 'done') return []
  return [...new Set(call.diffs.filter((diff) => diff.change !== 'delete' && isMarkdownDocument(diff.path)).map((diff) => diff.path))]
}

// Which documents to offer under which call, by chatItemKey: each once a turn, under the last call
// that wrote it, however many times it was edited.
export function documentCards(items: readonly ChatItem[]): ReadonlyMap<string, readonly string[]> {
  const cards = new Map<string, string[]>()
  const turn = new Map<string, string>()
  const close = () => {
    for (const [path, key] of turn) cards.set(key, [...cards.get(key) ?? [], path])
    turn.clear()
  }
  for (const item of items) {
    if (item.kind === 'user') close()
    else if (item.kind === 'tool') for (const path of writtenDocuments(item)) turn.set(path, chatItemKey(item))
  }
  close()
  return cards
}
