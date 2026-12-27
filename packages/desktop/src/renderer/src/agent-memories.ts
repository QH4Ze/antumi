import { createContext, useContext, useEffect, useState } from 'react'
import { MAX_PENDING_MEMORIES, MAX_REVIEW_PENDING, RpcError, memoryReplaced, withAccepted, type AgentCall, type AgentMemory, type ChatItem, type Conversation, type MemoryGroup, type MemoryHistoryRecord, type MemoryScope, type MemoryUndoResult, type RpcConnection } from '@antumi/protocol'
import { changeAgentMemories, useAgentMemorySupported, useCore, watchAgentMemories, type AgentMemoryList, useHostKey } from './core-store'
import { getLanguage, t } from './i18n'
import { dayWithWeekday, reasonText } from './labels'
import { memoryNoteProfile, memoryWrite, type MemoryStanding } from './memory-tool-presentation'
import type { HostKey } from '../../shared/backend-location'

export { memoryGroups, memoryProjectName, memoryProjectNames, memoryReplaced, withAccepted, type MemoryGroup } from '@antumi/protocol'

// A saved agent's memory as the app shows it: core keeps it and every rule of it (agent-memory.ts
// in protocol), and this only reads it into the groups a person looks through.

// An agent's memory, asked of core by the first thing to show it and kept current from then on.
// Null until core answers, where core keeps none, and for an agent that is not a saved one.
export function useAgentMemories(profileId: string | null): AgentMemoryList | null {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  const supported = useAgentMemorySupported()
  useEffect(() => {
    if (rpc && supported && profileId) watchAgentMemories(host, rpc, profileId)
  }, [rpc, supported, profileId, host])
  return useCore((s) => (supported && profileId ? s.agentMemories[profileId] ?? null : null))
}

// Why core's latest listing of it failed, while it has not been asked again.
export function useAgentMemoriesProblem(profileId: string): string | null {
  return useCore((s) => s.agentMemoryProblems[profileId] ?? null)
}

// Whether the review stands still for its own proposals waiting on the user, as core decides it
// (AgentMemoryService.reviewBasis).
export function reviewHeld(list: Pick<AgentMemoryList, 'memories' | 'enabled' | 'review'>): boolean {
  return list.enabled && list.review === true && list.memories.filter((memory) => memory.origin === 'review' && memory.status === 'pending').length >= MAX_REVIEW_PENDING
}

// An agent's history, newest first, read again whenever its memory changes while it is shown.
// records null until core answers; problem: why its latest reading failed.
export function useMemoryHistory(profileId: string, limit: number): { records: MemoryHistoryRecord[] | null; problem: string | null; retry: () => void } {
  const rpc = useCore((s) => s.rpc)
  const [asked, setAsked] = useState(0)
  const [read, setRead] = useState<{ records: MemoryHistoryRecord[] | null; problem: string | null }>({ records: null, problem: null })
  useEffect(() => {
    if (!rpc) return
    let latest = 0
    const load = async () => {
      const asking = ++latest
      try {
        const { records } = await rpc.call('agentMemories.history', { profileId, limit })
        if (asking === latest) setRead({ records, problem: null })
      } catch (error) {
        if (asking === latest) setRead((current) => ({ ...current, problem: memoryProblemText(error) }))
      }
    }
    void load()
    const off = rpc.on('agentMemories.changed', (changed) => { if (changed.profileId === profileId) void load() })
    return () => { latest = -1; off() }
  }, [rpc, profileId, limit, asked])
  return { ...read, retry: () => setAsked((count) => count + 1) }
}

// The history by the day each was done, as it is read: newest first.
export function memoryHistoryDays(records: readonly MemoryHistoryRecord[], now: number): { label: string; records: MemoryHistoryRecord[] }[] {
  const days = new Map<string, MemoryHistoryRecord[]>()
  for (const record of records) {
    const day = new Date(record.at).toDateString()
    days.set(day, [...(days.get(day) ?? []), record])
  }
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  return [...days].map(([day, own]) => ({
    label: day === today.toDateString() ? t('usageFormat.thisDay') : day === yesterday.toDateString() ? t('labels.yesterday') : dayWithWeekday(new Date(day)),
    records: own
  }))
}

// What the user is told of an undo that did not do all of it, in one line; null when it did.
export function undoShortfall({ record, skipped }: MemoryUndoResult): string | null {
  if (skipped.length === 0) return null
  const reasons = [...new Set(skipped.map(({ reason }) => t(`AgentMemories.undoSkip.${reason}`)))].join(' · ')
  return record ? t('AgentMemories.undoPartly', { count: skipped.length, reasons }) : t('AgentMemories.undoNothing', { reasons })
}

// Takes back one action of the history; shortfall: what to say where not all of it was done.
export async function undoAgentMemory(rpc: RpcConnection | null, id: number): Promise<{ shortfall: string | null }> {
  if (!rpc) return { shortfall: t('coreStore.notConnectedToAntumiCore') }
  try {
    return { shortfall: undoShortfall(await rpc.call('agentMemories.undo', { id })) }
  } catch (error) {
    const reason = error instanceof RpcError ? error.reason : null
    return { shortfall: reason === 'memory-full' ? t('AgentMemories.undoFull')
      : reason === 'memory-pending-full' ? t('AgentMemories.undoPendingFull', { count: MAX_PENDING_MEMORIES })
      : reason === 'memory-review-full' ? t('AgentMemories.undoReviewFull', { count: MAX_REVIEW_PENDING }) : memoryProblemText(error) }
  }
}

// Where a new entry may go: everywhere, or a project the agent already remembers something of,
// waiting ones included.
export function memoryScopes(memories: readonly AgentMemory[]): (string | null)[] {
  return [null, ...new Set(memories.flatMap((memory) => memory.project ?? []))]
}

// Where focus goes once an entry is deleted: the entry now in its place, else the one before it,
// by its words. Never a control that deletes or accepts, which the next key or click would set off
// on an entry the user did not mean. Null when it was the last.
export function memoryAfter(shown: readonly Pick<AgentMemory, 'id'>[], removed: string): string | null {
  const at = shown.findIndex((each) => each.id === removed)
  return (shown[at + 1] ?? shown[at - 1])?.id ?? null
}

// The second click of a double click. The first has already taken its entry away and the list has
// moved up under the pointer, so this one would land on a neighbour.
export function repeatedClick(event: { detail: number }): boolean {
  return event.detail > 1
}

// Which entry is being written once another is asked for (an entry's id, or 'new'): the one
// asked for, unless the one open holds words not yet kept. Those stay, and the form says so.
export function writingNext(open: string | null, unsaved: boolean, asked: string): { writing: string; held: boolean } {
  return open !== null && open !== asked && unsaved ? { writing: open, held: true } : { writing: asked, held: false }
}

// A scope this close to its limit has room for an entry or two at most.
const NEARLY_FULL = 0.9
export function memoryNearlyFull(group: Pick<MemoryGroup, 'used' | 'capacity'>): boolean {
  return group.used >= group.capacity * NEARLY_FULL
}

export function memoryCount(count: number): string {
  return count.toLocaleString(getLanguage())
}

// What a delegation left in its agent's memory, in use and still waiting: null when nothing.
export function callMemories(memories: readonly AgentMemory[], callId: string): { kept: number; waiting: number } | null {
  const own = memories.filter((memory) => memory.source?.callId === callId)
  const waiting = own.filter((memory) => memory.status === 'pending').length
  return own.length > 0 ? { kept: own.length - waiting, waiting } : null
}

export function callMemoriesText({ kept, waiting }: { kept: number; waiting: number }): string {
  if (waiting === 0) return t('AgentMemories.callKept', { count: kept })
  return kept === 0 ? t('AgentMemories.callWaiting', { count: waiting }) : t('AgentMemories.callKeptAndWaiting', { kept, waiting })
}

// The project a conversation works in, to offer as where an entry applies: its first that is not
// only there to be read. core files the entry under that project's main checkout. A guess at what
// core decides, for where core cannot be asked (callNotePlace).
export function workedInProject(conversation: Pick<Conversation, 'projectPaths' | 'referencePaths'> | undefined): string | null {
  const paths = conversation?.projectPaths ?? []
  return paths.find((path) => !conversation?.referencePaths?.includes(path)) ?? paths[0] ?? null
}

// Where an entry the user leaves with a call's agent may apply, and where it does unless they say:
// project is null where only everywhere is on offer.
export type NotePlace = { project: string | null; scope: MemoryScope }

// As core works it out for the conversation the agent ran the call in (agentMemories.scope): the
// project its own entries from that run are kept under, and where its writes went by default,
// which is everywhere for a conversation with several projects. Where core does not answer for
// that agent (an older core, a conversation since deleted), the calling conversation's project as
// this app reads it, as before.
export async function callNotePlace(rpc: RpcConnection | null, call: Pick<AgentCall, 'conversationId'> & { profile: Pick<AgentCall['profile'], 'id'> }, caller: Pick<Conversation, 'projectPaths' | 'referencePaths'> | undefined): Promise<NotePlace> {
  const told = await rpc?.call('agentMemories.scope', { conversationId: call.conversationId }).catch(() => null) ?? null
  if (told?.profileId === call.profile.id) return { project: told.project, scope: told.project === null ? 'everywhere' : told.defaultScope }
  const project = workedInProject(caller)
  return { project, scope: project === null ? 'everywhere' : 'project' }
}

// The saved agent a conversation runs as, whose memory its agent's own writes go to: null for a
// conversation that is no agent's.
export const ChatMemoryOwner = createContext<string | null>(null)

// A write core held for the user, where its call is shown. standing: null until core has listed
// that agent's memory. replaced: the entry in use that accepting it does away with.
export type HeldMemory = { profileId: string; id: string; standing: MemoryStanding | null; replaced: AgentMemory | null }

// How a held write stands in its agent's memory as core lists it now.
export function heldMemory(profileId: string, id: string, list: Pick<AgentMemoryList, 'memories'> | null): HeldMemory {
  const entry = list?.memories.find((each) => each.id === id)
  if (!list) return { profileId, id, standing: null, replaced: null }
  if (!entry) return { profileId, id, standing: 'gone', replaced: null }
  return entry.status === 'active' ? { profileId, id, standing: 'accepted', replaced: null } : { profileId, id, standing: 'waiting', replaced: memoryReplaced(list.memories, entry) }
}

type MemoryCall = Pick<Extract<ChatItem, { kind: 'tool' }>, 'name' | 'input' | 'output' | 'status'>

// The writes among these calls that core held, each as it stands now, for the rows that show them.
// Only what the user can act on: a write to a saved agent's memory, on a core that keeps one. A
// caller's entry is its agent's; the conversation's own agent's is the rest (ChatMemoryOwner).
export function useHeldMemories<Call extends MemoryCall>(tools: readonly Call[]): ReadonlyMap<Call, HeldMemory> {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  const supported = useAgentMemorySupported()
  const owner = useContext(ChatMemoryOwner)
  const saved = useCore((s) => s.agentProfiles)
  const lists = useCore((s) => s.agentMemories)
  const held = supported ? tools.flatMap((tool) => {
    const write = memoryWrite(tool)
    const profileId = write?.pending ? memoryNoteProfile(tool) ?? owner : null
    return write && profileId && saved[profileId] ? [{ tool, profileId, id: write.id }] : []
  }) : []
  const asked = [...new Set(held.map((each) => each.profileId))].join(' ')
  useEffect(() => {
    if (rpc) for (const profileId of asked.split(' ').filter(Boolean)) watchAgentMemories(host, rpc, profileId)
  }, [rpc, asked, host])
  return new Map(held.map(({ tool, profileId, id }) => [tool, heldMemory(profileId, id, lists[profileId] ?? null)]))
}

// A held entry put to use from where its call is shown, the list changed as the agent's own page
// would change it. One already accepted comes back as it is; one deleted since leaves the list
// here too, and its row says so. Anything else core refused (its scope is full) is said in words.
export async function acceptAgentMemory(host: HostKey, rpc: RpcConnection | null, { profileId, id }: Pick<HeldMemory, 'profileId' | 'id'>): Promise<{ problem: string | null }> {
  if (!rpc) return { problem: t('coreStore.notConnectedToAntumiCore') }
  try {
    const accepted = await rpc.call('agentMemories.accept', { id })
    changeAgentMemories(host, profileId, (list) => {
      const waiting = list.memories.find((each) => each.id === id)
      return waiting ? { ...list, memories: withAccepted(list.memories, waiting, accepted) } : list
    })
    return { problem: null }
  } catch (error) {
    if (error instanceof RpcError && error.reason === 'memory-not-found') changeAgentMemories(host, profileId, (list) => ({ ...list, memories: list.memories.filter((each) => each.id !== id) }))
    return { problem: memoryProblemText(error) }
  }
}

// Why core refused, in words for the form the entry was typed in rather than a toast over the page.
export function memoryProblemText(error: unknown): string {
  if (error instanceof RpcError && error.reason) return reasonText(error.reason, error.message)
  return error instanceof Error ? error.message : String(error)
}

// The user's own entry, new or the one named rewritten, shown at once where it was kept; else why
// core refused it.
export async function saveAgentMemory(host: HostKey, rpc: RpcConnection | null, entry: { profileId: string; id?: string; text: string; project: string | null }): Promise<{ problem: string | null }> {
  if (!rpc) return { problem: t('coreStore.notConnectedToAntumiCore') }
  try {
    const saved = await rpc.call('agentMemories.save', entry)
    changeAgentMemories(host, entry.profileId, (list) => ({ ...list, memories: list.memories.some((each) => each.id === saved.id) ? list.memories.map((each) => (each.id === saved.id ? saved : each)) : [...list.memories, saved] }))
    return { problem: null }
  } catch (error) {
    return { problem: memoryProblemText(error) }
  }
}
