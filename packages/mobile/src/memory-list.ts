import { memoryGroups, memoryProjectNames, memoryReplaced, withAccepted, type AgentMemory } from '@antumi/protocol'
import { ago, strings, t } from './i18n'
import type { AgentMemoryList } from './session'

// A saved agent's memory as its page on the phone lists it: what waits for the user first, then
// what is in use by where it applies, each with how full it is. The rules are protocol's.

export type MemorySection = { key: string; title: string; note: string; memories: AgentMemory[] }

export function memorySections(memories: readonly AgentMemory[]): MemorySection[] {
  const named = memoryProjectNames(memories)
  const pending = memories.filter((memory) => memory.status === 'pending')
  return [
    ...(pending.length ? [{ key: 'pending', title: t('memoryPending'), note: t('memoryPendingHint'), memories: pending }] : []),
    ...memoryGroups(memories).map((group) => ({
      key: `in:${group.project ?? ''}`, title: group.project === null ? t('memoryEverywhere') : named(group.project),
      note: t('memoryUsed', { used: group.used, limit: group.capacity }), memories: group.memories
    }))
  ]
}

// Under an entry's words: where one that waits applies, who wrote it and when.
export function memoryMeta(memories: readonly AgentMemory[], memory: AgentMemory, now = Date.now()): string {
  const place = memory.status !== 'pending' ? null : memory.project === null ? t('memoryEverywhere') : memoryProjectNames(memories)(memory.project)
  return [place, strings.memoryOrigins[memory.origin], ago(memory.updatedAt, now)].filter(Boolean).join(' · ')
}

// What accepting a waiting entry does away with, which the user reads before they do.
export function replacesText(memories: readonly AgentMemory[], memory: AgentMemory): string | null {
  const replaced = memoryReplaced(memories, memory)
  return replaced ? t('memoryReplaces', { text: replaced.text }) : null
}

export function afterAccept(list: AgentMemoryList, waiting: AgentMemory, accepted: AgentMemory): AgentMemoryList {
  return { ...list, memories: withAccepted(list.memories, waiting, accepted) }
}

export function afterRemove(list: AgentMemoryList, id: string): AgentMemoryList {
  return { ...list, memories: list.memories.filter((memory) => memory.id !== id) }
}
