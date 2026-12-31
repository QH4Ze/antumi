import { describe, expect, it } from 'vitest'
import { AgentCall, type ChatItem } from '@antumi/protocol'
import { chatBlocks, type ChatBlock } from './chat-state'
import { agentResultCallIds } from './delegation-delivery'
import { visibleAgentCalls, withDelegations } from './delegation-timeline'

const call = AgentCall.parse({ result: null, error: null, delivered: false,
  id: '11111111-1111-4111-8111-111111111111', parentId: '22222222-2222-4222-8222-222222222222', conversationId: '33333333-3333-4333-8333-333333333333',
  profile: { id: '44444444-4444-4444-8444-444444444444', name: '审查员', agent: 'codex', archivedAt: null, createdAt: 0, updatedAt: 0 },
  instruction: 'Review the change', ref: 'review', permissionMode: 'readOnly', readOnly: true, state: 'queued', createdAt: 15, updatedAt: 15
})
const base = { stageId: 'stage', revision: 1 }
const user = (id: string, at: number): ChatItem => ({ ...base, kind: 'user', id, at, text: 'work', images: [] })
const reply = (id: string, at: number): ChatItem => ({ ...base, kind: 'assistant', id, at, text: 'answer', streaming: false })
const dispatch = (output: string | null = null): Extract<ChatItem, { kind: 'tool' }> => ({ ...base, kind: 'tool', id: 'dispatch', at: 10, name: 'mcp__antumi__antumi_agent_dispatch', title: 'Delegate', input: JSON.stringify({ ref: 'review' }), output, status: 'done', diffs: [] })
const grouped = (items: ChatItem[], foldTurns = true) => chatBlocks(items.map((item) => ({ kind: 'item' as const, item })), { foldTurns })
const cards = (blocks: ChatBlock[]) => blocks.filter((block) => block.kind === 'delegation')
const itemsIn = (block: ChatBlock): ChatItem[] => block.kind === 'entry' ? (block.entry.kind === 'item' ? [block.entry.item] : []) : block.kind === 'fold' ? block.blocks.flatMap(itemsIn) : 'tools' in block ? [...block.tools] : []

describe('delegation placement', () => {
  it.each([true, false])('requests older details only where the page needs them (partial=%s)', (partial) => {
    const old = { ...call, createdAt: 1 }
    const unrelated = { ...old, id: crypto.randomUUID(), ref: 'other' }
    for (const item of [dispatch(), user(`u:agent-result:${call.id}`, 10), user(`u:agent-question:${call.id}#1`, 10)]) {
      expect(visibleAgentCalls([item], [old, unrelated], partial)).toEqual(partial ? [old.id] : [old.id, unrelated.id])
    }
  })

  it('starts a stage cut short at its first message, not at the state it keeps from its start', () => {
    const state: ChatItem = { ...base, kind: 'state', id: 'state', at: 0, model: null, permissionMode: null, permissionModes: [], models: [], commands: [], effort: null, context: null, todos: [], activity: null, turnUsage: null, queued: null, queue: [], steerable: false }
    expect(visibleAgentCalls([state, user('u', 10)], [{ ...call, createdAt: 1 }], true)).toEqual([])
  })

  it('keeps the card outside folded work and before the answer, with a stable key as state changes', () => {
    const blocks = grouped([user('u', 0), dispatch(), reply('answer', 20), { ...base, kind: 'turn', id: 'end', at: 25, state: 'completed', error: null, durationMs: 25 }])
    for (const state of ['queued', 'running', 'completed'] as const) {
      const shown = withDelegations(blocks, [{ ...call, state }], false)
      const index = shown.findIndex((block) => block.kind === 'delegation')
      expect(shown[index - 1]?.kind).toBe('fold')
      expect(shown[index + 1]).toMatchObject({ kind: 'entry', entry: { item: { id: 'answer' } } })
      expect(cards(shown)).toEqual([{ kind: 'delegation', key: `delegation:${call.id}`, calls: [{ ...call, state }] }])
    }
  })

  it('reads each dispatch input once when placing calls that went out together', () => {
    let reads = 0
    const calls = Array.from({ length: 24 }, (_, i) => ({ ...call, id: crypto.randomUUID(), ref: `work-${i}`, createdAt: i + 10 }))
    // Older than the page, so the calls need a matching ref to be shown.
    const blocks = grouped(calls.map((each) => ({
      ...dispatch(), id: each.id, at: 50,
      get input() {
        reads++
        return JSON.stringify({ ref: each.ref })
      }
    })))
    reads = 0
    const shown = withDelegations(blocks, calls, true)
    expect(reads).toBeLessThanOrEqual(calls.length)
    expect(cards(shown)).toEqual([{ kind: 'delegation', key: `delegation:${calls[0]?.id}`, calls }])
  })

  it('prefers the first output naming the call over later retries and matching refs', () => {
    const first = { ...dispatch(call.id), input: '{' }
    const blocks = grouped([first, reply('a', 12), { ...dispatch(call.id), id: 'retry' }, reply('b', 20), dispatch()])
    expect(withDelegations(blocks, [call], false)[1]).toMatchObject({ kind: 'delegation', calls: [call] })
  })

  it('uses the last block at the closest preceding time for manual calls even out of order', () => {
    const blocks = grouped([reply('a', 20), reply('b', 40), reply('c', 20), reply('d', 10)])
    const early = { ...call, createdAt: 25 }
    const late = { ...call, id: crypto.randomUUID(), createdAt: 45 }
    const shown = withDelegations(blocks, [late, early], false)
    expect(shown[2]).toMatchObject({ kind: 'delegation', calls: [late] })
    expect(shown[4]).toMatchObject({ kind: 'delegation', calls: [early] })
  })

  it('places manual work after the preceding turn, before its later delivery', () => {
    const blocks = grouped([reply('a', 20), user(`u:agent-result:${call.id}`, 50), reply('b', 60)])
    const shown = withDelegations(blocks, [{ ...call, createdAt: 30 }], false)
    expect(shown.map((block) => block.kind)).toEqual(['entry', 'delegation', 'entry', 'entry'])
  })

  it('only adds older cards to a partial history when their delivery is visible, then moves them to their dispatch', () => {
    const tail = grouped([user(`u:agent-result:${call.id}`, 50), reply('b', 60)])
    expect(cards(withDelegations(tail, [call, { ...call, id: '55555555-5555-4555-8555-555555555555' }], true))).toHaveLength(1)
    // Results that came back together share one delivery.
    const other = { ...call, id: '55555555-5555-4555-8555-555555555555' }
    const together = grouped([user(`u:agent-result:${call.id},${other.id}`, 50), reply('b', 60)])
    expect(agentResultCallIds({ kind: 'user', id: `u:agent-result:${call.id},${other.id}` })).toEqual([call.id, other.id])
    expect(cards(withDelegations(together, [call, other], true))).toHaveLength(1)
    expect(cards(withDelegations(together, [call, other], true))[0]).toMatchObject({ calls: [call, other] })
    const full = grouped([user('u', 0), dispatch(JSON.stringify(call)), ...tail.flatMap((block) => block.kind === 'entry' && block.entry.kind === 'item' ? [block.entry.item] : [])])
    const shown = withDelegations(full, [call], false)
    expect(cards(shown)).toHaveLength(1)
    expect(shown[shown.findIndex((block) => block.kind === 'delegation') - 1]?.kind).toBe('tools')
  })

  it('places the card at the dispatch that went through, not an earlier refused one with the same ref', () => {
    const refused = { ...dispatch('此会话不能调用这个智能体'), id: 'refused', status: 'failed' as const }
    const blocks = grouped([user('u1', 0), refused, reply('a', 5), user('u2', 8), dispatch(), reply('b', 20)], false)
    const shown = withDelegations(blocks, [call], false)
    const index = shown.findIndex((block) => block.kind === 'delegation')
    expect(shown.slice(0, index).some((block) => itemsIn(block).some((item) => item.id === 'u2'))).toBe(true)
  })

  it('keeps concurrent calls in creation order and matches a returned id when tool input is absent', () => {
    const other = { ...call, id: '55555555-5555-4555-8555-555555555555', ref: null, createdAt: 16 }
    const tool = dispatch(other.id)
    const blocks = grouped([user('u', 0), { ...tool, kind: 'tool', input: null }, reply('a', 20)])
    const shown = withDelegations(blocks, [other, call], false)
    expect(cards(shown).flatMap((block) => block.calls.map((each) => each.id))).toEqual([call.id, other.id])
    // Dispatched in the same turn, they are one fan-out, not a card each.
    expect(cards(shown)).toHaveLength(1)
    expect(cards(withDelegations([], [call], false))).toHaveLength(1)
    expect(cards(withDelegations([], [call], true))).toHaveLength(0)
  })
})
