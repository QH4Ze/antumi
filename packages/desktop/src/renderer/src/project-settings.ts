import { MAX_TASK_REPOS } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { itemArchived, itemConversation, type ListItem } from './conversation-list-items'
import { markRoutineRunSeen } from './core-store'
import { canOpenFile, filesHere, openFile } from './desktop-bridge'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { coreOf, hostOf } from './hosts'
import { projectColorKey, setProjectColor } from './project-colors'
import { showError } from './window-store'

function dedupeAdditionalFolders(primaryPath: string, folders: readonly string[]): string[] {
  const seen = new Set<string>()
  const primaryKey = projectColorKey(primaryPath)
  if (primaryKey) seen.add(primaryKey)
  const out: string[] = []
  for (const raw of folders) {
    const folder = raw.trim()
    const key = projectColorKey(folder)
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

export function projectSourceFolders(
  host: HostKey,
  primaryPath: string,
  saved: Readonly<Record<string, readonly string[]>> = useHostPreferences.of(host).getState().projectSourceFolders
): string[] {
  return [primaryPath, ...projectAdditionalFolders(host, primaryPath, saved)]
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

// Carry pin, colour, source folders and manual project order when a project's primary folder changes.
export function migrateProjectPreferences(host: HostKey, fromPath: string, toPath: string, { keepSource = false }: { keepSource?: boolean } = {}): void {
  const fromKey = projectColorKey(fromPath)
  const toKey = projectColorKey(toPath)
  if (!fromKey || !toKey || fromKey === toKey) return
  const state = useHostPreferences.of(host).getState()

  if (state.pinnedProjects.includes(fromKey)) {
    const nextPinned: string[] = []
    for (const entry of state.pinnedProjects) {
      if (entry === fromKey) {
        if (keepSource) nextPinned.push(fromKey)
        if (!nextPinned.includes(toKey)) nextPinned.push(toKey)
      } else if (entry !== toKey || !nextPinned.includes(toKey)) {
        nextPinned.push(entry)
      }
    }
    setHostPreference(host, 'pinnedProjects', [...new Set(nextPinned)])
  }

  const fromColor = state.projectColors[fromKey]
  if (fromColor && !state.projectColors[toKey]) {
    setProjectColor(host, toPath, fromColor)
    if (!keepSource) setProjectColor(host, fromPath, 'default')
  }

  if (!keepSource && fromKey in state.projectNames) {
    const nextNames = { ...state.projectNames }
    delete nextNames[fromKey]
    setHostPreference(host, 'projectNames', nextNames)
  }

  if (!keepSource && fromKey in state.projectSourceFolders) {
    const nextFolders = { ...state.projectSourceFolders }
    delete nextFolders[fromKey]
    setHostPreference(host, 'projectSourceFolders', nextFolders)
  }

  const fromGroup = `project:${fromPath}`
  const toGroup = `project:${toPath}`
  if (state.conversationSidebarOrder.projects.includes(fromGroup)) {
    const projects: string[] = []
    for (const entry of state.conversationSidebarOrder.projects) {
      if (entry === fromGroup) {
        if (keepSource) projects.push(fromGroup)
        if (!projects.includes(toGroup)) projects.push(toGroup)
      } else if (entry !== toGroup || !projects.includes(toGroup)) {
        projects.push(entry)
      }
    }
    setHostPreference(host, 'conversationSidebarOrder', { ...state.conversationSidebarOrder, projects: [...new Set(projects)] })
  }
}

export function canOpenProjectFolder(host: HostKey): boolean {
  return typeof window !== 'undefined' && canOpenFile() && filesHere(host)
}

export async function openProjectFolder(host: HostKey, path: string): Promise<void> {
  const error = await openFile(host, path)
  if (error) showError(error)
}

export function projectUnseenIds(items: readonly ListItem[], unseenByHost?: ReadonlyMap<HostKey, Readonly<Record<string, true>>>): string[] {
  const ids: string[] = []
  for (const item of items) {
    if (itemArchived(item)) continue
    const conversation = itemConversation(item)
    if (!conversation) continue
    const host = hostOf(conversation.id) ?? 'local'
    const unseen = unseenByHost?.get(host) ?? coreOf(host).getState().unseen
    if (unseen[conversation.id]) ids.push(conversation.id)
  }
  return ids
}

export function markProjectConversationsRead(conversationIds: readonly string[]): void {
  if (conversationIds.length === 0) return
  const byHost = new Map<HostKey, Set<string>>()
  for (const id of conversationIds) {
    const host = hostOf(id) ?? 'local'
    const set = byHost.get(host) ?? new Set<string>()
    set.add(id)
    byHost.set(host, set)
  }
  for (const [host, targets] of byHost) {
    coreOf(host).setState((state) => {
      let changed = false
      const entries = Object.entries(state.unseen).filter(([id]) => {
        if (!targets.has(id)) return true
        changed = true
        return false
      })
      return changed ? { unseen: Object.fromEntries(entries) } : state
    })
    for (const id of targets) markRoutineRunSeen(id)
  }
}
