import { MAX_TASK_REPOS } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { itemArchived, itemConversation, itemProject, type ListItem } from './conversation-list-items'
import { canOpenFile, filesHere, openFile } from './desktop-bridge'
import { setHostPreference, useHostPreferences } from './host-preferences'
import type { OfHost } from './host-scope'
import { coreOf, hostOf } from './hosts'
import type { ProjectPlace } from './merged-projects'
import { projectColorKey } from './project-colors'
import { showError } from './window-store'

// One key for the ways of writing a folder that core takes as the same. Links, and case outside a
// Windows drive, are left to core: a folder wrongly taken for a repeat would be dropped silently.
export function canonicalFolderKey(raw: string): string {
  const path = raw.trim()
  const root = /^[\\/]{2}/.test(path) ? '//' : /^[\\/]/.test(path) ? '/' : ''
  const parts: string[] = []
  for (const part of path.split(/[\\/]+/)) {
    // Without a root the first part is a drive or ~, which .. cannot leave.
    if (part === '..') { if (parts.length > (root ? 0 : 1)) parts.pop() }
    else if (part && part !== '.') parts.push(part)
  }
  if (!parts.length) return ''
  const key = root + parts.join('/')
  return /^[a-z]:/i.test(key) ? key.toLowerCase() : key
}

function dedupeAdditionalFolders(primaryPath: string, folders: readonly string[]): string[] {
  const seen = new Set<string>()
  const primaryKey = canonicalFolderKey(primaryPath)
  if (primaryKey) seen.add(primaryKey)
  const out: string[] = []
  for (const raw of folders) {
    const folder = raw.trim()
    const key = canonicalFolderKey(folder)
    if (!folder || !key || seen.has(key)) continue
    seen.add(key)
    out.push(folder)
    if (out.length >= MAX_TASK_REPOS - 1) break
  }
  return out
}

export function isProjectPinned(
  host: HostKey,
  path: string,
  pinned: readonly string[] = useHostPreferences.of(host).getState().pinnedProjects
): boolean {
  const key = projectColorKey(path)
  return Boolean(key && pinned.includes(key))
}

export function pinProject(host: HostKey, path: string, pinned: boolean): void {
  const key = projectColorKey(path)
  if (!key) return
  const current = useHostPreferences.of(host).getState().pinnedProjects
  setHostPreference(host, 'pinnedProjects', pinned ? [...new Set([...current, key])] : current.filter((each) => each !== key))
}

export function projectAdditionalFolders(
  host: HostKey,
  primaryPath: string,
  saved: Readonly<Record<string, readonly string[]>> = useHostPreferences.of(host).getState().projectSourceFolders
): string[] {
  const key = projectColorKey(primaryPath)
  if (!key) return []
  return dedupeAdditionalFolders(primaryPath, saved[key] ?? [])
}

export function setProjectAdditionalFolders(host: HostKey, primaryPath: string, folders: readonly string[]): void {
  const key = projectColorKey(primaryPath)
  if (!key) return
  const cleaned = dedupeAdditionalFolders(primaryPath, folders)
  const next = { ...useHostPreferences.of(host).getState().projectSourceFolders }
  if (cleaned.length === 0) delete next[key]
  else next[key] = cleaned
  setHostPreference(host, 'projectSourceFolders', next)
}

export function canOpenProjectFolder(host: HostKey): boolean {
  return typeof window !== 'undefined' && canOpenFile() && filesHere(host)
}

export async function openProjectFolder(host: HostKey, path: string): Promise<void> {
  const error = await openFile(host, path)
  if (error) showError(error)
}

// Picks the active host/path for a merged project so creating conversations, editing folders,
// and opening project configuration all target the same online computer (falling back to the lead).
export function activeProjectPlace(
  places: readonly ProjectPlace[],
  isOffline: (host: HostKey) => boolean
): ProjectPlace | undefined {
  return places.find((place) => !isOffline(place.host)) ?? places[0]
}

// The conversations of a project's rows whose replies nobody has read yet.
export function projectUnseenIds(items: readonly ListItem[]): string[] {
  return items.flatMap((item) => {
    const id = itemArchived(item) ? undefined : itemConversation(item)?.id
    return id && coreOf(hostOf(id)).getState().unseen[id] ? [id] : []
  })
}

// The same for all of a project's rows on the computers listed, wherever the list has them: pinned
// ones are in a group of their own, and a search leaves out what it did not find.
export function projectPlacesUnseenIds(places: readonly ProjectPlace[], rows: readonly OfHost<{ items: readonly ListItem[] }>[]): string[] {
  return places.flatMap(({ host, project }) =>
    projectUnseenIds(rows.find((each) => each.host === host)?.value.items.filter((item) => itemProject(item) === project) ?? []))
}
