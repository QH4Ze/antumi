import { useEffect, useId, useRef, useState } from 'react'
import { githubRepository, type PluginInstallSource } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { type Perform, useCore, useHostKey, usePerform } from '../core-store'
import { canPickPlugin, pickPlugin } from '../desktop-bridge'
import { t, tr } from '../i18n'
import { useHostPlace } from '../host-place'
import { CloseIcon } from './icons'
import { NamedTitle } from './HostPicker'
import { installAfterReview } from './PluginAccessConfirm'
import { ChatPicker } from './ChatPicker'

type Run = (action: Parameters<Perform>[0], message: string, done: () => void, onError: (reason: string) => void) => Promise<void>

// Installs from somewhere other than the market. Mounted only while open, so closing it clears the
// form and whatever it said.
export function PluginInstallDialog({ busy, installing, run, onClose }: { busy: boolean; installing: boolean; run: Run; onClose: () => void }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const ids = useId()
  const rpc = useCore((state) => state.rpc)
  const [kind, setKind] = useState<'local' | 'github'>('github')
  const [location, setLocation] = useState('')
  const [asset, setAsset] = useState('')
  // ZIP packages found on the latest release of the project currently typed.
  const [packages, setPackages] = useState<{ repository: string, tag: string, names: string[] } | null>(null)
  const [looking, setLooking] = useState(false)
  const [trusted, setTrusted] = useState(false)
  // Why the install failed: said here, a toast being gone in seconds and under this dialog's backdrop.
  const [refusal, setRefusal] = useState<string | null>(null)
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close() }, [])

  const repository = kind === 'github' ? githubRepository(location) : null
  const choosePackages = rpc?.features.includes('plugin-packages') ?? false
  const lookup = useRef(0)
  useEffect(() => {
    setPackages(null)
    setAsset('')
    if (!repository || !choosePackages) return
    const current = ++lookup.current
    const timer = setTimeout(() => {
      if (lookup.current !== current) return
      setLooking(true)
      void perform((connection) => connection.call('plugins.githubPackages', { repository }), (reason) => { if (lookup.current === current) setRefusal(reason) }).then((found) => {
        if (lookup.current !== current || !found) return
        setPackages({ repository, tag: found.tag, names: found.packages })
        setAsset(found.packages.length === 1 ? found.packages[0] ?? '' : '')
      }).finally(() => { if (lookup.current === current) setLooking(false) })
    }, 400)
    return () => { clearTimeout(timer); lookup.current += 1; setLooking(false) }
  }, [repository, choosePackages, perform])

  const start = (source: PluginInstallSource) => void run((connection) => installAfterReview(connection, source), t('PluginSettings.pluginInstalled'), onClose, setRefusal)
  const install = () => {
    setRefusal(null)
    if (kind === 'local') { start({ kind, path: location.trim() }); return }
    const project = githubRepository(location)
    if (!project) { setRefusal(t('PluginSettings.notAGitHubProject')); return }
    const known = packages?.repository === project ? packages : null
    const chosen = known ? known.names.length === 1 ? known.names[0] ?? '' : known.names.includes(asset) ? asset : '' : ''
    const source = (name: string): PluginInstallSource => ({ kind: 'github', repository: project, ...(name ? { asset: name } : {}) })
    if (choosePackages && !chosen) {
      if (known && known.names.length > 1) return
      const current = ++lookup.current
      setLooking(true)
      void perform((connection) => connection.call('plugins.githubPackages', { repository: project }), (reason) => { if (lookup.current === current) setRefusal(reason) }).then((found) => {
        if (lookup.current !== current || !found) return
        setPackages({ repository: project, tag: found.tag, names: found.packages })
        const only = found.packages.length === 1 ? found.packages[0] ?? '' : ''
        setAsset(only)
        if (only) start(source(only))
      }).finally(() => { if (lookup.current === current) setLooking(false) })
      return
    }
    start(source(chosen))
  }

  const pick = (what: 'directory' | 'zip') => { void pickPlugin(host, what).then((path) => { if (path) { setLocation(path); setTrusted(false); setRefusal(null) } }) }
  return <dialog ref={dialog} className="modal plugin-install-dialog" aria-labelledby={`${ids}-title`} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <form className="modal-body" onSubmit={(event) => { event.preventDefault(); install() }}>
      <header className="modal-header"><NamedTitle id={`${ids}-title`}>{t('PluginSettings.installFromElsewhere')}</NamedTitle><button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} disabled={busy} onClick={onClose}><CloseIcon /></button></header>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor={`${ids}-kind`}>{t('PluginSettings.installationSource')}</label>
        <ChatPicker id={`${ids}-kind`} label={t('PluginSettings.installationSource')} value={kind} placeholder="" size="field" placement="below" disabled={busy}
          options={[{ value: 'github', label: 'GitHub Release' }, { value: 'local', label: t('PluginSettings.localDirectoryOrZip') }]}
          onChange={(value) => {
            setKind(value === 'github' ? 'github' : 'local'); setLocation(''); setPackages(null); setAsset(''); setTrusted(false); setRefusal(null)
          }} />
      </div>
      <div className="settings-field">
        <label className="settings-field-label" htmlFor={`${ids}-location`}>{kind === 'local' ? t('PluginSettings.pluginPath') : t('PluginSettings.githubRepository')}</label>
        <input id={`${ids}-location`} className="input mono" value={location} required disabled={busy} autoFocus placeholder={kind === 'local' ? t('PluginSettings.fullPathToPluginDirectoryOrZip') : 'https://github.com/owner/repository'} onChange={(event) => { setLocation(event.target.value); setTrusted(false); setRefusal(null) }} />
        {kind === 'local' && canPickPlugin(host) && <div className="plugin-actions">
          <button className="button ghost" type="button" disabled={busy} onClick={() => pick('directory')}>{t('PluginSettings.chooseDirectory')}</button>
          <button className="button ghost" type="button" disabled={busy} onClick={() => pick('zip')}>{t('PluginSettings.chooseZip')}</button>
        </div>}
      </div>
      {kind === 'github' && <>
        {looking && <p className="settings-note">{t('PluginSettings.findingPackages')}</p>}
        {packages?.repository === repository && packages.names.length === 1 && <p className="settings-note">{t('PluginSettings.packageFound', { name: packages.names[0] ?? '', tag: packages.tag })}</p>}
        {packages?.repository === repository && packages.names.length > 1 && <div className="settings-field">
          <label className="settings-field-label" htmlFor={`${ids}-package`}>{t('PluginSettings.choosePackage')}</label>
          <ChatPicker id={`${ids}-package`} label={t('PluginSettings.choosePackage')} value={packages.names.includes(asset) ? asset : ''} placeholder="" size="field" placement="below" disabled={busy || looking}
            options={[{ value: '', label: t('PluginSettings.chooseOnePackage') }, ...packages.names.map((name) => ({ value: name, label: name }))]}
            onChange={(value) => { setAsset(value); setRefusal(null) }} />
        </div>}
      </>}
      <p className="settings-note">{t('PluginSettings.pluginsRunLocalCodeAndReceiveCredentialsFor', at)}</p>
      <label className="plugin-trust">{tr('PluginSettings.iTrustThisPluginAndItsSource', { value1: <input type="checkbox" checked={trusted} disabled={busy} onChange={(event) => setTrusted(event.target.checked)} /> })}</label>
      {refusal && <p className="modal-error" role="alert">{refusal}</p>}
      <footer className="modal-footer">
        <button className="button primary" type="submit" disabled={busy || looking || !location.trim() || !trusted || (packages?.repository === repository && packages.names.length > 1 && !packages.names.includes(asset))}>{installing || looking ? t('PluginSettings.processing') : t('PluginSettings.installPlugin')}</button>
        <button className="button" type="button" disabled={busy} onClick={onClose}>{t('ChatCommandSettings.cancel')}</button>
      </footer>
    </form>
  </dialog>
}
