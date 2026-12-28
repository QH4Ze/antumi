import { MAX_TASK_REPOS } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { itemArchived, itemConversation, type ListItem } from './conversation-list-items'
import { canOpenFile, filesHere, openFile } from './desktop-bridge'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { coreOf, hostOf } from './hosts'
import { projectColorKey } from './project-colors'
import { showError } from './window-store'

// Normalizes path syntax (separators, `.`, `..`, trailing slashes, and Windows drive/UNC casing)
// so equivalent folder strings are detected as duplicates before core checks realpath.
export function canonicalFolderKey(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const slashed = trimmed.replace(/\\/g, '/')
  const unc = slashed.startsWith('//')
  const drive = !unc && /^[A-Za-z]:(?:\/|$)/.test(slashed) ? slashed.slice(0, 2).toLowerCase() : ''
  const body = unc ? slashed.slice(2) : drive ? slashed.slice(2) : slashed
  const rooted = unc || drive !== '' || body.startsWith('/')
  const parts: string[] = []
  for (const segment of body.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (parts.length > 0 && parts.at(-1) !== '..') parts.pop()
      else if (!rooted) parts.push('..')
      continue
    }
    parts.push(segment)
  }
  if (unc) {
    if (parts.length === 0) return ''
    return `//${parts.join('/')}`.toLowerCase()
  }
  if (drive) return parts.length ? `${drive}/${parts.join('/').toLowerCase()}` : `${drive}/`
  if (rooted) return parts.length ? `/${parts.join('/')}` : '/'
  return parts.join('/')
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

// The conversations of a project's rows whose replies nobody has read yet.
export function projectUnseenIds(items: readonly ListItem[]): string[] {
  return items.flatMap((item) => {
    const id = itemArchived(item) ? undefined : itemConversation(item)?.id
    return id && coreOf(hostOf(id)).getState().unseen[id] ? [id] : []
  })
}
