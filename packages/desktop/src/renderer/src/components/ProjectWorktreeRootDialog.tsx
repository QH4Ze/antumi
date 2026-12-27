import { t } from '../i18n'
import { useEffect, useRef, useState } from 'react'
import { RpcError } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCore, useHostKey } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { coreOf } from '../hosts'
import { reasonText } from '../labels'
import { CloseIcon } from './icons'
import { NamedTitle } from './HostPicker'

// A project's own worktree location, kept on this computer with the other chat settings: a path
// relative to the project (read from the project) or an absolute one. Saving sends the whole map,
// as the map comes back from core, so leaving a project out goes back to the global location.
export function ProjectWorktreeRootDialog({ projectPath, name, onClose }: { projectPath: string; name: string; onClose: () => void }) {
  const host = useHostKey()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const rpc = useCore((s) => s.rpc)
  const override = useCore((s) => s.chatSettings?.projectWorktreeRoots?.[projectPath])
  const globalRoot = useCore((s) => s.chatSettings?.worktreeRoot ?? null)
  const [value, setValue] = useState(override ?? '')
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const effectiveRoot = override ?? globalRoot ?? rpc?.worktreesDefault ?? ''
  useEffect(() => { dialog.current?.showModal(); return () => dialog.current?.close() }, [])

  const save = async (root: string) => {
    if (!rpc || saving) return
    setProblem(null)
    setSaving(true)
    try {
      const settings = coreOf(host).getState().chatSettings
      const roots = { ...(settings?.projectWorktreeRoots ?? {}) }
      const trimmed = root.trim()
      if (trimmed) roots[projectPath] = trimmed
      else delete roots[projectPath]
      const saved = await rpc.call('system.setChatSettings', { projectWorktreeRoots: roots })
      coreOf(host).setState({ chatSettings: saved })
      onClose()
    } catch (error) {
      setProblem(error instanceof RpcError && error.reason ? reasonText(error.reason, error.message) : error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }
  const browse = async () => {
    const picked = await pickFolder(host, value.trim() || effectiveRoot, t('WorktreeRootSettings.choose'))
    if (picked) setValue(picked)
  }

  return <dialog ref={dialog} className="modal project-config-dialog" aria-labelledby="project-worktree-root-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
    <form className="modal-body" onSubmit={(event) => { event.preventDefault(); void save(value) }}>
      <header className="modal-header"><NamedTitle id="project-worktree-root-title">{t('WorktreeRootSettings.label')}</NamedTitle><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button></header>
      <p className="project-trust-path">{name} · {projectPath}</p>
      <p className="project-trust-note">{t('ProjectWorktreeRootDialog.hint')}</p>
      <label className="modal-field">
        <span className="modal-label">{t('WorktreeRootSettings.label')}</span>
        <input className="input mono" value={value} onChange={(event) => setValue(event.target.value)} placeholder=".antumi/worktrees" spellCheck={false} disabled={saving} />
      </label>
      <span className="worktree-root-actions">
        {canPickFolder() && <button type="button" className="button" onClick={() => void browse()} disabled={saving}>{t('WorktreeRootSettings.choose')}</button>}
        {override !== undefined && <button type="button" className="button" onClick={() => void save('')} disabled={saving}>{t('ProjectWorktreeRootDialog.followGlobal')}</button>}
      </span>
      <p className="worktree-root-path mono" title={effectiveRoot}>{t('ProjectWorktreeRootDialog.current', { path: effectiveRoot })}</p>
      {problem && <p className="settings-note danger" role="alert">{problem}</p>}
      <footer className="modal-footer"><button type="button" className="button ghost" onClick={onClose} disabled={saving}>{t('ChatCommandSettings.cancel')}</button><button type="submit" className="button primary" disabled={saving}>{saving ? t('McpSettingsSection.saving') : t('FileEditor.save')}</button></footer>
    </form>
  </dialog>
}
