import type { HostKey } from '../../shared/backend-location'
import { APART, type MergedProjects, type ProjectPlace } from './merged-projects'
import { MAX_TODO_BATCH_ITEMS, conversationProject, isHelper, projectColorKey, type AgentKind, type Conversation, type Task, type TodoBatchFailure, type TodoGroup, type TodoItem, type TodoOwner } from '@antumi/protocol'

// A list nobody has touched for this long is called out, so old ones do not bury new ones.
export const STALE_TODO_MS = 7 * 86_400_000

// What is done at all is nearly always done within three days; past that a to-do folds away as an
// earlier one, still open and still in its conversation.
export const EARLIER_TODO_MS = 3 * 86_400_000

// conversationId: the one it is kept in, which the entry it shows under may hold several of.
export type TodoLine = { conversationId: string; groupId: string; group: string; note: string | null; item: TodoItem }
export type TodoGrouping = 'conversation' | 'project'
export type TodoOwnerFilter = 'all' | TodoOwner

export type TodoTarget = {
  key: string
  conversationId: string
  groupId: string
  itemId: string
}

// One conversation's open to-dos in the overview: the user's first, then what its agent can take on
// when asked, each in the order of its list. Lines checked off while the overview is open stay, done,
// in their place; mine and agents count only open ones. The runs of an agent's patrol are one entry,
// of the latest that has any (conversationId), under the patrol's name.
export type TodoEntry = {
  key: string
  patrol: boolean
  conversationId: string
  taskId: string | null
  title: string
  agent: AgentKind
  projectPath: string | null
  lines: TodoLine[]
  mine: number
  agents: number
  updatedAt: number
  // When the conversation last had a to-do added: the order, which checking one off leaves alone.
  addedAt: number
  stale: boolean
}

// current: the open ones that are not earlier, shown or not. earlier: the rest.
export type OverviewTodos = { entries: TodoEntry[]; mine: number; agents: number; current: number; earlier: number; archived: number }

// Out of the way unless asked for: left alone for days, or an agent's to do rather than the user's.
// Never a patrol's: its next run does not write down again what is still open, so it would be lost.
const isEarlier = (item: TodoItem, now: number): boolean =>
  item.owner === 'agent' || now - Math.max(item.createdAt, item.handedAt ?? 0) > EARLIER_TODO_MS

export type TodoProjectItem = {
  key: string
  entry: TodoEntry
  line: TodoLine
}

export type TodoProjectGroup = {
  key: string
  // Whose project it is; null for what is of none.
  host: HostKey | null
  projectPath: string | null
  // Where it is, on each host with a to-do here.
  places: readonly ProjectPlace[]
  entries: TodoEntry[]
  items: TodoProjectItem[]
  mine: number
  agents: number
  conversationCount: number
  updatedAt: number
  addedAt: number
  stale: boolean
}

export type FailedTodoTarget = TodoTarget & { reason?: string }

export type TodoCheckOutcome =
  | { ok: true; groups: readonly TodoGroup[] }
  | { ok: false; reason?: string }

export type TodoBatchCheckResponse = { failed: readonly TodoBatchFailure[] }

export type BatchCompleteResult = {
  succeeded: TodoTarget[]
  failed: FailedTodoTarget[]
}

export type BatchFailureClassification = {
  retryable: TodoTarget[]
  unavailable: TodoTarget[]
  alreadyDone: TodoTarget[]
}

export function todoKey(conversationId: string, groupId: string, itemId: string): string {
  return `${conversationId}\0${groupId}\0${itemId}`
}

// What is left to do across conversations and task chats. A conversation that is part of another
// (a helper, a group chat's member, a squad's member) or a routine's run is not listed on its own,
// save the runs of a patrol (`patrols`, titles by routine id), whose to-dos are what it is for; an archived one only when asked for, and counted apart either way, and so are earlier ones (isEarlier). `kept` names items checked off
// here, kept on show so the list holds still under the user's hand.
export function overviewTodos(
  todos: Readonly<Record<string, readonly TodoGroup[]>>,
  conversations: Readonly<Record<string, Conversation>>,
  tasks: Readonly<Record<string, Task>>,
  now: number,
  withArchived = false,
  kept: ReadonlySet<string> = new Set(),
  patrols: ReadonlyMap<string, string> = new Map(),
  withEarlier = false
): OverviewTodos {
  const entries: TodoEntry[] = []
  let current = 0
  let earlier = 0
  let archived = 0
  for (const [conversationId, groups] of Object.entries(todos)) {
    const conversation = conversations[conversationId]
    if (!conversation || isHelper(conversation) || conversation.discussionId || conversation.squadRunId || conversation.parentConversationId) continue
    const patrol = conversation.routineId ? patrols.get(conversation.routineId) : undefined
    if (conversation.routineId && patrol === undefined) continue
    const listed = groups.flatMap((group) => group.items
      .filter((item) => !item.done || kept.has(todoKey(conversationId, group.id, item.id)))
      .map((item) => ({ conversationId, groupId: group.id, group: group.title, note: group.note, item })))
    const open = listed.filter((line) => !line.item.done).length
    if (conversation.archivedAt != null) {
      archived += open
      if (!withArchived) continue
    }
    const byPatrol = (item: TodoItem) => patrol !== undefined || (item.run !== undefined && patrols.has(item.run.routineId))
    const recent = listed.filter((line) => byPatrol(line.item) || !isEarlier(line.item, now))
    const openRecent = recent.filter((line) => !line.item.done).length
    current += openRecent
    earlier += open - openRecent
    const shown = withEarlier ? listed : recent
    if (shown.length === 0) continue
    const task = conversation.taskId ? tasks[conversation.taskId] : undefined
    const projectPath = task?.repos[0]?.path ?? conversationProject(conversation) ?? null
    const shownGroups = new Set(shown.map((line) => line.groupId))
    const live = groups.filter((group) => shownGroups.has(group.id))
    const updatedAt = Math.max(...live.map((group) => group.updatedAt))
    const addedAt = Math.max(...live.flatMap((group) => group.items.map((item) => item.createdAt)))
    entries.push({
      key: patrol === undefined ? conversationId : `patrol:${conversation.routineId}`,
      patrol: patrol !== undefined,
      conversationId,
      taskId: task?.id ?? null,
      title: task?.title ?? patrol ?? conversation.title,
      agent: conversation.agent,
      projectPath,
      ...ownersFirst(shown),
      updatedAt,
      addedAt,
      stale: now - updatedAt > STALE_TODO_MS
    })
  }
  const merged = [...Map.groupBy(entries, (entry) => entry.key).values()].map(together)
  // A kept line still counts for the order, so checking off the user's last one moves nothing.
  const forUser = (entry: TodoEntry) => entry.lines.some((line) => line.item.owner === 'user')
  merged.sort((a, b) => Number(forUser(b)) - Number(forUser(a)) || b.addedAt - a.addedAt)
  return {
    entries: merged,
    mine: merged.reduce((sum, entry) => sum + entry.mine, 0),
    agents: merged.reduce((sum, entry) => sum + entry.agents, 0),
    current,
    earlier,
    archived
  }
}

function ownersFirst(lines: readonly TodoLine[]): Pick<TodoEntry, 'lines' | 'mine' | 'agents'> {
  const of = (owner: TodoOwner) => lines.filter((line) => line.item.owner === owner)
  const open = (owner: TodoOwner) => of(owner).filter((line) => !line.item.done).length
  return { lines: [...of('user'), ...of('agent')], mine: open('user'), agents: open('agent') }
}

// The entries of one key as one, the latest written first.
function together(entries: readonly TodoEntry[]): TodoEntry {
  const byLatest = [...entries].sort((a, b) => b.addedAt - a.addedAt)
  const latest = byLatest[0]!
  return byLatest.length === 1 ? latest : {
    ...latest,
    ...ownersFirst(byLatest.flatMap((entry) => entry.lines)),
    updatedAt: Math.max(...entries.map((entry) => entry.updatedAt)),
    stale: entries.every((entry) => entry.stale)
  }
}

export function filterOverviewTodos(entries: readonly TodoEntry[], owner: TodoOwnerFilter): TodoEntry[] {
  if (owner === 'all') return [...entries]
  return entries.flatMap((entry) => {
    const lines = entry.lines.filter((line) => line.item.owner === owner)
    if (lines.length === 0) return []
    return [{
      ...entry,
      lines,
      mine: lines.filter((line) => line.item.owner === 'user' && !line.item.done).length,
      agents: lines.filter((line) => line.item.owner === 'agent' && !line.item.done).length
    }]
  })
}

// Group conversations belonging to the same project into one card while preserving every item and
// its source conversation so similar items stay individually actionable.
// Two hosts may have a project at the same path, which are two unless `projects` has them as one.
export function groupTodosByProject(entries: readonly TodoEntry[], hostOf: (conversationId: string) => HostKey | null = () => null, projects: MergedProjects = APART): TodoProjectGroup[] {
  const buckets = new Map<string, { host: HostKey | null; projectPath: string | null; places: readonly ProjectPlace[]; entries: TodoEntry[] }>()
  for (const entry of entries) {
    const normalized = entry.projectPath ? projectColorKey(entry.projectPath) : ''
    const projectPath = normalized ? entry.projectPath : null
    const host = projectPath ? hostOf(entry.conversationId) : null
    const all = host && projectPath ? projects.places(host, projectPath) : []
    const [lead] = all
    const key = lead ? `${lead.host} ${projectColorKey(lead.project)}` : normalized
    const bucket = buckets.get(key) ?? { host, projectPath, places: [], entries: [] }
    bucket.entries.push(entry)
    bucket.places = all.filter((place) => place.host === host || bucket.places.some((known) => known.host === place.host))
    buckets.set(key, bucket)
  }
  const groups: TodoProjectGroup[] = []
  for (const [key, bucket] of buckets) {
    const allItems = bucket.entries.flatMap((entry) =>
      entry.lines.map((line) => ({
        key: todoKey(line.conversationId, line.groupId, line.item.id),
        entry,
        line
      }))
    )
    const items = [
      ...allItems.filter((item) => item.line.item.owner === 'user'),
      ...allItems.filter((item) => item.line.item.owner === 'agent')
    ]
    groups.push({
      key,
      host: bucket.places[0]?.host ?? bucket.host,
      projectPath: bucket.places[0]?.project ?? bucket.projectPath,
      places: bucket.places,
      entries: bucket.entries,
      items,
      mine: bucket.entries.reduce((sum, entry) => sum + entry.mine, 0),
      agents: bucket.entries.reduce((sum, entry) => sum + entry.agents, 0),
      conversationCount: new Set(items.map((item) => item.line.conversationId)).size,
      updatedAt: Math.max(...bucket.entries.map((entry) => entry.updatedAt)),
      addedAt: Math.max(...bucket.entries.map((entry) => entry.addedAt)),
      stale: bucket.entries.every((entry) => entry.stale)
    })
  }
  const forUser = (group: TodoProjectGroup) => group.items.some((item) => item.line.item.owner === 'user')
  groups.sort((a, b) =>
    Number(forUser(b)) - Number(forUser(a))
    || Number(b.projectPath !== null) - Number(a.projectPath !== null)
    || b.addedAt - a.addedAt
  )
  return groups
}

export function selectableTodoTargets(entries: readonly TodoEntry[]): TodoTarget[] {
  return entries.flatMap((entry) => entry.lines
    .filter((line) => !line.item.done)
    .map((line) => ({
      key: todoKey(line.conversationId, line.groupId, line.item.id),
      conversationId: line.conversationId,
      groupId: line.groupId,
      itemId: line.item.id
    })))
}

export function pruneTodoSelection(selected: ReadonlySet<string>, targets: readonly TodoTarget[]): Set<string> {
  if (selected.size === 0) return new Set()
  const allowed = new Set(targets.map((target) => target.key))
  const next = new Set<string>()
  for (const key of selected) {
    if (allowed.has(key)) next.add(key)
  }
  return next
}

export function selectedConversationCount(selected: ReadonlySet<string>, targets: readonly TodoTarget[]): number {
  if (selected.size === 0) return 0
  const conversations = new Set<string>()
  for (const target of targets) {
    if (selected.has(target.key)) conversations.add(target.conversationId)
  }
  return conversations.size
}

const UNAVAILABLE_TODO_REASONS = new Set(['todo-not-found', 'conversation-not-found'])

// Pack targets into chunks of whole conversations so a single session is never split across batch calls.
export function chunkTodoTargetsByConversation(
  targets: readonly TodoTarget[],
  maxItems = MAX_TODO_BATCH_ITEMS
): TodoTarget[][] {
  const byConversation = new Map<string, TodoTarget[]>()
  for (const target of targets) {
    const list = byConversation.get(target.conversationId) ?? []
    list.push(target)
    byConversation.set(target.conversationId, list)
  }
  const chunks: TodoTarget[][] = []
  let current: TodoTarget[] = []
  for (const list of byConversation.values()) {
    if (list.length > maxItems) {
      if (current.length > 0) {
        chunks.push(current)
        current = []
      }
      for (let i = 0; i < list.length; i += maxItems) {
        chunks.push(list.slice(i, i + maxItems))
      }
      continue
    }
    if (current.length > 0 && current.length + list.length > maxItems) {
      chunks.push(current)
      current = []
    }
    current.push(...list)
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

// Separate batch failures against live state so only surviving undone items stay selected for retry.
export function classifyBatchFailures(
  failed: readonly FailedTodoTarget[],
  todos: Readonly<Record<string, readonly TodoGroup[]>>,
  conversations: Readonly<Record<string, Conversation>>
): BatchFailureClassification {
  const retryable: TodoTarget[] = []
  const unavailable: TodoTarget[] = []
  const alreadyDone: TodoTarget[] = []
  for (const target of failed) {
    if (target.reason && UNAVAILABLE_TODO_REASONS.has(target.reason)) {
      unavailable.push(target)
      continue
    }
    const conversation = conversations[target.conversationId]
    const groups = todos[target.conversationId]
    const item = groups?.find((group) => group.id === target.groupId)?.items.find((each) => each.id === target.itemId)
    if (!conversation || !item) {
      unavailable.push(target)
    } else if (item.done) {
      alreadyDone.push(target)
    } else {
      retryable.push(target)
    }
  }
  return { retryable, unavailable, alreadyDone }
}

// Use core's batched check RPC when supported so each changed conversation saves and broadcasts once
// (the lists arrive by todos.changed), falling back to sequential per-conversation todos.check on
// older cores, whose answers are handed to onConversationUpdated.
export async function completeOverviewTodos(
  targets: readonly TodoTarget[],
  check: (target: TodoTarget) => Promise<readonly TodoGroup[] | TodoCheckOutcome | null>,
  onConversationUpdated: (conversationId: string, groups: readonly TodoGroup[]) => void,
  checkMany?: (targets: readonly TodoTarget[]) => Promise<TodoBatchCheckResponse | null>
): Promise<BatchCompleteResult> {
  if (checkMany) {
    const succeededKeys = new Set<string>()
    const failedReasons = new Map<string, string | undefined>()
    for (const chunk of chunkTodoTargetsByConversation(targets)) {
      const response = await checkMany(chunk)
      if (!response) {
        for (const target of chunk) failedReasons.set(target.key, undefined)
        continue
      }
      const chunkFailed = new Map<string, string>()
      for (const failure of response.failed) {
        chunkFailed.set(todoKey(failure.conversationId, failure.groupId, failure.itemId), failure.reason)
      }
      for (const target of chunk) {
        if (chunkFailed.has(target.key)) failedReasons.set(target.key, chunkFailed.get(target.key))
        else succeededKeys.add(target.key)
      }
    }
    return {
      succeeded: targets.filter((target) => succeededKeys.has(target.key)),
      failed: targets
        .filter((target) => !succeededKeys.has(target.key))
        .map((target) => {
          const reason = failedReasons.get(target.key)
          return reason ? { ...target, reason } : target
        })
    }
  }
  const byConversation = new Map<string, TodoTarget[]>()
  for (const target of targets) {
    const list = byConversation.get(target.conversationId) ?? []
    list.push(target)
    byConversation.set(target.conversationId, list)
  }
  const succeededKeys = new Set<string>()
  const failedReasons = new Map<string, string | undefined>()
  await Promise.all([...byConversation.values()].map(async (list) => {
    for (const target of list) {
      const outcome = await check(target)
      if (Array.isArray(outcome)) {
        onConversationUpdated(target.conversationId, outcome)
        succeededKeys.add(target.key)
      } else if (outcome && 'ok' in outcome) {
        if (outcome.ok) {
          onConversationUpdated(target.conversationId, outcome.groups)
          succeededKeys.add(target.key)
        } else {
          failedReasons.set(target.key, outcome.reason)
        }
      }
    }
  }))
  return {
    succeeded: targets.filter((target) => succeededKeys.has(target.key)),
    failed: targets
      .filter((target) => !succeededKeys.has(target.key))
      .map((target) => {
        const reason = failedReasons.get(target.key)
        return reason ? { ...target, reason } : target
      })
  }
}
