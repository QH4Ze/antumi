import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { useOccludesBrowser } from '../browser-occlusion'
import { t } from '../i18n'
import { addPullRequest } from '../pull-requests'
import { CloseIcon } from './icons'

const useAdding = create<{ owner: string | null }>()(() => ({ owner: null }))

// Asks for the link of a pull request to follow in a conversation or task, by its id.
export const openAddPullRequest = (owner: string): void => useAdding.setState({ owner })
const close = () => useAdding.setState({ owner: null })

export function AddPullRequestDialog() {
  const owner = useAdding((state) => state.owner)
  return owner ? <Dialog key={owner} owner={owner} /> : null
}

function Dialog({ owner }: { owner: string }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const link = useRef<HTMLInputElement>(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    dialog.current?.showModal()
    // After showModal(), which otherwise leaves focus on the header's close button: a paste then goes nowhere.
    link.current?.focus()
    return () => dialog.current?.close()
  }, [])
  const add = async () => {
    setBusy(true)
    setProblem(null)
    if (await addPullRequest(owner, url.trim(), setProblem)) close()
    else setBusy(false)
  }
  return <dialog ref={dialog} className="modal pr-add-dialog" aria-labelledby="pr-add-title" onCancel={(event) => { event.preventDefault(); close() }}>
    <form className="modal-body" onSubmit={(event) => { event.preventDefault(); void add() }}>
      <header className="modal-header"><h2 id="pr-add-title">{t('PullRequest.addTitle')}</h2><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={close}><CloseIcon /></button></header>
      <label className="modal-field">
        <span className="modal-label">{t('PullRequest.addHint')}</span>
        <input ref={link} className="input" type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://" spellCheck={false} disabled={busy} />
      </label>
      {problem && <p className="settings-note danger" role="alert">{problem}</p>}
      <footer className="modal-footer"><button type="button" className="button ghost" onClick={close}>{t('ChatCommandSettings.cancel')}</button><button type="submit" className="button primary" disabled={busy || !url.trim()}>{t('PullRequest.addButton')}</button></footer>
    </form>
  </dialog>
}
