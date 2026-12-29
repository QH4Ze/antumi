import { chatItemKey } from './chat'
import type { ChatItem, ToolCall } from './chat'
import { isSubagent } from './chat-text'
import { previewPages } from './preview'
import { documentCards } from './written-documents'
import { heldReplies } from './quiet-turn'

// The chat as rows to draw, as the Android chat screen's rowsOf: runs of tool calls become one,
// each turn opens with the agent's name, a working line closes it while the agent is at it.
export interface ChatRow {
  key: string
  // item, tools, previews, turn or working
  kind: string
  item: ChatItem | null
  tools: ToolCall[]
  // The Markdown documents offered under a call that wrote them.
  documents?: string[]
  // Changes whenever what the row shows does, so a list redraws it.
  version: string
}

function solo(tool: ToolCall): boolean {
  return tool.diffs.length > 0 || isSubagent(tool.name) || tool.images.length > 0
}

// previews: the computer lets a phone open what show_preview showed (mobile-previews), so such a call
// is a row of its own rather than one of a run. documents: it gives the Markdown calls wrote
// (mobile-documents).
export function chatRows(items: ChatItem[], working: boolean, docked: ChatItem | null, previews: boolean = false, documents: boolean = false): ChatRow[] {
  const rows: ChatRow[] = []
  const cards = documents ? documentCards(items) : new Map<string, string[]>()
  let afterUser = true
  let lastSolo = true
  const held = heldReplies(items)
  for (const item of items) {
    // The open request is answered in the dock; the stream keeps it once it is answered. A reply that
    // may yet be only the mark for nothing to say waits until it is known.
    if (item.kind === 'state' || item === docked || held.has(item)) continue
    if (item.kind === 'user') {
      afterUser = true
      rows.push({ key: chatItemKey(item), kind: 'item', item: item, tools: [], version: `${item.revision}:${item.text.length}` })
      continue
    }
    if (afterUser) {
      rows.push({ key: `turn:${chatItemKey(item)}`, kind: 'turn', item: null, tools: [], version: '' })
      afterUser = false
    }
    const last = rows.length > 0 ? rows[rows.length - 1] : null
    const tool = item.tool
    if (tool !== null) {
      if (previews && previewPages(tool).length > 0) {
        rows.push({ key: `previews:${chatItemKey(item)}`, kind: 'previews', item: item, tools: [tool], version: `${item.revision}:${tool.status}` })
        continue
      }
      const alone = solo(tool)
      if (last !== null && last.kind === 'tools' && !lastSolo && !alone) {
        last.tools.push(tool)
        last.version = `${last.version}|${item.revision}:${tool.status}`
      } else {
        const written = cards.get(chatItemKey(item))
        // A later edit takes the card away from here, so the version says which it holds.
        const version = written === undefined ? `${item.revision}:${tool.status}` : `${item.revision}:${tool.status}:${written.join('|')}`
        rows.push({ key: `tools:${chatItemKey(item)}`, kind: 'tools', item: item, tools: [tool], documents: written, version: version })
        lastSolo = alone
      }
      continue
    }
    rows.push({ key: chatItemKey(item), kind: 'item', item: item, tools: [], version: `${item.revision}:${item.text.length}` })
  }
  if (working) {
    if (afterUser) rows.push({ key: 'turn:working', kind: 'turn', item: null, tools: [], version: '' })
    rows.push({ key: 'working', kind: 'working', item: null, tools: [], version: '' })
  }
  return rows
}
