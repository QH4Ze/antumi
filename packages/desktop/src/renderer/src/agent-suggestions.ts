import { useMemo } from 'react'
import type { Conversation, Routine, Task, TodoGroup } from '@antumi/protocol'
import { useAllTodos, useTodosShown } from './conversation-todos'
import { useCore } from './core-store'
import { overviewTodos, type TodoEntry } from './overview-todos'

// What each saved agent's patrols noted for the user and nobody has done, by agent: the entries
// the overview has of them, one for each patrol.
export function patrolSuggestions(
  todos: Readonly<Record<string, readonly TodoGroup[]>>,
  conversations: Readonly<Record<string, Conversation>>,
  tasks: Readonly<Record<string, Task>>,
  routines: readonly Routine[],
  now: number
): ReadonlyMap<string, readonly TodoEntry[]> {
  const patrols = new Map(routines.flatMap((routine) => routine.patrol && routine.target.kind === 'profile' ? [[routine.id, routine.target.profileId] as const] : []))
  // A run that goes on in the home or a conversation reused leaves its to-dos beside others there.
  const theirs = Object.fromEntries(Object.entries(todos).flatMap(([id, groups]) => {
    if (patrols.has(conversations[id]?.routineId ?? '')) return [[id, groups]]
    const noted = groups.flatMap((group) => {
      const items = group.items.filter((item) => item.run && patrols.has(item.run.routineId))
      return items.length > 0 ? [{ ...group, items }] : []
    })
    return noted.length > 0 ? [[id, noted]] : []
  }))
  const titles = new Map(routines.map((routine) => [routine.id, routine.title]))
  const { entries } = overviewTodos(theirs, conversations, tasks, now, false, new Set(), titles)
  return Map.groupBy(entries, (entry) => patrols.get(conversations[entry.conversationId]?.routineId ?? entry.lines[0]?.item.run?.routineId ?? '') ?? '')
}

export const suggestionCount = (entries: readonly TodoEntry[] = []): number => entries.reduce((sum, entry) => sum + entry.lines.length, 0)

export function usePatrolSuggestions(now: number): ReadonlyMap<string, readonly TodoEntry[]> {
  const shown = useTodosShown()
  const todos = useAllTodos()
  const conversations = useCore((s) => s.conversations)
  const tasks = useCore((s) => s.tasks)
  const routines = useCore((s) => s.routines)
  return useMemo(() => shown ? patrolSuggestions(todos, conversations, tasks, routines, now) : new Map(), [shown, todos, conversations, tasks, routines, now])
}
