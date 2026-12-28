import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { checkMoveConversationProject, MAX_TASK_REPOS, type Conversation } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import type { ListItem } from '../conversation-list-items'
import { useCore, useHostKey } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { MAX_PROJECT_NAME, setHostPreference, useHostPreferences } from '../host-preferences'
import { hostOf } from '../hosts'
import { t } from '../i18n'
import type { ProjectPlace } from '../merged-projects'
import { projectColorKey } from '../project-colors'
import { placesName, projectFolderName, renameProject } from '../project-names'
import { migrateProjectPreferences, projectSourceFolders, setProjectAdditionalFolders } from '../project-settings'
import { moveSidebarRowToProject } from '../sidebar-order'
import { showError } from '../window-store'
import { parentDir, useProjectLocation } from './ProjectPicker'
import { CloseIcon, FolderIcon, FolderPlusIcon } from './icons'

export function appendSourceFolder(folders: readonly string[], candidate: string): string[] {
  const trimmed = candidate.trim()
  const key = projectColorKey(trimmed)
  if (!trimmed || !key || folders.length >= MAX_TASK_REPOS) return [...folders]
  if (folders.some((folder) => projectColorKey(folder) === key)) return [...folders]
  return [...folders, trimmed]
}

export function removeSourceFolder(folders: readonly string[], target: string): string[] {
  const key = projectColorKey(target)
  return folders.filter((folder) => projectColorKey(folder) !== key && folder !== target)
}

export function partitionMovableConversations(items: readonly ListItem[]): { movable: Conversation[]; fixed: number } {
  const movable: Conversation[] = []
  let fixed = 0
  for (const item of items) {
    if (item.kind === 'conversation' && checkMoveConversationProject(item.conversation) === null && !item.conversation.delegation?.open) {
      movable.push(item.conversation)
    } else {
      fixed++
    }
  }
  return { movable, fixed }
}

export function ProjectEditDialog({
  projectPath,
  places,
  items,
  onClose
}: {
  projectPath: string
  places?: readonly ProjectPlace[]
  items: readonly ListItem[]
  onClose: () => void
}) {
  useOccludesBrowser()
  const host = useHostKey()
  const dialog = useRef<HTMLDialogElement>(null)
  const rpc = useCore((s) => s.rpc)
  const moveProjectSupported = useCore((s) => s.rpc?.features.includes('conversation-move-project') ?? false)
  const location = useProjectLocation()
  const allPlaces = useMemo<readonly ProjectPlace[]>(
    () => places && places.length > 0 ? places : [{ host, project: projectPath }],
    [places, host, projectPath]
  )
  const hadCustomName = useRef(allPlaces.some((place) => projectColorKey(place.project) in useHostPreferences.of(place.host).getState().projectNames))
  const [name, setName] = useState(() => placesName(allPlaces))
  const [nameEdited, setNameEdited] = useState(false)
  const [folders, setFolders] = useState<string[]>(() => projectSourceFolders(host, projectPath))
  const [pathDraft, setPathDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  const nextPrimary = folders[0] ?? null
  const primaryChanged = nextPrimary !== null && projectColorKey(nextPrimary) !== projectColorKey(projectPath)
  const hostItems = useMemo(() => items.filter((item) => (hostOf(item.id) ?? host) === host), [items, host])
  const { movable, fixed } = useMemo(() => partitionMovableConversations(hostItems), [hostItems])

  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>()
    for (const folder of folders) {
      const base = projectFolderName(folder)
      counts.set(base, (counts.get(base) ?? 0) + 1)
    }
    return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([base]) => base))
  }, [folders])

  const updateFolders = (updater: (current: readonly string[]) => string[]) => {
    setError(null)
    setFolders((current) => {
      const next = updater(current)
      if (!nameEdited && !hadCustomName.current && next[0] && projectColorKey(next[0]) !== projectColorKey(current[0] ?? '')) {
        setName(projectFolderName(next[0]))
      }
      return next
    })
  }

  const browse = async () => {
    if (saving || folders.length >= MAX_TASK_REPOS) return
    const last = folders.at(-1)
    const picked = await pickFolder(host, last ? parentDir(last) : parentDir(projectPath))
    if (picked) updateFolders((current) => appendSourceFolder(current, picked))
  }

  const addDraftPath = () => {
    const trimmed = pathDraft.trim()
    if (!trimmed) return
    updateFolders((current) => appendSourceFolder(current, trimmed))
    setPathDraft('')
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !nextPrimary) return
    const extras = folders.slice(1)

    if (!primaryChanged) {
      for (const place of allPlaces) renameProject(place.host, place.project, name)
      setProjectAdditionalFolders(host, projectPath, extras)
      onClose()
      return
    }

    if (movable.length > 0 && (!rpc || !moveProjectSupported)) {
      setError(t('ProjectEditDialog.primaryMoveUnsupported'))
      return
    }

    setSaving(true)
    setError(null)
    try {
      const movedIds: string[] = []
      let firstError: string | null = null
      if (rpc && movable.length > 0) {
        const fromScope = `project:${projectPath}`
        const toScope = `project:${nextPrimary}`
        for (const conversation of movable) {
          try {
            await rpc.call('conversations.moveToProject', { id: conversation.id, projectPath: nextPrimary })
            movedIds.push(conversation.id)
            const order = useHostPreferences.of(host).getState().conversationSidebarOrder
            const updatedOrder = moveSidebarRowToProject(order, fromScope, toScope, conversation.id)
            if (updatedOrder !== order) setHostPreference(host, 'conversationSidebarOrder', updatedOrder)
          } catch (cause) {
            firstError ??= cause instanceof Error ? cause.message : String(cause)
          }
        }
      }

      if (movable.length > 0 && movedIds.length === 0) {
        setError(firstError ?? t('ProjectEditDialog.moveFailed'))
        return
      }

      const remaining = fixed + (movable.length - movedIds.length)
      migrateProjectPreferences(host, projectPath, nextPrimary, { keepSource: remaining > 0 })
      renameProject(host, nextPrimary, name)
      setProjectAdditionalFolders(host, nextPrimary, extras)
      if (remaining > 0) showError(t('ProjectEditDialog.someConversationsRemained', { count: remaining }))
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const moveBlocked = primaryChanged && movable.length > 0 && !moveProjectSupported

  return (
    <dialog
      ref={dialog}
      className="modal project-edit-dialog"
      aria-labelledby="project-edit-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) onClose()
      }}
    >
      <form className="modal-body" onSubmit={(event) => void save(event)}>
        <header className="modal-header">
          <h2 id="project-edit-title">{t('ProjectEditDialog.title')}</h2>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} disabled={saving} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="project-edit-name-field">
          <span className="project-edit-name-icon" aria-hidden="true"><FolderIcon /></span>
          <input
            className="project-edit-name-input"
            value={name}
            maxLength={MAX_PROJECT_NAME}
            placeholder={projectFolderName(nextPrimary ?? projectPath)}
            aria-label={t('ConversationList.projectName')}
            disabled={saving}
            autoFocus
            onChange={(event) => {
              setNameEdited(true)
              setName(event.target.value)
            }}
          />
        </div>

        <div className="project-edit-section">
          <span className="modal-label project-edit-section-label">{t('ProjectEditDialog.sourceFolders')}</span>
          <div className="project-edit-folders" role="list">
            {folders.map((folder) => {
              const base = projectFolderName(folder)
              return (
                <div key={folder} className="project-edit-folder-row" role="listitem" title={folder}>
                  <span className="project-edit-folder-icon" aria-hidden="true"><FolderIcon /></span>
                  <span className="project-edit-folder-name">{base}</span>
                  {duplicateNames.has(base) && <span className="project-edit-folder-location">{location(folder)}</span>}
                  <button
                    type="button"
                    className="icon-button project-edit-folder-remove"
                    aria-label={t('ProjectPicker.remove', { value1: base })}
                    disabled={saving}
                    onClick={() => updateFolders((current) => removeSourceFolder(current, folder))}
                  >
                    <CloseIcon />
                  </button>
                </div>
              )
            })}
            {canPickFolder() ? (
              <button
                type="button"
                className="project-edit-folder-row project-edit-add-button"
                disabled={saving || folders.length >= MAX_TASK_REPOS}
                onClick={() => void browse()}
              >
                <span className="project-edit-folder-icon" aria-hidden="true"><FolderPlusIcon /></span>
                <span className="project-edit-folder-name">{t('ProjectEditDialog.addFolder')}</span>
              </button>
            ) : (
              <div className="project-edit-folder-row project-edit-path-row">
                <span className="project-edit-folder-icon" aria-hidden="true"><FolderPlusIcon /></span>
                <input
                  className="project-edit-path-input mono"
                  value={pathDraft}
                  placeholder={t('ProjectPicker.absoluteProjectPathEGIdeaprojectsApp')}
                  aria-label={t('ProjectPicker.projectPath')}
                  disabled={saving || folders.length >= MAX_TASK_REPOS}
                  onChange={(event) => setPathDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      addDraftPath()
                    }
                  }}
                />
                <button
                  type="button"
                  className="button ghost"
                  disabled={saving || !pathDraft.trim() || folders.length >= MAX_TASK_REPOS}
                  onClick={addDraftPath}
                >
                  {t('ProjectPicker.add')}
                </button>
              </div>
            )}
          </div>
        </div>

        {folders.length === 0 && <p className="project-edit-note">{t('ProjectEditDialog.atLeastOneFolder')}</p>}
        {folders.length > 0 && primaryChanged && (
          <p className="project-edit-note">
            {moveBlocked ? t('ProjectEditDialog.primaryMoveUnsupported') : t('ProjectEditDialog.primaryChangeHint')}
          </p>
        )}
        {error && <p className="modal-error" role="alert">{error}</p>}

        <footer className="modal-footer">
          <button type="button" className="button ghost" disabled={saving} onClick={onClose}>{t('ChatCommandSettings.cancel')}</button>
          <button type="submit" className="button primary" disabled={saving || folders.length === 0 || moveBlocked}>
            {saving ? t('McpSettingsSection.saving') : t('FileEditor.save')}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
