import { AGENT_KINDS, compareConversations, conversationAsking, conversationOrigin, conversationProject, conversationStanding, conversationWaiting, nestByOrigin, taskOrigin, type AgentKind, type Conversation, type ConversationSort as SortBy, type ConversationStanding, type Discussion, type ItemOrigin, type LineageNode, type Task } from '@antumi/protocol'
import { shallow } from 'zustand/shallow'
import { getLanguage, getLocale, t } from './i18n'
import { agentLabel } from './labels'
import { conversationState, delegationNeedsInput } from './conversation-state'
import { primaryProjectName, projectName } from './components/ProjectPicker'
import { hostOf } from './hosts'
import { projectColorKey } from './project-colors'
import type { PullRequestLine } from './pull-requests'
import type { TeamStatus } from './work-activity'
import type { Preferences } from './preferences'

// By computer, the list groups each host's rows itself (conversation-list-hosts.ts).
type GroupBy = Exclude<Preferences['conversationGroup'], 'host'>

export type ConversationKinds = Preferences['conversationKinds']

// What the sidebar's conversation list holds: conversations, group chats and started tasks side by
// side. Each keeps its own kind, so what is done to a row goes to the right one. A task's row is
// the task (its id, title and projects) with the chat it runs in, where its activity shows. pull:
// how its pull request stands, while its agent rests (pullRequestLine).
export type ListItem =
  | { kind: 'conversation'; id: string; conversation: Conversation; pull?: PullRequestLine }
  | { kind: 'discussion'; id: string; discussion: Discussion }
  | { kind: 'task'; id: string; task: Task; conversation: Conversation; team?: TeamStatus; pull?: PullRequestLine }

export function conversationItem(conversation: Conversation, pull?: PullRequestLine): ListItem {
  return { kind: 'conversation', id: conversation.id, conversation, pull }
}

export function discussionItem(discussion: Discussion): ListItem {
  return { kind: 'discussion', id: discussion.id, discussion }
}

// Whether two readings of a row would draw it the same: what a host tells is replaced where it
// changed, and a team's standing is worked out anew each time.
export function sameItem(a: ListItem, b: ListItem): boolean {
  if (a.kind === 'conversation') return b.kind === 'conversation' && a.conversation === b.conversation && shallow(a.pull, b.pull)
  if (a.kind === 'discussion') return b.kind === 'discussion' && a.discussion === b.discussion
  return b.kind === 'task' && a.task === b.task && a.conversation === b.conversation && shallow(a.team, b.team) && shallow(a.pull, b.pull)
}

export function taskItem(task: Task, conversation: Conversation, team?: TeamStatus, pull?: PullRequestLine): ListItem {
  return { kind: 'task', id: task.id, task, conversation, team, pull }
}

// The chat a row's activity, unread mark and search hits come from; a group chat has none of its own.
export function itemConversation(item: ListItem): Conversation | null {
  return item.kind === 'discussion' ? null : item.conversation
}

// A task's chat is never put away by itself: the task is, once accepted or cancelled, and its row
// goes to the archived group with the conversations put away.
export function taskArchived(task: Pick<Task, 'status'>): boolean {
  return task.status === 'done' || task.status === 'abandoned'
}

function fields(item: ListItem): Pick<Conversation, 'title' | 'projectPaths' | 'createdAt' | 'updatedAt'> & { pinnedAt: number | null; archivedAt: number | null } {
  if (item.kind === 'task') {
    const { task, conversation } = item
    // Recent means the task or its chat moved, whichever was later.
    return { title: task.title, projectPaths: task.repos.map((repo) => repo.path), createdAt: task.createdAt, updatedAt: Math.max(task.updatedAt, conversation.updatedAt), pinnedAt: conversation.pinnedAt ?? null, archivedAt: taskArchived(task) ? task.updatedAt : null }
  }
  const value = item.kind === 'conversation' ? item.conversation : item.discussion
  return { title: value.title, projectPaths: value.projectPaths, createdAt: value.createdAt, updatedAt: value.updatedAt, pinnedAt: value.pinnedAt ?? null, archivedAt: value.archivedAt ?? null }
}

export const itemTitle = (item: ListItem) => fields(item).title
export const itemArchived = (item: ListItem) => fields(item).archivedAt !== null

// A group chat is going while a round is out or a member is at it; a conversation or a task, while
// its agent runs.
export function itemRunning(item: ListItem): boolean {
  if (item.kind !== 'discussion') return Boolean(item.conversation.sessionId)
  const { state, members } = item.discussion
  return state === 'running' || state === 'pausing' || members.some((member) => member.status !== 'idle')
}

const KIND_SHOWN: Record<Exclude<ConversationKinds, 'all'>, ListItem['kind']> = { conversations: 'conversation', discussions: 'discussion', tasks: 'task' }

export function itemShown(item: ListItem, kinds: ConversationKinds): boolean {
  return kinds === 'all' || KIND_SHOWN[kinds] === item.kind
}

// Waiting on the user: an approval, a question asked in passing, or a delegated agent's approval.
export function itemWaiting(item: ListItem): boolean {
  if (item.kind === 'discussion') return item.discussion.members.some((member) => member.status === 'awaiting')
  if (item.kind === 'task' && item.team) return item.team.glyph === 'awaiting'
  const conversation = item.conversation
  return conversationWaiting(conversation) || conversationAsking(conversation) || delegationNeedsInput(conversation)
}

// Open to-dos by the conversation that keeps them; absent when to-dos are off or not offered.
export type OpenTodos = Readonly<Record<string, true>>

// An agent at work ranks above what waits on the user or carries open to-dos; the rest follows.
export type ItemPriority = 0 | 1 | 2
// Every row's priority worked out once before sorting, rather than again in each comparison.
export type ItemPriorities = ReadonlyMap<string, ItemPriority>

const ACTIVE_STANDINGS: ReadonlySet<ConversationStanding> = new Set(['fetching', 'starting', 'running', 'delegating'])

export function itemPriority(item: ListItem, openTodos: OpenTodos = {}): ItemPriority {
  if (itemArchived(item)) return 0
  if (item.kind === 'discussion') {
    const { state, members } = item.discussion
    if (state === 'running' || state === 'pausing' || members.some((member) => member.status === 'working')) return 2
    return members.some((member) => member.status === 'awaiting') ? 1 : 0
  }
  if (item.kind === 'task' && item.team?.glyph === 'running') return 2
  if (itemWaiting(item)) return 1
  if (ACTIVE_STANDINGS.has(conversationStanding(item.conversation))) return 2
  if (openTodos[item.conversation.id]) return 1
  return 0
}

export function itemPriorities(items: readonly ListItem[], openTodos: OpenTodos = {}): ItemPriorities {
  return new Map(items.map((item) => [item.id, itemPriority(item, openTodos)]))
}

export function mergePriorities(maps: readonly (ItemPriorities | undefined)[]): ItemPriorities | undefined {
  const merged = new Map<string, ItemPriority>()
  let present = false
  for (const map of maps) {
    if (!map) continue
    present = true
    for (const [id, priority] of map) merged.set(id, priority)
  }
  return present ? merged : undefined
}

export function groupPriority(items: readonly ListItem[], priorities?: ItemPriorities): ItemPriority {
  if (!priorities) return 0
  let best: ItemPriority = 0
  for (const item of items) {
    const priority = priorities.get(item.id) ?? 0
    if (priority > best) best = priority
  }
  return best
}

export function familyPriority(family: LineageNode<ListItem>, priorities?: ItemPriorities): ItemPriority {
  let best: ItemPriority = priorities?.get(family.item.id) ?? 0
  for (const child of family.children) {
    const priority = familyPriority(child, priorities)
    if (priority > best) best = priority
  }
  return best
}

export type GroupActivity = { awaiting: number; failed: number; unseen: number; running: number }

// Unread replies stay visible even if the same conversation has started another turn.
export function groupActivity(items: readonly ListItem[], unseen: Readonly<Record<string, true>>): GroupActivity {
  const counts: GroupActivity = { awaiting: 0, failed: 0, unseen: 0, running: 0 }
  for (const item of items) {
    if (itemArchived(item)) continue
    if (item.kind === 'discussion') {
      if (itemWaiting(item)) counts.awaiting++
      else if (itemRunning(item)) counts.running++
      continue
    }
    const conversation = item.conversation
    const state = conversationState(conversation)
    if (itemWaiting(item)) counts.awaiting++
    else if (item.kind === 'task' && item.team) {
      if (item.team.glyph === 'running') counts.running++
      else if (item.team.glyph === 'failed') counts.failed++
    } else if (state.failed) counts.failed++
    else if (state.running) counts.running++
    if (unseen[conversation.id]) counts.unseen++
  }
  return counts
}

// Priority comes before the chosen sort, so what is active or waits on the user stays on top
// whichever way rows are sorted. Without priorities the chosen sort alone orders them.
export function compareItems(sort: SortBy, priorities?: ItemPriorities): (a: ListItem, b: ListItem) => number {
  const locale = getLocale()
  return (a, b) => (priorities ? (priorities.get(b.id) ?? 0) - (priorities.get(a.id) ?? 0) : 0) || compareConversations(fields(a), fields(b), sort, locale)
}

export function sortItems(items: readonly ListItem[], sort: SortBy, priorities?: ItemPriorities): ListItem[] {
  return [...items].sort(compareItems(sort, priorities))
}

// The project a row is listed under; a task goes by its own, as its chat is in a worktree.
export function itemProject(item: ListItem): string | undefined {
  return conversationProject(item.kind === 'conversation' ? item.conversation : fields(item))
}

// The month, by the local clock, that a row was last active in.
function activityMonth(item: ListItem): { date: Date; key: string; rank: number } {
  const date = new Date(fields(item).updatedAt)
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  return { date, key: `month:${year}-${String(month).padStart(2, '0')}`, rank: year * 12 + month }
}

// Building a formatter costs far more than using one, and every row asks for its month.
let monthFormat: { language: string; format: Intl.DateTimeFormat } | undefined

function monthLabel(date: Date): string {
  const language = getLanguage()
  if (monthFormat?.language !== language) monthFormat = { language, format: new Intl.DateTimeFormat(language, { year: 'numeric', month: 'long' }) }
  const label = monthFormat.format.format(date)
  // Portuguese writes a month's name in lower case, but this one heads a group.
  return label.charAt(0).toLocaleUpperCase(language) + label.slice(1)
}

// Projects go by name, with what has no project last.
export function groupOf(item: ListItem, by: Exclude<GroupBy, 'none'>): { label: string; rank: number } {
  switch (by) {
    case 'project': {
      const project = itemProject(item)
      return { label: primaryProjectName(hostOf(item.id), project ? [project] : []), rank: project ? 0 : 1 }
    }
    case 'agent':
      return item.kind !== 'discussion'
        ? { label: agentLabel(item.conversation.agent), rank: AGENT_KINDS.indexOf(item.conversation.agent) }
        : { label: t('DiscussionView.groupChat_910'), rank: AGENT_KINDS.length }
    case 'status':
      // An agent waiting on its pull request's checks is not done, though its turn is.
      return itemRunning(item) || (item.kind !== 'discussion' && item.pull?.state === 'waiting') ? { label: t('ConversationList.running'), rank: 0 } : { label: t('ConversationList.stopped'), rank: 1 }
    case 'month': {
      const { date, rank } = activityMonth(item)
      return { label: monthLabel(date), rank }
    }
  }
}

export function groupKey(item: ListItem, by: Exclude<GroupBy, 'none'>): string {
  if (by === 'month') return activityMonth(item).key
  const project = by === 'project' ? itemProject(item) : undefined
  return project ? `project:${project}` : `group:${groupOf(item, by).label}`
}

export const itemPinned = (item: ListItem) => fields(item).pinnedAt != null

// The conversation a row stands for when another names it as its source: a task's row stands for
// its chat, so what its chat delegated nests under the task.
export function itemSourceKey(item: ListItem): string | null {
  return item.kind === 'discussion' ? null : item.conversation.id
}

export function itemOrigin(item: ListItem): ItemOrigin | null {
  if (item.kind === 'discussion') return null
  if (item.kind === 'conversation') return conversationOrigin(item.conversation)
  const origin = taskOrigin(item.task)
  // A task that took its investigation's chat over is that conversation, not drawn from it.
  return origin && origin.sourceId !== item.conversation.id ? origin : null
}

const LINEAGE_KEYS = { conversationId: itemSourceKey, origin: itemOrigin }

function flatFamilies(items: readonly ListItem[]): LineageNode<ListItem>[] {
  return items.map((item) => ({ item, origin: itemOrigin(item), children: [] }))
}

// Rows each with what came from it (`nest`), or each standing alone. By title a family stays where
// its root's name puts it; otherwise it rises with its liveliest row. With priorities, a family
// with an active member rises above idle families even under title.
export function itemFamilies(items: readonly ListItem[], { nest, sort, priorities }: { nest: boolean; sort: SortBy; priorities?: ItemPriorities }): LineageNode<ListItem>[] {
  const families = nest ? nestByOrigin(items, LINEAGE_KEYS, { familyAt: sort === 'title' ? 'root' : 'first' }) : flatFamilies(items)
  return priorities ? families.toSorted((a, b) => familyPriority(b, priorities) - familyPriority(a, priorities)) : families
}

// `project`: the primary project a project's group stands for, where its ＋ starts a conversation.
// `pinned`: a project group pinned to the top of the project list. `pinnedRank`: its place among its
// host's pinned projects. `priority`: the highest priority of its rows.
// `agent`: the agent an agent's group stands for, whose mark its heading carries for its rows.
// `families`: its top-level rows, each with what came from it; flat outside a project's group.
// `items` keeps every row, for its activity.
export type ItemGroup = { key: string; label: string | null; rank: number; items: ListItem[]; families: LineageNode<ListItem>[]; priority: ItemPriority; project?: string; pinned?: true; pinnedRank?: number; agent?: AgentKind; discussions?: true }

// Pinned rows head the list. Grouped by project, pinned projects stay above priority tiers and the
// others go by their highest row (active first, then waiting or with open to-dos). Other groupings
// keep their own group order; only rows inside them go by priority.
export type GroupOrder = Pick<ItemGroup, 'key' | 'label' | 'rank' | 'priority' | 'pinned' | 'pinnedRank'>

export function compareGroups(by: GroupBy): (a: GroupOrder, b: GroupOrder) => number {
  return (a, b) => {
    const pinnedGroup = Number(b.key === 'pinned') - Number(a.key === 'pinned')
    if (pinnedGroup !== 0) return pinnedGroup
    const byRank = by === 'month' ? b.rank - a.rank : a.rank - b.rank
    if (byRank !== 0) return byRank
    if (by === 'project') {
      const byPinned = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      if (byPinned !== 0) return byPinned
      if (a.pinned && b.pinned) {
        const byPin = (a.pinnedRank ?? Number.MAX_SAFE_INTEGER) - (b.pinnedRank ?? Number.MAX_SAFE_INTEGER)
        if (byPin !== 0) return byPin
      } else if (a.priority !== b.priority) {
        return b.priority - a.priority
      }
    }
    return (a.label ?? '').localeCompare(b.label ?? '', getLanguage())
  }
}

// Pinned ones come first, in a group of their own, whatever the grouping. Only a project's group
// nests rows under their source, and not while searching (`flat`), where each hit stands alone.
export function arrangeItems(
  items: readonly ListItem[],
  by: GroupBy,
  sort: SortBy,
  { flat = false, separatePinned = true, pinnedProjects = [], priorities }: { flat?: boolean; separatePinned?: boolean; pinnedProjects?: readonly string[]; priorities?: ItemPriorities } = {}
): ItemGroup[] {
  const sorted = sortItems(items, sort, priorities)
  const pinned = separatePinned ? sorted.filter(itemPinned) : []
  const rest = separatePinned ? sorted.filter((item) => !itemPinned(item)) : sorted
  const top: ItemGroup[] = pinned.length > 0 ? [{ key: 'pinned', label: t('ConversationList.pinned'), rank: -1, items: pinned, families: flatFamilies(pinned), priority: groupPriority(pinned, priorities) }] : []
  if (by === 'none') return rest.length > 0 ? [...top, { key: 'all', label: null, rank: 0, items: rest, families: flatFamilies(rest), priority: groupPriority(rest, priorities) }] : top
  const pinnedRank = new Map(pinnedProjects.map((key, index) => [key, index]))
  const groups = new Map<string, ItemGroup>()
  for (const item of rest) {
    const { label, rank } = groupOf(item, by)
    const project = by === 'project' ? itemProject(item) : undefined
    const key = groupKey(item, by)
    const mark = by === 'agent' ? (item.kind !== 'discussion' ? { agent: item.conversation.agent } : { discussions: true as const }) : {}
    const projectPin = project ? pinnedRank.get(projectColorKey(project)) : undefined
    const projectPinned = projectPin !== undefined ? { pinned: true as const, pinnedRank: projectPin } : {}
    const group = groups.get(key) ?? { key, label, rank, items: [], families: [], priority: 0 as const, ...(project ? { project } : {}), ...projectPinned, ...mark }
    group.items.push(item)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group.priority = groupPriority(group.items, priorities)
    group.families = itemFamilies(group.items, { nest: by === 'project' && !flat, sort, priorities })
  }
  return [...top, ...[...groups.values()].sort(compareGroups(by))]
}

// A group shows its first few rows, and a few more each time it is asked; the open one stays in
// sight wherever it falls.
export const GROUP_LIMIT = 6
export function shownRows<T extends { id: string }>(items: T[], selected: string | null, limit = GROUP_LIMIT): T[] {
  return items.filter((item, index) => index < limit || item.id === selected)
}

// As shownRows, a family at a time: one holding the open row stays in sight.
export function shownFamilies(families: LineageNode<ListItem>[], selected: string | null, limit = GROUP_LIMIT): LineageNode<ListItem>[] {
  return families.filter((family, index) => index < limit || family.item.id === selected || family.children.some((child) => child.item.id === selected))
}

// By title or project name, ignoring case. Message text is searched by core, for conversations.
export function itemMatches(item: ListItem, query: string): boolean {
  const needle = query.toLowerCase()
  const host = hostOf(item.id)
  const { title, projectPaths } = fields(item)
  const project = itemProject(item)
  return [title, ...projectPaths.map((path) => projectName(host, path)), ...(project && project !== projectPaths[0] ? [projectName(host, project)] : [])]
    .some((text) => text.toLowerCase().includes(needle))
}
