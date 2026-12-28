import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './sqlite-database'
import {
  MAX_PATROL_TODOS, MAX_TODO_GROUPS, MAX_TODO_ITEMS, refusedTodo, sameTodoMatter, TODO_REMOVED_MS, TodoList, todoGroupDone, todoMatterKey,
  type RpcParsedParams, type RpcResult, type TodoBatchFailure, type TodoBatchTarget, type TodoGroup, type TodoItem
} from '@antumi/protocol'
import { Rejection } from './rejection'

type AddParams = Omit<RpcParsedParams<'todos.add'>, 'id'>
type Draft = AddParams['items'][number]
// The run of a routine an agent writes in; id null where it cannot be told which.
export type TodoRun = { id: string | null; routineId: string; patrol: boolean }

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const applyDone = (item: TodoItem, done: boolean, at: number, byAgent = false): TodoItem => ({
  ...item,
  done,
  doneAt: done ? (item.done ? item.doneAt : at) : null,
  doneBy: done ? (item.done ? item.doneBy : byAgent ? 'agent' : undefined) : undefined
})

// Each conversation's to-dos, as one list of groups. Every change goes through `changed`, which
// tells the clients; a conversation that goes takes its list with it (drop).
export class TodoStore {
  private readonly db: DatabaseSync
  constructor(file: string, private readonly changed: (conversationId: string, groups: TodoGroup[]) => void = () => {}, private readonly now: () => number = Date.now) {
    this.db = openDatabase(file)
  }

  close(): void {
    this.db.close()
  }

  list(conversationId: string): TodoGroup[] {
    const row = this.db.prepare('SELECT groups FROM conversation_todos WHERE conversation_id = ?').get(conversationId)
    return row ? TodoList.parse(JSON.parse(String(row.groups))) : []
  }

  // Every conversation with something left to do, with its whole list (as list gives it, so a
  // client can keep it as that conversation's): what the overview gathers.
  open(): { conversationId: string; groups: TodoGroup[] }[] {
    return this.db.prepare('SELECT conversation_id AS id, groups FROM conversation_todos').all().flatMap((row) => {
      const groups = TodoList.parse(JSON.parse(String(row.groups)))
      return groups.some((group) => group.items.some((item) => !item.done)) ? [{ conversationId: String(row.id), groups }] : []
    })
  }

  // What the other runs of a routine left undone, for its next run to tick what no longer holds and
  // not write the rest down again: only the open groups and their undone items.
  openInRoutine(conversationId: string, routineId: string): { conversationId: string; groups: TodoGroup[] }[] {
    return this.inRoutine(routineId).flatMap((entry) => {
      if (entry.conversationId === conversationId) return []
      const groups = entry.groups.flatMap((group) => {
        const items = group.items.filter((item) => !item.done && entry.holds(item))
        return items.length > 0 ? [{ ...group, items }] : []
      })
      return groups.length > 0 ? [{ conversationId: entry.conversationId, groups }] : []
    })
  }

  // The lists with what a routine's runs wrote: all of a conversation it opened, and in one they
  // share with others (an agent's home) what names it.
  private inRoutine(routineId: string): { conversationId: string; groups: TodoGroup[]; holds: (item: TodoItem) => boolean }[] {
    return this.db.prepare(`SELECT t.conversation_id AS id, t.groups AS groups, c.routine_id AS routineId
      FROM conversation_todos t LEFT JOIN conversations c ON c.id = t.conversation_id
      WHERE c.routine_id = ? OR instr(t.groups, ?) > 0`).all(routineId, JSON.stringify({ routineId }).slice(1, -1)).map((row) => ({
      conversationId: String(row.id),
      groups: TodoList.parse(JSON.parse(String(row.groups))),
      holds: (item) => (item.run?.routineId ?? row.routineId) === routineId
    }))
  }

  // A new group, or more items in the open group of that title (or the one named): what a later
  // reply adds to a list it wrote before goes with it, and an item already there is not doubled.
  add(conversationId: string, params: AddParams): TodoGroup[] {
    return this.write(conversationId, params, (existing) => params.items.filter((item, index) =>
      !existing.some((each) => same(each.text, item.text)) && params.items.findIndex((other) => same(other.text, item.text)) === index))
  }

  // As add, for an agent in a routine's run: what its routine has open, or the user dealt with or
  // deleted lately, is refused, and a patrol writes no more than MAX_PATROL_TODOS a run.
  addInRun(conversationId: string, params: AddParams, run: TodoRun): RpcResult<'todos.agentAdd'> {
    const at = this.now()
    const before = this.inRoutine(run.routineId).flatMap(({ groups, holds }) => groups.flatMap((group) => group.items.filter(holds)))
    const removed = this.db.prepare('SELECT matter, at FROM todo_dismissals WHERE routine_id = ? AND at >= ?').all(run.routineId, at - TODO_REMOVED_MS)
      .map((row) => ({ key: String(row.matter), at: Number(row.at) }))
    const written = run.id === null ? 0 : before.filter((item) => item.run?.id === run.id).length
    const taken: Draft[] = []
    const refused: RpcResult<'todos.agentAdd'>['refused'] = []
    for (const item of params.items) {
      const reason = refusedTodo(item, before, removed, at)
        ?? (taken.some((each) => sameTodoMatter(each, item)) ? 'open' : run.patrol && written + taken.length >= MAX_PATROL_TODOS ? 'limit' : null)
      if (reason) refused.push({ text: item.text, reason })
      else taken.push(item)
    }
    const { id, routineId } = run
    return { groups: taken.length > 0 ? this.write(conversationId, params, () => taken, { id, routineId }) : this.list(conversationId), refused }
  }

  private write(conversationId: string, { title, note, groupId }: AddParams, taken: (existing: readonly TodoItem[]) => readonly Draft[], run?: TodoItem['run']): TodoGroup[] {
    const groups = this.list(conversationId)
    const at = this.now()
    const target = groupId !== undefined
      ? groups.find((group) => group.id === groupId)
      : groups.find((group) => same(group.title, title) && !todoGroupDone(group))
    if (groupId !== undefined && !target) throw new Rejection('todo-not-found', `no to-do group ${groupId}`)
    const fresh = (existing: readonly TodoItem[]): TodoItem[] => taken(existing).map((item) => ({ ...item, id: randomUUID(), done: false, createdAt: at, doneAt: null, run }))
    if (target) {
      const added = fresh(target.items)
      if (target.items.length + added.length > MAX_TODO_ITEMS) throw new Rejection('todo-full', `a group holds at most ${MAX_TODO_ITEMS} items`)
      return this.save(conversationId, groups.map((group) => group === target
        ? { ...group, note: note === undefined ? group.note : note, items: [...group.items, ...added], updatedAt: at }
        : group))
    }
    if (groups.length >= MAX_TODO_GROUPS) throw new Rejection('todo-full', `a conversation holds at most ${MAX_TODO_GROUPS} groups`)
    return this.save(conversationId, [...groups, { id: randomUUID(), title, note: note ?? null, items: fresh([]), createdAt: at, updatedAt: at }])
  }

  // One item, or the whole group when none is named.
  check(conversationId: string, groupId: string, itemId: string | undefined, done: boolean): TodoGroup[] {
    const at = this.now()
    return this.change(conversationId, groupId, (group) => ({
      ...group,
      items: group.items.map((item) => (itemId === undefined || item.id === itemId ? applyDone(item, done, at) : item)),
      updatedAt: at
    }), itemId)
  }

  // The agent's own tick. In a routine's conversation (or its run in a home) it also reaches what the
  // routine's other runs left undone, and nothing else of theirs. judged: it goes by what it found,
  // not by the user's word, and the item says so.
  checkByAgent(conversationId: string, groupId: string, itemId: string | undefined, done: boolean, routineId: string | null, judged: boolean): RpcResult<'todos.agentCheck'> {
    const at = this.now()
    const own = this.list(conversationId).some((group) => group.id === groupId)
    const other = own || routineId === null ? undefined : this.inRoutine(routineId).find((entry) => entry.groups.some((group) => group.id === groupId))
    if (!other) {
      return { conversationId, groups: this.change(conversationId, groupId, (group) => ({
        ...group, items: group.items.map((item) => (itemId === undefined || item.id === itemId ? applyDone(item, done, at, judged) : item)), updatedAt: at
      }), itemId) }
    }
    if (!done) throw new Rejection('todo-not-yours', '之前的运行记下的待办只能勾掉，不能改回未完成')
    const within = (item: TodoItem) => other.holds(item) && (itemId === undefined || item.id === itemId)
    if (!other.groups.some((group) => group.id === groupId && group.items.some(within))) throw new Rejection('todo-not-found', `no to-do item ${itemId ?? groupId}`)
    return { conversationId: other.conversationId, groups: this.change(other.conversationId, groupId, (group) => ({
      ...group, items: group.items.map((item) => (within(item) ? applyDone(item, true, at, judged) : item)), updatedAt: at
    }), itemId) }
  }

  // The user put its ask into an agent's composer; it stays open until ticked.
  handOver(conversationId: string, groupId: string, itemId: string): TodoGroup[] {
    const at = this.now()
    return this.change(conversationId, groupId, (group) => ({
      ...group, items: group.items.map((item) => (item.id === itemId ? { ...item, handedAt: at } : item)), updatedAt: at
    }), itemId)
  }

  // Checks multiple items grouped by conversation so each changed conversation is validated,
  // persisted and broadcast once (changed), returning items that no longer exist or could not be saved.
  checkMany(items: readonly TodoBatchTarget[], done: boolean): TodoBatchFailure[] {
    const byConversation = new Map<string, TodoBatchTarget[]>()
    for (const target of items) {
      const list = byConversation.get(target.conversationId) ?? []
      list.push(target)
      byConversation.set(target.conversationId, list)
    }
    const at = this.now()
    const failed: TodoBatchFailure[] = []
    for (const [conversationId, requested] of byConversation) {
      const groups = this.list(conversationId)
      const groupMap = new Map(groups.map((group) => [group.id, new Map(group.items.map((item) => [item.id, item]))]))
      const changedByGroup = new Map<string, Set<string>>()
      const validTargets: TodoBatchTarget[] = []
      let changed = false
      for (const target of requested) {
        const existing = groupMap.get(target.groupId)?.get(target.itemId)
        if (!existing) {
          failed.push({ ...target, reason: 'todo-not-found' })
          continue
        }
        validTargets.push(target)
        if (existing.done !== done) {
          changed = true
          let itemIds = changedByGroup.get(target.groupId)
          if (!itemIds) {
            itemIds = new Set<string>()
            changedByGroup.set(target.groupId, itemIds)
          }
          itemIds.add(target.itemId)
        }
      }
      if (!changed) continue
      const nextGroups = groups.map((group) => {
        const itemIds = changedByGroup.get(group.id)
        if (!itemIds) return group
        return {
          ...group,
          items: group.items.map((item) => (itemIds.has(item.id) ? applyDone(item, done, at) : item)),
          updatedAt: at
        }
      })
      try {
        this.save(conversationId, nextGroups)
      } catch (error) {
        const reason = error instanceof Rejection ? error.reason : 'todo-update-failed'
        for (const target of validTargets) failed.push({ ...target, reason })
      }
    }
    return failed
  }

  // An item's text, or the group's title when no item is named.
  edit(conversationId: string, groupId: string, itemId: string | undefined, text: string): TodoGroup[] {
    return this.change(conversationId, groupId, (group) => itemId === undefined
      ? { ...group, title: text.slice(0, 120), updatedAt: this.now() }
      : { ...group, items: group.items.map((item) => (item.id === itemId ? { ...item, text } : item)), updatedAt: this.now() }, itemId)
  }

  // An item, or the whole group when none is named; a group left empty goes too.
  remove(conversationId: string, groupId: string, itemId?: string): TodoGroup[] {
    const groups = this.list(conversationId)
    const group = groups.find((each) => each.id === groupId)
    if (!group) throw new Rejection('todo-not-found', `no to-do group ${groupId}`)
    if (itemId !== undefined && !groups.some((group) => group.id === groupId && group.items.some((item) => item.id === itemId))) {
      throw new Rejection('todo-not-found', `no to-do item ${itemId}`)
    }
    this.dismiss(conversationId, group.items.filter((item) => itemId === undefined || item.id === itemId))
    return this.save(conversationId, groups.flatMap((group) => {
      if (group.id !== groupId) return [group]
      if (itemId === undefined) return []
      const items = group.items.filter((item) => item.id !== itemId)
      return items.length > 0 ? [{ ...group, items, updatedAt: this.now() }] : []
    }))
  }

  // What the user deletes of a routine's is not to be written down again. Clearing away what the
  // agent itself found over says nothing of the kind.
  private dismiss(conversationId: string, items: readonly TodoItem[]): void {
    const opened = this.db.prepare('SELECT routine_id AS routineId FROM conversations WHERE id = ?').get(conversationId)?.routineId
    const at = this.now()
    const keep = this.db.prepare('INSERT INTO todo_dismissals (routine_id, matter, at) VALUES (?, ?, ?) ON CONFLICT (routine_id, matter) DO UPDATE SET at = excluded.at')
    let kept = false
    for (const item of items) {
      const routineId = item.run?.routineId ?? opened
      if (!routineId || item.doneBy === 'agent') continue
      keep.run(String(routineId), todoMatterKey(item), at)
      kept = true
    }
    if (kept) this.db.prepare('DELETE FROM todo_dismissals WHERE at < ?').run(at - TODO_REMOVED_MS)
  }

  // The conversation is gone; so are its to-dos. Nothing is said, as nothing shows them any more.
  drop(conversationId: string): void {
    this.db.prepare('DELETE FROM conversation_todos WHERE conversation_id = ?').run(conversationId)
  }

  private change(conversationId: string, groupId: string, update: (group: TodoGroup) => TodoGroup, itemId?: string): TodoGroup[] {
    const groups = this.list(conversationId)
    const group = groups.find((each) => each.id === groupId)
    if (!group) throw new Rejection('todo-not-found', `no to-do group ${groupId}`)
    if (itemId !== undefined && !group.items.some((item) => item.id === itemId)) throw new Rejection('todo-not-found', `no to-do item ${itemId}`)
    return this.save(conversationId, groups.map((each) => (each === group ? update(each) : each)))
  }

  private save(conversationId: string, groups: TodoGroup[]): TodoGroup[] {
    const parsed = TodoList.parse(groups)
    if (parsed.length === 0) this.drop(conversationId)
    else this.db.prepare('INSERT INTO conversation_todos (conversation_id, groups) VALUES (?, ?) ON CONFLICT(conversation_id) DO UPDATE SET groups = excluded.groups')
      .run(conversationId, JSON.stringify(parsed))
    this.changed(conversationId, parsed)
    return parsed
  }
}
