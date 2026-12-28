import { useEffect, useRef, useState } from 'react'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCore } from '../core-store'
import { HostScope } from '../host-scope'
import { coreOf } from '../hosts'
import { t } from '../i18n'
import { choosable, EVERYWHERE, loadServerFolder, parentFolder, pathSteps, resolveServerStartFolder, useServerFolderDialog, type ServerFolderState } from '../server-folder-dialog'
import { NamedTitle } from './HostPicker'
import { ArrowUpIcon, DocumentIcon, FolderIcon, PersonIcon } from './icons'

// The server's folders, listed through core (docs/REMOTE.md 路径和文件): what the system's folder
// dialog would be if it could see that machine. Every path is core's.

export function ServerFolderDialog() {
  const asking = useServerFolderDialog((state) => state.asking)
  return asking ? <HostScope host={asking.host}><ServerFolderForm key={`${asking.host} ${asking.title ?? ''}${asking.start ?? ''}`} /></HostScope> : null
}

function ServerFolderForm() {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const submit = useRef<HTMLButtonElement>(null)
  const asking = useServerFolderDialog((state) => state.asking)
  const rpc = useCore((state) => state.rpc)
  const [state, setState] = useState<ServerFolderState>(() => rpc ? { status: 'loading', path: '' } : { status: 'disconnected', path: '' })
  const [typed, setTyped] = useState('')
  const [hidden, setHidden] = useState(false)
  const [chosenFile, setChosenFile] = useState<string | null>(null)
  const files = asking?.files
  const asked = useRef(0)
  const lastPath = useRef('')

  const open = async (path: string) => {
    const ask = ++asked.current
    lastPath.current = path
    setChosenFile(null)
    if (!rpc) {
      setState({ status: 'disconnected', path })
      return
    }
    // A folder already on screen stays until the next one arrives, rather than blinking away.
    setState((current) => current.status === 'ready' ? current : { status: 'loading', path })
    const next = await loadServerFolder(rpc, path)
    if (ask === asked.current) {
      setState(next)
      setTyped(path)
    }
  }

  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  // Where it begins: the folder asked for if it is there, else the server's home. Re-runs when
  // the SSH/core connection comes back so the dialog recovers without being closed and reopened.
  useEffect(() => {
    const ask = ++asked.current
    if (!rpc) {
      setState((current) => ({ status: 'disconnected', path: current.path }))
      return
    }
    void (async () => {
      const target = lastPath.current || await resolveServerStartFolder(rpc, asking?.start)
      // A connection lost while asking answers '/' for want of a home: the next one asks again.
      if (!target || ask !== asked.current || !asking || coreOf(asking.host).getState().rpc !== rpc) return
      await open(target)
    })()
  }, [rpc, asking?.start])

  // The choice takes focus once the first folder is shown: a disabled button takes none.
  const focused = useRef(false)
  useEffect(() => {
    if (state.status !== 'ready' || focused.current) return
    focused.current = true
    submit.current?.focus()
  }, [state.status])

  if (!asking) return null
  const { answer } = asking
  const path = state.path
  const up = path ? parentFolder(path) : null
  const entries = state.status === 'ready'
    ? state.entries.filter((entry) => (hidden || !entry.name.startsWith('.')) && (entry.kind === 'directory' || choosable(entry.name, files)))
    : []
  const picking = files?.length ? chosenFile : path || null

  return <dialog ref={dialog} className="modal server-folder-dialog" aria-labelledby="server-folder-title" onCancel={(event) => { event.preventDefault(); answer(null) }}>
    <form className="server-folder-body" onSubmit={(event) => { event.preventDefault(); if (picking && state.status === 'ready') answer(picking) }}>
      <NamedTitle id="server-folder-title">{asking.title ?? (files?.length ? t('ServerFolder.titleFile') : t('ServerFolder.title'))}</NamedTitle>
      <div className="server-folder-bar">
        <button type="button" className="icon-button" title={t('ServerFolder.up')} aria-label={t('ServerFolder.up')} disabled={!up || !rpc} onClick={() => { if (up) void open(up) }}><ArrowUpIcon /></button>
        <button type="button" className="icon-button" title={t('ServerFolder.home')} aria-label={t('ServerFolder.home')} disabled={!rpc} onClick={() => { void rpc?.call('files.resolve', { roots: EVERYWHERE, path: '~' }).then((home) => { if (home) void open(home.path) }).catch(() => {}) }}><PersonIcon /></button>
        <input
          className="input mono"
          aria-label={t('ServerFolder.path')}
          spellCheck={false}
          disabled={!rpc}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (typed.startsWith('/')) void open(typed)
          }}
        />
      </div>
      <nav className="server-folder-steps" aria-label={t('ServerFolder.path')}>
        {pathSteps(path).map(([name, at]) => <button key={at} type="button" disabled={!rpc} onClick={() => void open(at)}>{name}</button>)}
      </nav>
      <ul className="server-folder-list" role="listbox" aria-label={path}>
        {state.status === 'loading' && <li className="server-folder-note">{t('ServerFolder.loading')}</li>}
        {state.status === 'disconnected' && <li className="server-folder-note" data-error>{t('coreStore.notConnectedToAntumiCore')}</li>}
        {state.status === 'error' && (
          <li className="server-folder-note" data-error>
            <span>{t('ServerFolder.unreadable', { detail: state.error })}</span>{' '}
            <button type="button" className="link-button" disabled={!rpc} onClick={() => void open(path)}>{t('FileSource.reload')}</button>
          </li>
        )}
        {state.status === 'ready' && entries.length === 0 && <li className="server-folder-note">{t('ServerFolder.empty')}</li>}
        {entries.map((entry) => (
          <li key={entry.path} role="option" aria-selected={entry.path === chosenFile}>
            <button
              type="button"
              disabled={!rpc}
              onClick={() => (entry.kind === 'directory' ? void open(entry.path) : setChosenFile(entry.path))}
              onDoubleClick={() => { if (entry.kind !== 'directory') answer(entry.path) }}
            >
              {entry.kind === 'directory' ? <FolderIcon /> : <DocumentIcon />}
              <span>{entry.name}</span>
            </button>
          </li>
        ))}
        {state.status === 'ready' && state.truncated && <li className="server-folder-note">{t('ServerFolder.truncated')}</li>}
      </ul>
      <footer className="server-folder-footer">
        <label className="server-folder-hidden"><input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />{t('ServerFolder.hidden')}</label>
        <button type="button" className="button" onClick={() => answer(null)}>{t('ChatCommandSettings.cancel')}</button>
        <button ref={submit} type="submit" className="button primary" disabled={!picking || state.status !== 'ready'}>{files?.length ? t('ServerFolder.chooseFile') : t('ServerFolder.choose')}</button>
      </footer>
    </form>
  </dialog>
}
