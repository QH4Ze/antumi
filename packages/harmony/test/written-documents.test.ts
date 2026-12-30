import { describe, expect, it } from 'vitest'
import { ChatItem as ProtocolChatItem, documentCards as protocolCards } from '@antumi/protocol'
import { parseChatItems } from '../entry/src/main/ets/model/chat'
import { documentCards } from '../entry/src/main/ets/model/written-documents'

const call = (id: string, diffs: [string, string][], status = 'done') => ({
  kind: 'tool', id, stageId: 's', revision: 1, at: 1, name: 'Write', title: id, input: null, status, output: null,
  diffs: diffs.map(([path, change]) => ({ path, change, patch: '' }))
})
const said = (id: string) => ({ kind: 'user', id, stageId: 's', revision: 1, at: 1, text: 'go' })

describe('the documents a conversation wrote, on HarmonyOS', () => {
  it('is what protocol says', () => {
    const raw = [
      said('u1'), call('1', [['/p/a.md', 'add'], ['/p/c.ts', 'add']]), call('2', [['/p/B.MARKDOWN', 'update'], ['/p/gone.md', 'delete']]),
      call('3', [['/p/a.md', 'update'], ['/p/a.md', 'update']]), call('4', [['/p/d.md', 'add']], 'failed'), call('5', [['/p/e.md', 'add']], 'running'),
      said('u2'), call('6', [['/p/a.md', 'update']])
    ]
    const ours = Object.fromEntries(documentCards(parseChatItems(raw)))
    expect(ours).toEqual(Object.fromEntries(protocolCards(raw.map((each) => ProtocolChatItem.parse(each)))))
    expect(Object.values(ours)).toEqual([['/p/a.md'], ['/p/B.MARKDOWN'], ['/p/a.md']])
  })
})
