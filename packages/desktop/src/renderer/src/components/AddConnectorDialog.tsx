import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import type { HostKey } from '../../../shared/backend-location'
import { perform } from '../core-store'
import { pickFolder } from '../desktop-bridge'
import { t } from '../i18n'
import { CloseIcon } from './icons'
import { useOccludesBrowser } from '../browser-occlusion'

type Adding = { host: HostKey | null }

const useAdding = create<Adding>()(() => ({ host: null }))

// Opens the dialog for the host whose External agents list the user is looking at.
export const openAddConnector = (host: HostKey): void => useAdding.setState({ host })
const close = (): void => useAdding.setState({ host: null })

// An agent by its name and ACP command, or a folder with a manifest.json of its own.
export function AddConnectorDialog() {
  const host = useAdding((state) => state.host)
  return host ? <Dialog key={host} host={host} /> : null
}

const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/
const ICON_MAX_BYTES = 256 * 1024

// The picked icon as base64, the format core writes it as: PNG or SVG, 256 KiB at most.
async function readIcon(file: File): Promise<{ format: 'png' | 'svg'; data: string; name: string } | null> {
  const format = /\.svg$/i.test(file.name) || file.type === 'image/svg+xml'
    ? 'svg'
    : /\.png$/i.test(file.name) || file.type === 'image/png' ? 'png' : null
  if (!format || file.size === 0 || file.size > ICON_MAX_BYTES) return null
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return { format, data: btoa(binary), name: file.name }
}

// Splits what the user typed as a shell would at spaces and quotes, and does nothing else of what a
// shell does: the parts are started as they are.
export function splitCommand(text: string): string[] {
  const argv: string[] = []
  let token = ''
  let quote: string | null = null
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null
      else token += ch
    } else if (ch === '"' || ch === "'") quote = ch
    else if (/\s/.test(ch)) {
      if (token) { argv.push(token); token = '' }
    } else token += ch
  }
  if (token) argv.push(token)
  return argv
}

function Dialog({ host }: { host: HostKey }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const iconInput = useRef<HTMLInputElement>(null)
  const [label, setLabel] = useState('')
  const [id, setId] = useState('')
  const [command, setCommand] = useState('')
  const [icon, setIcon] = useState<{ format: 'png' | 'svg'; data: string; name: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    dialog.current?.showModal()
    return () => dialog.current?.close()
  }, [])

  const chooseIcon = async (file: File | undefined) => {
    if (!file) return
    const read = await readIcon(file).catch(() => null)
    if (!read) {
      setProblem(t('InstalledAgentsSettings.addConnectorIconInvalid'))
      return
    }
    setIcon(read)
    setProblem(null)
  }

  const add = async () => {
    if (busy) return
    const argv = splitCommand(command)
    const trimmedId = id.trim()
    if (!label.trim() || !trimmedId || argv.length === 0) return
    if (trimmedId.length < 2 || trimmedId.length > 40 || !ID_PATTERN.test(trimmedId)) {
      setProblem(t('InstalledAgentsSettings.addConnectorIdInvalid'))
      return
    }
    setBusy(true)
    setProblem(null)
    const created = await perform(host, (rpc) => rpc.call('connectors.create', {
      id: trimmedId,
      label: label.trim(),
      argv,
      ...(icon ? { icon: { format: icon.format, data: icon.data } } : {})
    }), setProblem)
    if (created) close()
    else setBusy(false)
  }

  const fromFolder = async () => {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      const picked = await pickFolder(host, undefined, t('InstalledAgentsSettings.addConnectorFolderTitle')).catch(() => null)
      if (!picked) return
      if (await perform(host, (rpc) => rpc.call('connectors.install', { path: picked }), setProblem)) close()
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="modal connector-add-dialog" aria-labelledby="connector-add-title"
      onCancel={(event) => { event.preventDefault(); close() }}>
      <form className="modal-body" onSubmit={(event) => { event.preventDefault(); void add() }}>
        <header className="modal-header">
          <h2 id="connector-add-title">{t('InstalledAgentsSettings.addConnector')}</h2>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={close}><CloseIcon /></button>
        </header>
        <p className="settings-row-description">{t('InstalledAgentsSettings.addConnectorHint')}</p>
        <label className="modal-field">
          <span className="modal-label">{t('InstalledAgentsSettings.addConnectorLabel')}</span>
          <input className="input" value={label} onChange={(event) => setLabel(event.target.value)} placeholder={t('InstalledAgentsSettings.addConnectorLabelPlaceholder')} disabled={busy} />
        </label>
        <label className="modal-field">
          <span className="modal-label">{t('InstalledAgentsSettings.addConnectorId')}</span>
          <input className="input" value={id} onChange={(event) => setId(event.target.value)} placeholder="my-agent" spellCheck={false} disabled={busy} />
        </label>
        <label className="modal-field">
          <span className="modal-label">{t('InstalledAgentsSettings.addConnectorCommand')}</span>
          <input className="input" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="my-agent acp" spellCheck={false} disabled={busy} />
        </label>
        <div className="modal-field">
          <span className="modal-label">{t('InstalledAgentsSettings.addConnectorIcon')}</span>
          <div className="connector-icon-row">
            {icon && <img className="agent-mark connector-icon-preview" src={`data:image/${icon.format === 'svg' ? 'svg+xml' : 'png'};base64,${icon.data}`} alt="" />}
            {icon && <span className="connector-icon-name" title={icon.name}>{icon.name}</span>}
            <button type="button" className="button ghost" onClick={() => iconInput.current?.click()} disabled={busy}>
              {icon ? t('InstalledAgentsSettings.addConnectorIconChange') : t('InstalledAgentsSettings.addConnectorIconPick')}
            </button>
            {icon && <button type="button" className="button ghost" onClick={() => setIcon(null)} disabled={busy}>{t('InstalledAgentsSettings.addConnectorIconClear')}</button>}
            <span className="settings-row-description">{t('InstalledAgentsSettings.addConnectorIconHint')}</span>
            <input ref={iconInput} type="file" accept="image/png,image/svg+xml,.png,.svg" hidden onChange={(event) => { void chooseIcon(event.target.files?.[0]); event.target.value = '' }} />
          </div>
        </div>
        {problem && <p className="settings-note danger" role="alert">{problem}</p>}
        <footer className="modal-footer">
          <button type="button" className="button ghost" onClick={() => void fromFolder()} disabled={busy}>{t('InstalledAgentsSettings.addConnectorFromFolder')}</button>
          <span className="modal-footer-spacer" />
          <button type="button" className="button ghost" onClick={close}>{t('ChatCommandSettings.cancel')}</button>
          <button type="submit" className="button primary" disabled={busy || !label.trim() || !id.trim() || !command.trim()}>{t('InstalledAgentsSettings.addConnectorAction')}</button>
        </footer>
      </form>
    </dialog>
  )
}
