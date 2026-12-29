import { describe, expect, it } from 'vitest'
import { ChatItem } from './chat'
import { chatItemKey } from './chat-merge'
import { documentCards, writtenDocuments } from './written-documents'

const call = (id: string, diffs: [string, string][], status = 'done') => ChatItem.parse({
  kind: 'tool', id, stageId: 's', revision: 1, at: 1, name: 'Write', title: id, input: null, status, output: null,
  diffs: diffs.map(([path, change]) => ({ path, change, patch: '' }))
})
const said = (id: string) => ChatItem.parse({ kind: 'user', id, stageId: 's', revision: 1, at: 1, text: 'go' })
const cards = (items: ChatItem[]) => Object.fromEntries(documentCards(items))

describe('the documents a conversation wrote', () => {
  it('lists the Markdown a finished call added or changed, once each', () => {
    const item = call('t', [['/p/a.md', 'add'], ['/p/B.MARKDOWN', 'update'], ['/p/a.md', 'update'], ['/p/c.ts', 'add'], ['/p/gone.md', 'delete']])
    expect(item.kind === 'tool' && writtenDocuments(item)).toEqual(['/p/a.md', '/p/B.MARKDOWN'])
    for (const status of ['running', 'failed', 'denied', 'interrupted']) {
      const other = call('t', [['/p/a.md', 'add']], status)
      expect(other.kind === 'tool' && writtenDocuments(other), status).toEqual([])
    }
  })

  it('offers each once a turn, under the last call that wrote it', () => {
    const first = call('1', [['/p/a.md', 'add']])
    const second = call('2', [['/p/b.md', 'add']])
    const third = call('3', [['/p/a.md', 'update']])
    const later = call('4', [['/p/a.md', 'update']])
    expect(cards([said('u1'), first, second, third, said('u2'), later])).toEqual({
      [chatItemKey(second)]: ['/p/b.md'], [chatItemKey(third)]: ['/p/a.md'], [chatItemKey(later)]: ['/p/a.md']
    })
  })
})
