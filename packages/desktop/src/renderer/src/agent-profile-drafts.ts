import type { HostKey } from '../../shared/backend-location'
import { useHostPreferences } from './host-preferences'
import { useHostKey } from './host-scope'
import { hostItemKey, readHostItem, readJson, writeHostItem } from './host-storage'
import { perHost } from './hosts'
import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { z } from 'zod'
import { AgentProfileFields, type AgentKind, type AgentProfile } from '@antumi/protocol'

// Empty names are valid drafts, but never valid saved profiles.
const DraftFields = AgentProfileFields.extend({ name: z.string().max(60) })
type Drafts = Record<string, z.infer<typeof DraftFields>>
const ITEM = 'agent-profile-drafts'
// Each host's own: a new agent's draft names the providers, skills and other agents of the host it is
// written on. from: where they were read, which changes when the host's id is learned.
const kept = perHost((): { drafts: Drafts; from: string | null; storable: boolean } => ({ drafts: {}, from: null, storable: true }))

function draftsOf(host: HostKey) {
  const held = kept(host)
  const from = hostItemKey(host, ITEM)
  // What could not be stored is held here alone, so it is not read over.
  if (held.from === from || !held.storable) return held
  held.from = from
  held.drafts = {}
  const record = z.record(z.string(), z.unknown()).safeParse(readJson(readHostItem(host, ITEM, 'antumi.agent-profile-drafts')))
  for (const [id, value] of Object.entries(record.data ?? {})) {
    const entry = DraftFields.safeParse(value)
    if (entry.success) held.drafts[id] = entry.data
  }
  return held
}

export function readProfileDraft(host: HostKey, key: string): AgentProfileFields | null {
  return draftsOf(host).drafts[key] ?? null
}

export function saveProfileDraft(host: HostKey, key: string, fields: AgentProfileFields | null): boolean {
  const held = draftsOf(host)
  const { [key]: _removed, ...rest } = held.drafts
  held.drafts = fields === null ? rest : { ...rest, [key]: DraftFields.parse(fields) }
  try {
    writeHostItem(host, ITEM, JSON.stringify(held.drafts))
    held.storable = true
  } catch {
    held.storable = false
  }
  return held.storable
}

export function profileFieldsEqual(a: AgentProfileFields, b: AgentProfileFields): boolean {
  return JSON.stringify(DraftFields.parse(a)) === JSON.stringify(DraftFields.parse(b))
}

export const profileCopyDraftKey = (sourceId: string): string => `copy:${sourceId}`
export const profileProposalDraftKey = (requestId: string): string => `proposal:${requestId}`
export const PROFILE_IMPORT_DRAFT_KEY = 'import'
export const PROFILE_DRAFTED_KEY = 'drafted'

export function useAgentProfileDraft(profile: AgentProfile | null, seed: AgentProfileFields | null, template: string | undefined, agent: AgentKind, copyFrom?: string | null, draftKey?: string) {
  const host = useHostKey()
  const key = useRef(draftKey ?? (copyFrom ? profileCopyDraftKey(copyFrom) : profile?.id ?? `new:${template ?? seed?.name ?? 'blank'}`))
  const baseline = useRef<AgentProfileFields>(profile ?? seed ?? { name: '', agent, capability: 'readOnly', modelProvider: useHostPreferences.of(host).getState().defaultProviders[agent] ?? null })
  const stored = useRef(readProfileDraft(host, key.current))
  const [fields, updateFields] = useState<AgentProfileFields>(() => stored.current ?? baseline.current)
  const current = useRef(fields)
  const [persisted, setPersisted] = useState(() => draftsOf(host).storable)
  const setFields: Dispatch<SetStateAction<AgentProfileFields>> = useCallback((next) => {
    const value = typeof next === 'function' ? next(current.current) : next
    current.current = value
    setPersisted(saveProfileDraft(host, key.current, profileFieldsEqual(value, baseline.current) ? null : value))
    stored.current = readProfileDraft(host, key.current)
    updateFields(value)
  }, [host])
  const commit = (saved: AgentProfileFields, profileId?: string) => {
    baseline.current = saved
    current.current = saved
    // A save can finish after this form closed and another form changed the draft.
    if (readProfileDraft(host, key.current) === stored.current) saveProfileDraft(host, key.current, null)
    stored.current = null
    if (profileId) key.current = profileId
    updateFields(saved)
  }
  // Normalizes initial defaults (such as dropping an unavailable imported model once its catalog
  // arrives) without marking an untouched form dirty or overwriting edits the user already made.
  const replaceBaseline = useCallback((updater: (current: AgentProfileFields) => AgentProfileFields) => {
    const previous = current.current
    const next = updater(previous)
    const nextBaseline = updater(baseline.current)
    if (profileFieldsEqual(next, previous) && profileFieldsEqual(nextBaseline, baseline.current)) return
    const rendered = next === previous ? { ...next } : next
    baseline.current = nextBaseline
    current.current = rendered
    const dirtyNow = !profileFieldsEqual(rendered, nextBaseline)
    if (dirtyNow || stored.current !== null) {
      setPersisted(saveProfileDraft(host, key.current, dirtyNow ? rendered : null))
      stored.current = readProfileDraft(host, key.current)
    }
    updateFields(rendered)
  }, [host])
  return {
    fields, setFields, replaceBaseline, persisted,
    dirty: !profileFieldsEqual(fields, baseline.current),
    commit,
    reset: () => commit(baseline.current)
  }
}
