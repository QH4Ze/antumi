import { flagOf, numberOf, recordOrNull, recordsOf, textOf, textOrNull } from '../link/json'
import type { JsonRecord, JsonValue } from '../link/json'
import { ago } from './conversation'
import { say } from './words'

// What a saved agent remembers (protocol's agent-memory.ts and agent-memory-list.ts), as its page
// on the phone lists it: what waits for the user first, then what is in use by where it applies.

export interface Memory {
  id: string
  // The project it applies in, as a path on the computer; null for everywhere.
  project: string | null
  text: string
  // agent, user, caller or review
  origin: string
  // Not in use until the user accepts it.
  pending: boolean
  // The entry in use that accepting this one does away with; null for none.
  replaces: string | null
  // The user's own words it was drawn from; null for none.
  quote: string | null
  updatedAt: number
}

export interface MemoryList {
  memories: Memory[]
  // Off, its entries stay and no run reads or writes them.
  enabled: boolean
}

export interface MemorySection {
  key: string
  title: string
  note: string
  memories: Memory[]
}

// The most the entries in use hold, everywhere and in each project.
const EVERYWHERE_CHARS = 2000
const PROJECT_CHARS = 3000

function memoryOf(record: JsonRecord): Memory | null {
  const id = textOrNull(record['id'])
  const text = textOrNull(record['text'])
  if (id === null || text === null) return null
  return {
    id: id, project: textOrNull(record['project']), text: text, origin: textOf(record['origin'], 'agent'),
    // One in a state a newer computer adds reads as not in use, as protocol has it.
    pending: record['status'] !== 'active', replaces: textOrNull(record['replaces']), quote: textOrNull(record['quote']), updatedAt: numberOf(record['updatedAt'], 0)
  }
}

export function parseMemoryList(value: JsonValue | undefined): MemoryList | null {
  const record = recordOrNull(value)
  if (record === null || !Array.isArray(record['memories'])) return null
  const memories: Memory[] = []
  for (const each of recordsOf(record['memories'])) {
    const memory = memoryOf(each)
    if (memory !== null) memories.push(memory)
  }
  return { memories: memories, enabled: flagOf(record['enabled']) }
}

// How many entries of each agent's wait for the user; an agent with none is left out.
export function parsePendingCounts(value: JsonValue | undefined): Map<string, number> | null {
  const record = recordOrNull(value)
  const counts = record === null ? null : recordOrNull(record['counts'])
  if (counts === null) return null
  const out = new Map<string, number>()
  for (const id of Object.keys(counts)) {
    const count = numberOf(counts[id], 0)
    if (count > 0) out.set(id, count)
  }
  return out
}

function folders(project: string): string[] {
  return project.split(/[\\/]/).filter((part: string) => part.length > 0)
}

// The names the projects go by where they are listed together: each by its folder, and those whose
// folders share a name with as many of the folders above as tell them apart.
export function projectNames(memories: Memory[]): Map<string, string> {
  const names = new Map<string, string>()
  const settle = (projects: string[], depth: number): void => {
    const named = new Map<string, string[]>()
    for (const project of projects) {
      const joined = folders(project).slice(-depth).join(project.indexOf('/') >= 0 ? '/' : '\\')
      const name = joined.length > 0 ? joined : project
      named.set(name, (named.get(name) ?? []).concat([project]))
    }
    named.forEach((same: string[], name: string) => {
      if (same.length === 1 || same.every((project: string) => folders(project).length <= depth)) {
        for (const project of same) names.set(project, name)
      } else {
        settle(same, depth + 1)
      }
    })
  }
  const projects = new Set<string>()
  for (const memory of memories) {
    if (memory.project !== null) projects.add(memory.project)
  }
  settle(Array.from(projects), 1)
  return names
}

export function memorySections(memories: Memory[]): MemorySection[] {
  const names = projectNames(memories)
  const sections: MemorySection[] = []
  const pending = memories.filter((memory: Memory) => memory.pending)
  if (pending.length > 0) sections.push({ key: 'pending', title: say('memory_pending'), note: say('memory_pending_hint'), memories: pending })
  const active = memories.filter((memory: Memory) => !memory.pending)
  const places: Array<string | null> = [null]
  for (const memory of active) {
    if (memory.project !== null && places.indexOf(memory.project) < 0) places.push(memory.project)
  }
  for (const place of places) {
    const own = active.filter((memory: Memory) => memory.project === place)
    if (own.length === 0) continue
    let used = 0
    for (const memory of own) used += memory.text.length
    sections.push({
      key: `in:${place ?? ''}`, title: place === null ? say('memory_everywhere') : names.get(place) ?? place,
      note: say('memory_used', used, place === null ? EVERYWHERE_CHARS : PROJECT_CHARS), memories: own
    })
  }
  return sections
}

function originName(origin: string): string {
  if (origin === 'user') return say('memory_origin_user')
  if (origin === 'caller') return say('memory_origin_caller')
  return origin === 'review' ? say('memory_origin_review') : say('memory_origin_agent')
}

// Under an entry's words: where one that waits applies, who wrote it and when.
export function memoryMeta(memories: Memory[], memory: Memory, now: number): string {
  const said = `${originName(memory.origin)} · ${ago(memory.updatedAt, now)}`
  if (!memory.pending) return said
  const place = memory.project === null ? say('memory_everywhere') : projectNames(memories).get(memory.project) ?? memory.project
  return `${place} · ${said}`
}

// What accepting a waiting entry does away with, which the user reads before they do; '' for none.
export function replacesText(memories: Memory[], memory: Memory): string {
  if (!memory.pending || memory.replaces === null) return ''
  const replaced = memories.find((each: Memory) => each.id === memory.replaces && each.id !== memory.id)
  return replaced === undefined ? '' : say('memory_replaces', replaced.text)
}
