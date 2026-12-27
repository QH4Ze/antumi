import type { HostKey } from '../../shared/backend-location'
import { createHostStore, type CoreState, type HostStore } from './host-store'
import { followLanguageOfUnnamed, showUnnamed } from './unnamed-conversations'
import type { WindowState } from './window-store'

// The hosts (backends) this window shows, each with the store of what it says. There is no "current"
// host to fall back on: whoever reads one names it, by its key or by an id that is on it (hostOf).
const stores = new Map<HostKey, HostStore>()
let keys: readonly HostKey[] = []
// Which hosts' ids a host lists too, left out of its store: a copied data folder has the same ones.
const leftOut = new Map<HostKey, Set<HostKey>>()
const listeners = new Set<() => void>()
// What perHost keeps, to let go of it with a host that leaves.
const kept = new Set<(host: HostKey) => void>()

// No host at all: as one that never connects, with nothing in it, and keeping nothing told to it. What
// was on its way for a host that is gone, or is asked of an id no host has, ends here.
const NOWHERE: HostStore = Object.assign(createHostStore(), { setState: () => {} })

followLanguageOfUnnamed(() => stores.values())

function changed(): void {
  keys = [...stores.keys()]
  for (const listener of [...listeners]) listener()
}

export function registerHost(host: HostKey): HostStore {
  const known = stores.get(host)
  if (known) return known
  const store = createHostStore()
  showUnnamed(store)
  keepOwnIds(host, store)
  stores.set(host, store)
  changed()
  return store
}

// An id is the first host's that lists it, in the order of hostKeys(): one row, and one place its
// actions go. Kept where the stores are written, so whoever reads one host or all of them agrees with
// hostOf. With one host nothing is looked at.
function keepOwnIds(host: HostKey, store: HostStore): void {
  const write = store.setState
  store.setState = (change: Partial<CoreState> | ((state: CoreState) => Partial<CoreState>)) => {
    const held = store.getState()
    const next = typeof change === 'function' ? change(held) : change
    if (stores.size < 2 || next === held) return write(next)
    const all = [...stores]
    const at = all.findIndex(([, each]) => each === store)
    // One let go of already, which nobody reads.
    if (at < 0) return write(next)
    let added = false
    const listed = { ...next, ...without(next, held, (kind, id) => {
      const owner = all.slice(0, at).find(([, each]) => id in each.getState()[kind])
      if (owner) leaveOut(host, owner[0])
      else added ||= !(id in held[kind])
      return owner !== undefined
    }) }
    write(listed)
    // One another host was first to list goes over to this one.
    if (!added) return
    for (const [other, later] of all.slice(at + 1)) {
      const lost = without(later.getState(), null, (kind, id) => {
        const mine = listed[kind]
        return mine !== undefined && id in mine
      })
      if (Object.keys(lost).length === 0) continue
      leaveOut(other, host)
      const { conversations } = lost
      later.setState((s) => ({ ...lost, ...(conversations && { unseen: Object.fromEntries(Object.entries(s.unseen).filter(([id]) => id in conversations)) }) }))
    }
  }
}

type Listed = Pick<CoreState, 'conversations' | 'tasks' | 'squads' | 'discussions'>

// Those of the lists in `next` that are not what is `held`, less what is taken.
function without(next: Partial<Listed>, held: Listed | null, taken: (kind: keyof Listed, id: string) => boolean): Partial<Listed> {
  const less = <T>(kind: keyof Listed, list: Readonly<Record<string, T>> | undefined, known: Readonly<Record<string, T>> | undefined): Record<string, T> | null => {
    if (!list || list === known) return null
    const gone = new Set<string>()
    for (const id in list) if (list[id] !== known?.[id] && taken(kind, id)) gone.add(id)
    return gone.size === 0 ? null : Object.fromEntries(Object.entries(list).filter(([id]) => !gone.has(id)))
  }
  const conversations = less('conversations', next.conversations, held?.conversations)
  const tasks = less('tasks', next.tasks, held?.tasks)
  const squads = less('squads', next.squads, held?.squads)
  const discussions = less('discussions', next.discussions, held?.discussions)
  return { ...(conversations && { conversations }), ...(tasks && { tasks }), ...(squads && { squads }), ...(discussions && { discussions }) }
}

function leaveOut(host: HostKey, owner: HostKey): void {
  leftOut.set(host, (leftOut.get(host) ?? new Set<HostKey>()).add(owner))
}

const toldOf = new Set<string>()

// Whether what a host says of this id is to be ignored: it is another's.
export function isOthers(host: HostKey, id: string): boolean {
  const owner = hostOf(id)
  if (owner === null || owner === host) return false
  leaveOut(host, owner)
  if (import.meta.env.DEV && !toldOf.has(id)) {
    toldOf.add(id)
    console.warn(`[antumi] ${host} speaks of ${id}, which is ${owner}'s; ignored`)
  }
  return true
}

// Told of a host that left something out for one now gone, which is to list what it has again.
const freed = new Set<(host: HostKey) => void>()
export function onIdsFreed(listener: (host: HostKey) => void): () => void {
  freed.add(listener)
  return () => { freed.delete(listener) }
}

// Whoever holds something of a host in a place of the window's own, told before the host goes: its ids
// can still be looked up then.
const leaving = new Set<(host: HostKey) => void>()
export function onHostLeaving(listener: (host: HostKey) => void): () => void {
  leaving.add(listener)
  return () => { leaving.delete(listener) }
}

// Lets go of what the window holds of a host. Its connection is ended first (startHostConnection).
export function removeHost(host: HostKey): void {
  if (!stores.has(host)) return
  for (const tell of [...leaving]) tell(host)
  stores.delete(host)
  for (const forget of kept) forget(host)
  leftOut.delete(host)
  changed()
  for (const [other, owners] of leftOut) if (owners.delete(host)) for (const tell of [...freed]) tell(other)
}

// Every host's store followed from outside React: what each says, and that the list of them changed.
export function followCores(each: (host: HostKey, next: CoreState, previous: CoreState) => void, listChanged: () => void = () => {}): () => void {
  let offStores: (() => void)[] = []
  const follow = () => {
    offStores.forEach((off) => off())
    offStores = [...stores].map(([host, store]) => store.subscribe((next, previous) => each(host, next, previous)))
  }
  follow()
  const offList = subscribeHosts(() => { follow(); listChanged() })
  return () => { offList(); offStores.forEach((off) => off()) }
}

export const hostKeys = (): readonly HostKey[] => keys

export function subscribeHosts(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function coreOf(host: HostKey | null): HostStore {
  return (host === null ? undefined : stores.get(host)) ?? NOWHERE
}

// The host a conversation, task, squad, discussion or terminal is on; null for an id none lists. Ids
// differ between hosts unless a data folder was copied, and then the first to have it is the one
// (keepOwnIds). Looked up in what the stores hold
// rather than in a table beside them: nothing to keep in step, and no cost as they change.
export function hostOf(id: string | null | undefined): HostKey | null {
  if (!id) return null
  for (const [host, store] of stores) {
    const s = store.getState()
    if (s.conversations[id] || s.tasks[id] || s.discussions[id] || s.squads[id] || s.terminals.some((terminal) => terminal.id === id)) return host
  }
  return null
}

// The host of what the window has in front, by what is selected there; null on a page with nothing
// selected, which says nothing of a host.
export function hostInFront(w: WindowState): HostKey | null {
  if (w.section === 'plugin') return w.pluginPage?.host ?? null
  if (w.section === 'conversations') return w.conversationDraft ? w.conversationDraftHost : hostOf(w.selectedConversationId)
  return hostOf(w.section === 'discussions' ? w.selectedDiscussionId : w.section === 'squads' ? w.selectedSquadId : w.selectedId)
}

// One of something for each host, made when first asked for and let go of with the host. `end`: for
// what goes on by itself, as a timer does, or holds something the page would keep.
export function perHost<T>(make: (host: HostKey) => T, end?: (made: T) => void): (host: HostKey) => T {
  const made = new Map<HostKey, T>()
  kept.add((host) => {
    const gone = made.get(host)
    made.delete(host)
    if (gone !== undefined) end?.(gone)
  })
  return (host) => {
    const known = made.get(host)
    if (known !== undefined) return known
    const fresh = make(host)
    if (stores.has(host)) made.set(host, fresh)
    return fresh
  }
}
