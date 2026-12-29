import { chatItemKey } from './chat'
import type { ChatItem, ToolCall } from './chat'
import { isMarkdownDocument } from './document-layout'

// protocol's written-documents.ts, without zod: the Markdown documents a conversation's calls wrote,
// which the chat offers to open (mobile-documents).

export function writtenDocuments(tool: ToolCall): string[] {
  if (tool.status !== 'done') return []
  const paths: string[] = []
  for (const diff of tool.diffs) {
    if (diff.change !== 'delete' && isMarkdownDocument(diff.path) && paths.indexOf(diff.path) < 0) paths.push(diff.path)
  }
  return paths
}

// Which documents to offer under which call, by chatItemKey: each once a turn, under the last call
// that wrote it, however many times it was edited.
export function documentCards(items: ChatItem[]): Map<string, string[]> {
  const cards = new Map<string, string[]>()
  const turn = new Map<string, string>()
  const close = (): void => {
    turn.forEach((key: string, path: string) => {
      const under = cards.get(key)
      if (under === undefined) cards.set(key, [path])
      else under.push(path)
    })
    turn.clear()
  }
  for (const item of items) {
    const tool = item.tool
    if (item.kind === 'user') close()
    else if (tool !== null) {
      for (const path of writtenDocuments(tool)) turn.set(path, chatItemKey(item))
    }
  }
  close()
  return cards
}
