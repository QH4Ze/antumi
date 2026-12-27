import { memoryCapacity, memoryUse, type AgentMemory } from './agent-memory'

// An agent's entries as a person looks through them, on the computer and on a phone; core keeps
// them and every rule of them.

const folders = (project: string) => project.split(/[\\/]/).filter(Boolean)

// A project is named by its folder; its path is a hover away.
export function memoryProjectName(project: string): string {
  return folders(project).at(-1) ?? project
}

// The names an agent's projects go by where they are listed together: each by its folder, and
// those whose folders share a name with as many of the folders above as tell them apart.
export function memoryProjectNames(memories: readonly Pick<AgentMemory, 'project'>[]): (project: string) => string {
  const names = new Map<string, string>()
  const settle = (projects: readonly string[], depth: number): void => {
    const named = new Map<string, string[]>()
    for (const project of projects) {
      const name = folders(project).slice(-depth).join(project.includes('/') ? '/' : '\\') || project
      named.set(name, [...(named.get(name) ?? []), project])
    }
    for (const [name, same] of named) {
      // Told apart, or with no folder left above to tell them apart by.
      if (same.length === 1 || same.every((project) => folders(project).length <= depth)) for (const project of same) names.set(project, name)
      else settle(same, depth + 1)
    }
  }
  settle([...new Set(memories.flatMap((memory) => memory.project ?? []))], 1)
  return (project) => names.get(project) ?? memoryProjectName(project)
}

export type MemoryGroup = { project: string | null; memories: AgentMemory[]; used: number; capacity: number }

// The entries in use by where they apply, in the order an agent is given them: what applies
// everywhere, then each project in the order it first got an entry.
export function memoryGroups(memories: readonly AgentMemory[]): MemoryGroup[] {
  const active = memories.filter((memory) => memory.status === 'active')
  const projects = [...new Set(active.flatMap((memory) => memory.project ?? []))]
  return [null, ...projects].flatMap((project) => {
    const own = active.filter((memory) => memory.project === project)
    return own.length > 0 ? [{ project, memories: own, used: memoryUse(memories, project), capacity: memoryCapacity(project) }] : []
  })
}

// The entry a waiting one takes the place of when the user accepts it, as core finds it then:
// null for one written to replace nothing, and once the entry it names is gone.
export function memoryReplaced(memories: readonly AgentMemory[], memory: AgentMemory): AgentMemory | null {
  if (memory.status !== 'pending' || !memory.replaces) return null
  return memories.find((each) => each.id === memory.replaces && each.id !== memory.id) ?? null
}

// The list once core has put a waiting entry to use: the entry as it now reads, without the one
// it took the place of.
export function withAccepted(memories: readonly AgentMemory[], waiting: AgentMemory, accepted: AgentMemory): AgentMemory[] {
  const replaced = memoryReplaced(memories, waiting)
  return memories.filter((each) => each.id !== replaced?.id).map((each) => (each.id === accepted.id ? accepted : each))
}
