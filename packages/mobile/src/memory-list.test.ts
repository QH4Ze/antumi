import { describe, expect, it } from 'vitest'
import { AgentMemory, MAX_EVERYWHERE_MEMORY_CHARS, MAX_PROJECT_MEMORY_CHARS } from '@antumi/protocol'
import { ago, fill, strings } from './i18n'
import { afterAccept, afterRemove, memoryMeta, memorySections, replacesText } from './memory-list'

const memory = (id: string, changes: Partial<AgentMemory> = {}) => AgentMemory.parse({ id, profileId: 'p', project: null, text: `words ${id}`, origin: 'agent', status: 'active', source: null, createdAt: 1, updatedAt: 1, ...changes })
const used = memory('used')
const own = memory('own', { project: '/work/app', origin: 'user' })
const waits = memory('waits', { status: 'pending', project: '/work/app', replaces: 'own', origin: 'review', quote: 'use tabs' })
const all = [used, own, waits]

describe('an agent’s memory on the phone', () => {
  it('lists what waits first, then what is in use by where it applies, with how full that is', () => {
    expect(memorySections(all).map(({ title, note, memories }) => [title, note, memories.map((each) => each.id)])).toEqual([
      [strings.memoryPending, strings.memoryPendingHint, ['waits']],
      [strings.memoryEverywhere, fill(strings.memoryUsed, { used: used.text.length, limit: MAX_EVERYWHERE_MEMORY_CHARS }), ['used']],
      ['app', fill(strings.memoryUsed, { used: own.text.length, limit: MAX_PROJECT_MEMORY_CHARS }), ['own']]
    ])
    expect(memorySections([])).toEqual([])
  })

  it('says where a waiting entry applies, who wrote each and what accepting one does away with', () => {
    expect(memoryMeta(all, waits, 1)).toBe(['app', strings.memoryOrigins.review, ago(1, 1)].join(' · '))
    expect(memoryMeta(all, own, 1)).toBe([strings.memoryOrigins.user, ago(1, 1)].join(' · '))
    expect(replacesText(all, waits)).toBe(fill(strings.memoryReplaces, { text: own.text }))
    expect(replacesText([used, waits], waits)).toBeNull()
  })

  it('reads as core leaves it once one is accepted or deleted', () => {
    const list = { memories: all, enabled: true }
    expect(afterAccept(list, waits, { ...waits, status: 'active' }).memories.map((each) => [each.id, each.status])).toEqual([['used', 'active'], ['waits', 'active']])
    expect(afterRemove(list, 'own').memories.map((each) => each.id)).toEqual(['used', 'waits'])
  })
})
