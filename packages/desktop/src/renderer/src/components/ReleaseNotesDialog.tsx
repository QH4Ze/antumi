import { useEffect, useId, useRef, useState } from 'react'
import { PROJECT_GITHUB_URL } from '@antumi/protocol'
import { releaseHighlights, shouldAnnounceRelease } from '../../../shared/release-notes'
import { useOccludesBrowser } from '../browser-occlusion'
import { useHostKey } from '../core-store'
import { contentText, t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { loadCurrentRelease, loadReleaseNotes, openReleaseNotes, useReleaseNotes } from '../release-notes-state'
import { ChatMarkdown } from './ChatMarkdown'
import { CloseIcon } from './icons'
import { coreOf } from '../hosts'

export function ReleaseNotesDialog() {
  const host = useHostKey()
  const open = useReleaseNotes((s) => s.open)
  const ready = useReleaseNotes((s) => s.ready)
  const notesLoaded = useReleaseNotes((s) => s.notesLoaded)
  const currentRelease = useReleaseNotes((s) => s.release)
  // Older installations have no version marker yet; don't mistake a fresh setup for an upgrade.
  const existingInstallation = useRef(usePreferences.getState().guideSeen)
  useEffect(() => { void loadCurrentRelease() }, [])
  useEffect(() => {
    if (!ready || import.meta.env.DEV || !window.antumi) return
    const previous = usePreferences.getState().releaseNotesVersion
    const announce = shouldAnnounceRelease(previous, currentRelease.version, existingInstallation.current)
    if (previous === null && !announce) {
      setPreference('releaseNotesVersion', currentRelease.version)
      return
    }
    if (!announce) return
    if (!notesLoaded) {
      void loadReleaseNotes()
      return
    }
    if (!contentText(currentRelease.notes)) {
      setPreference('releaseNotesVersion', currentRelease.version)
      return
    }
    let lastInput = Date.now()
    const input = () => { lastInput = Date.now() }
    const timer = setInterval(() => {
      if (!shouldAnnounceRelease(usePreferences.getState().releaseNotesVersion, currentRelease.version, existingInstallation.current)) { clearInterval(timer); return }
      const state = coreOf(host).getState()
      const setup = usePreferences.getState().setup.status
      const hasRequest = Object.values(state.conversations).some((conversation) => conversation.chat?.request)
      const focused = document.activeElement
      const hasDraft = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused.value.trim().length > 0 : focused instanceof HTMLElement && focused.isContentEditable && Boolean(focused.textContent?.trim())
      const occupied = hasDraft || document.querySelector('dialog[open], [popover]:popover-open') || focused?.closest('.xterm')
      if (state.connection !== 'connected' || !state.environment || setup === 'new' || setup === 'active' || hasRequest || occupied || !document.hasFocus() || Date.now() - lastInput < 3000) return
      clearInterval(timer)
      openReleaseNotes()
    }, 1000)
    document.addEventListener('input', input)
    document.addEventListener('keydown', input)
    return () => {
      clearInterval(timer)
      document.removeEventListener('input', input)
      document.removeEventListener('keydown', input)
    }
  }, [ready, notesLoaded, currentRelease, host])
  return open && notesLoaded ? <ReleaseDialog /> : null
}

function ReleaseDialog() {
  useOccludesBrowser()
  const currentRelease = useReleaseNotes((s) => s.release)
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [full, setFull] = useState(false)
  const notes = contentText(currentRelease.notes)
  const highlights = releaseHighlights(notes)
  const close = () => {
    const previous = usePreferences.getState().releaseNotesVersion
    if (previous === null || shouldAnnounceRelease(previous, currentRelease.version)) setPreference('releaseNotesVersion', currentRelease.version)
    useReleaseNotes.setState({ open: false })
  }
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return <dialog ref={dialog} className="modal release-notes-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); close() }}
    onClick={(event) => { if (event.target === event.currentTarget) close() }}>
    <div className="modal-body">
      <header className="modal-header">
        <h2 id={titleId}>{t('Updates.updatedTo', { version: currentRelease.version })}</h2>
        <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={close}><CloseIcon /></button>
      </header>
      <div className="release-notes-content">
        {notes ? <ChatMarkdown text={full || !highlights ? notes : highlights} highlight={false} /> : <p className="muted">{t('Updates.noNotes')}</p>}
      </div>
      <div className="update-actions">
        <button type="button" className="button ghost" onClick={() => setFull(!full)}>{full ? t('Updates.highlights') : t('Updates.fullChangelog')}</button>
        <a className="button ghost" href={`${PROJECT_GITHUB_URL}/releases/tag/v${currentRelease.version}`} target="_blank" rel="noreferrer">{t('AppUpdate.releasePage')}</a>
        <button type="button" className="button primary" onClick={close}>{t('Updates.gotIt')}</button>
      </div>
    </div>
  </dialog>
}
