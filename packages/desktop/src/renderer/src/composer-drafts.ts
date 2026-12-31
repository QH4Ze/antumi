import { z } from 'zod'
import type { HostKey } from '../../shared/backend-location'
import { useSyncExternalStore } from 'react'
import { ChatImage, ChatQueued, ChatReference } from '@antumi/protocol'
import type { ChatQuote } from './chat-quotes'
import type { MentionedText } from './chat-mentions'

// Unsent input belongs to the conversation it was written in. The new-conversation page has its
// own slot. Kept locally so changing pages, closing the window, or a renderer reload loses none of
// what the user has typed or attached; a successful send removes it. Images are kept by their ids
// in core's attachment store, which holds them already once uploaded.

// Drafts kept before images were have none.
const Quote = z.object({
  id: z.string(), source: z.string().nullable(), text: z.string(), note: z.string(),
  anchor: z.object({ diff: z.string(), rows: z.array(z.string()) }).optional(),
  image: z.string().optional()
})
const Draft = z.object({
  text: z.string(), mentions: z.array(ChatReference), images: z.array(ChatImage).default([]),
  quotes: z.array(Quote).optional(), queueEdits: z.array(ChatQueued).optional(),
  projects: z.array(z.string()).optional()
}).refine(
  (draft) => draft.mentions.every((mention) => mention.start <= mention.end && mention.end <= draft.text.length)
)
const Drafts = z.record(z.string(), Draft)

const STORAGE_KEY = 'antumi.composer-drafts'
const NEW_CONVERSATION = 'new-conversation'
// projects: those picked for a conversation not started yet; one that is has its own.
export type ComposerDraft = MentionedText & { images: readonly ChatImage[]; quotes?: readonly ChatQuote[]; projects?: readonly string[] }
type StoredDraft = ComposerDraft & { queueEdits?: readonly ChatQueued[] }
const NO_EDITS: readonly ChatQueued[] = []
const listeners = new Set<() => void>()
function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const EMPTY_DRAFT: ComposerDraft = { text: '', mentions: [], images: [] }

function keyOf(conversationId: string | null): string {
  return conversationId === null ? NEW_CONVERSATION : `conversation:${conversationId}`
}

function load(): Record<string, StoredDraft> {
  try {
    const parsed = Drafts.safeParse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}'))
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}

let drafts = load()

// What was typed in another window that shows the same chats is here when its input next opens.
export function followComposerDrafts(): () => void {
  const adopt = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return
    drafts = load()
    listeners.forEach((listener) => listener())
  }
  window.addEventListener('storage', adopt)
  return () => window.removeEventListener('storage', adopt)
}

// The new-conversation page has a slot for each host: what is attached is in that host's core. This
// machine has the one there was before there were several. A draft from then is of the only host there
// is, so on a window without this machine it goes to the host it opens on, once.
const SETTLED_KEY = 'antumi.composer-drafts.by-host'
export function newConversationSlot(host: HostKey, hosts: readonly HostKey[]): string | null {
  const slot = host === 'local' ? null : `new:${host}`
  try {
    if (localStorage.getItem(SETTLED_KEY)) return slot
    localStorage.setItem(SETTLED_KEY, '1')
  } catch {
    return slot
  }
  if (slot !== null && !hosts.includes('local') && !drafts[keyOf(slot)]) {
    const old = composerDraft(null)
    saveComposerDraft(null, EMPTY_DRAFT)
    saveComposerDraft(slot, old)
  }
  return slot
}

export function composerDraft(conversationId: string | null): ComposerDraft {
  return drafts[keyOf(conversationId)] ?? EMPTY_DRAFT
}

export function useComposerDraft(conversationId: string): ComposerDraft {
  const snapshot = () => composerDraft(conversationId)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export function queueEditsOf(conversationId: string | null): readonly ChatQueued[] {
  return drafts[keyOf(conversationId)]?.queueEdits ?? NO_EDITS
}

export function useQueuedEdits(conversationId: string): readonly ChatQueued[] {
  const snapshot = () => queueEditsOf(conversationId)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

function storeDraft(conversationId: string | null, value: ComposerDraft, queueEdits: readonly ChatQueued[], durable: boolean): boolean {
  const key = keyOf(conversationId)
  const { [key]: _removed, ...next } = drafts
  if (value.text || value.images.length || value.quotes?.length || value.projects?.length || queueEdits.length) {
    next[key] = { text: value.text, mentions: value.mentions, images: value.images, quotes: value.quotes, ...(value.projects ? { projects: value.projects } : {}), ...(queueEdits.length ? { queueEdits } : {}) }
  }
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {
    if (durable) return false
  }
  drafts = next
  listeners.forEach((listener) => listener())
  return true
}

export function saveComposerDraft(conversationId: string | null, value: ComposerDraft): void {
  storeDraft(conversationId, value, queueEditsOf(conversationId), false)
}

export function rememberQueuedEdit(id: string, entry: ChatQueued): boolean {
  const pending = queueEditsOf(id)
  return pending.some(({ ref }) => ref === entry.ref) || storeDraft(id, composerDraft(id), [...pending, entry], true)
}

export function forgetQueuedEdit(id: string, ref: string): void {
  const pending = queueEditsOf(id)
  if (pending.some((entry) => entry.ref === ref)) storeDraft(id, composerDraft(id), pending.filter((entry) => entry.ref !== ref), true)
}

// Inserting the recovered content and consuming the withdrawal ref are one storage write.
export function saveComposerEdit(id: string, draft: ComposerDraft, ref?: string): boolean {
  const pending = queueEditsOf(id)
  if (ref === undefined) return storeDraft(id, draft, pending, true)
  if (!pending.some((entry) => entry.ref === ref)) return false
  return storeDraft(id, draft, pending.filter((entry) => entry.ref !== ref), true)
}
