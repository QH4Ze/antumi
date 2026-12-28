import { useEffect, useRef, useState, type FormEvent } from 'react'
import { MAX_TASK_REPOS } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { useHostKey } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { MAX_PROJECT_NAME } from '../host-preferences'
import { t } from '../i18n'
import type { ProjectPlace } from '../merged-projects'
import { placesName, projectFolderName, renameProject } from '../project-names'
import { canonicalFolderKey, projectAdditionalFolders, setProjectAdditionalFolders } from '../project-settings'
import { parentDir, useProjectLocation } from './ProjectPicker'
import { NamedTitle } from './HostPicker'
import { CloseIcon, FolderIcon, FolderPlusIcon } from './icons'

export function appendSourceFolder(folders: readonly string[], candidate: string): string[] {
  const trimmed = candidate.trim()
  const key = canonicalFolderKey(trimmed)
  if (!trimmed || !key || folders.length >= MAX_TASK_REPOS) return [...folders]
  if (folders.some((folder) => canonicalFolderKey(folder) === key)) return [...folders]
  return [...folders, trimmed]
}

export function folderListChanged(initial: readonly string[], next: readonly string[]): boolean {
  return initial.length !== next.length || initial.some((folder, index) => folder !== next[index])
}

// A project's name in the lists, and the folders its ＋ brings along. Its own folder is what makes it
// that project, so it stays: a conversation moved to another folder loses its agent's session.
export function ProjectEditDialog({ projectPath, places, onClose }: {
  projectPath: string
  places: readonly ProjectPlace[]
  onClose: () => void
}) {
  useOccludesBrowser()
  const host = useHostKey()
  const dialog = useRef<HTMLDialogElement>(null)
  const location = useProjectLocation()
  const [shownName] = useState(() => placesName(places))
  const [name, setName] = useState(shownName)
  const [initialAdditional] = useState<string[]>(() => projectAdditionalFolders(host, projectPath))
  const [folders, setFolders] = useState<string[]>(() => [projectPath, ...initialAdditional])
  const [pathDraft, setPathDraft] = useState('')
  const full = folders.length >= MAX_TASK_REPOS

  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  const browse = async () => {
    const picked = await pickFolder(host, parentDir(folders.at(-1) ?? projectPath))
    if (picked) setFolders((current) => appendSourceFolder(current, picked))
  }

  const addDraftPath = () => {
    setFolders((current) => appendSourceFolder(current, pathDraft))
    setPathDraft('')
  }

  const save = (event: FormEvent) => {
    event.preventDefault()
    // Its places on other computers may be folders of another name: only a name the user changed goes to all.
    if (name.trim() !== shownName) for (const place of places) renameProject(place.host, place.project, name)
    const nextAdditional = appendSourceFolder(folders, pathDraft).slice(1)
    if (folderListChanged(initialAdditional, nextAdditional)) setProjectAdditionalFolders(host, projectPath, nextAdditional)
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="modal project-edit-dialog"
      aria-labelledby="project-edit-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <form className="modal-body" onSubmit={save}>
        <header className="modal-header">
          <NamedTitle id="project-edit-title">{t('ProjectEditDialog.title')}</NamedTitle>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="project-edit-name-field">
          <span className="project-edit-name-icon" aria-hidden="true"><FolderIcon /></span>
          <input
            className="project-edit-name-input"
            value={name}
            maxLength={MAX_PROJECT_NAME}
            placeholder={projectFolderName(projectPath)}
            aria-label={t('ConversationList.projectName')}
            autoFocus
            onFocus={(event) => event.target.select()}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="project-edit-section">
          <span className="modal-label project-edit-section-label">{t('ProjectEditDialog.sourceFolders')}</span>
          <div className="project-edit-folders" role="list">
            {folders.map((folder, index) => {
              const base = projectFolderName(folder)
              return (
                <div key={folder} className="project-edit-folder-row" role="listitem" title={folder}>
                  <span className="project-edit-folder-icon" aria-hidden="true"><FolderIcon /></span>
                  <span className="project-edit-folder-name">{base}</span>
                  <span className="project-edit-folder-location">{location(folder)}</span>
                  {index === 0
                    ? <span className="project-edit-folder-main">{t('ProjectEditDialog.mainFolder')}</span>
                    : <button
                      type="button"
                      className="icon-button project-edit-folder-remove"
                      aria-label={t('ProjectPicker.remove', { value1: base })}
                      onClick={() => setFolders((current) => current.filter((each) => each !== folder))}
                    >
                      <CloseIcon />
                    </button>}
                </div>
              )
            })}
            {canPickFolder() ? (
              <button
                type="button"
                className="project-edit-folder-row project-edit-add-button"
                disabled={full}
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
                  disabled={full}
                  onChange={(event) => setPathDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && pathDraft.trim()) {
                      event.preventDefault()
                      addDraftPath()
                    }
                  }}
                />
                <button
                  type="button"
                  className="button ghost"
                  disabled={!pathDraft.trim() || full}
                  onClick={addDraftPath}
                >
                  {t('ProjectPicker.add')}
                </button>
              </div>
            )}
          </div>
        </div>

        <p className="project-edit-note">{t('ProjectEditDialog.addedFoldersHint')}</p>

        <footer className="modal-footer">
          <button type="button" className="button ghost" onClick={onClose}>{t('ChatCommandSettings.cancel')}</button>
          <button type="submit" className="button primary">{t('FileEditor.save')}</button>
        </footer>
      </form>
    </dialog>
  )
}
