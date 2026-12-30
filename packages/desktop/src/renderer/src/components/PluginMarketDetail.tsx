import { useEffect, useId, useRef } from 'react'
import { isPinnedPluginEntry } from '@antumi/protocol'
import { useOccludesBrowser } from '../browser-occlusion'
import { t } from '../i18n'
import { statusText, updatedText, type MarketRow } from '../plugin-market-view'
import { accessView, type AccessLine } from '../plugin-access-view'
import { useBackendLocationShown } from '../backend-location-state'
import { NamedTitle } from './HostPicker'
import { CloseIcon, CodeIcon, FileChangesIcon, GlobeIcon, ShieldCheckIcon, TerminalIcon } from './icons'
import { PluginAuthorAvatar } from './PluginAuthorAvatar'
import { PluginIconMark } from './PluginIconMark'
import { PluginRepositoryLink } from './PluginRepositoryLink'
import './plugin-market.css'

function lineIcon(id: string) {
  if (id.startsWith('network')) return <GlobeIcon />
  if (id.startsWith('file:')) return <FileChangesIcon />
  if (id.startsWith('process:') || id.startsWith('env:')) return <TerminalIcon />
  if (id === 'code' || id.startsWith('mcp:')) return <CodeIcon />
  return <ShieldCheckIcon />
}

function AccessGroup({ heading, lines }: { heading: string; lines: AccessLine[] }) {
  if (lines.length === 0) return null
  return <section className="plugin-notice-group">
    <h5>{heading}</h5>
    <ul className="plugin-notice-list">
      {lines.map((line) => <li key={line.id} className="plugin-notice">
        <span className="plugin-notice-icon" aria-hidden="true">{lineIcon(line.id)}</span>
        <span className="plugin-notice-text">
          <span className="plugin-notice-title">{line.text}</span>
          {line.why && <span className="plugin-notice-why">{line.why}</span>}
        </span>
      </li>)}
    </ul>
  </section>
}

// One market entry in full: what is known of it before anything is downloaded. No README is
// fetched; the access list is the one the index pins, and an unscanned entry has none.
export type PluginMarketDetailProps = {
  row: MarketRow
  busy: boolean
  // This entry is being installed or updated now.
  working: boolean
  status: string | null
  onInstall: () => void
  onUpdate?: () => void
  // Opens it among the installed ones, where it is turned off, set up or removed.
  onManage?: () => void
}

function PluginMarketDetail({ row, busy, working, status, onInstall, onUpdate, onManage }: PluginMarketDetailProps) {
  const { entry } = row
  const remote = useBackendLocationShown()
  // The picture goes right before the name, wherever the language puts that.
  const [beforeAuthor, afterAuthor] = t('PluginMarket.by', { author: '\0' }).split('\0')
  const view = isPinnedPluginEntry(entry) ? accessView({ ...entry.access, env: entry.env }) : null
  return <div className="plugin-market-detail">
    <div className="plugin-market-detail-head">
      <div className="plugin-market-detail-who">
        <span className="market-logo" data-image={row.icon && 'data' in row.icon ? '' : undefined}><PluginIconMark icon={row.icon} /></span>
        <div>
        <h3 className="plugin-market-detail-name">{row.name}</h3>
        <p className="plugin-market-detail-meta">{beforeAuthor}<PluginAuthorAvatar author={row.author} />{row.author}{afterAuthor} · {t('PluginMarket.repository')} <PluginRepositoryLink repository={entry.repository} /> · <a className="plugin-repository" href={`https://github.com/${entry.repository}/issues`} target="_blank" rel="noreferrer">{t('PluginMarket.feedback')}</a></p>
        </div>
      </div>
      <div className="plugin-market-detail-action">
        {row.installed && onManage && <button type="button" className="button" onClick={onManage}>{t('PluginMarket.manage')}</button>}
        {row.update !== null && onUpdate
          ? <button type="button" className="button primary" disabled={busy} onClick={onUpdate}>{working ? t('PluginSettings.processing') : t('PluginSettings.updateTo', { version: row.update })}</button>
          : <button type="button" className="button primary" disabled={busy || row.installed || row.unsupportedOn !== null} onClick={onInstall}>
              {row.installed ? t('PluginSettings.installed') : row.unsupportedOn !== null ? t('PluginMarket.unsupported') : working ? t('PluginSettings.processing') : t('PluginSettings.installPlugin')}
            </button>}
      </div>
    </div>
    {status && <p className="settings-status" role="status" data-ok>{status}</p>}
    {row.platforms !== null && row.unsupportedOn !== null && <p className="update-hint">{t('PluginMarket.unsupportedOn', { platforms: row.platforms, platform: row.unsupportedOn })}</p>}
    <p className="plugin-market-detail-description">{row.description}</p>
    <div className="plugin-card-marks">
      <span className="plugin-tag" data-scanned={row.status.kind === 'scanned' ? '' : undefined}>{statusText(row.status)}</span>
      {row.platforms !== null && <span className="plugin-tag" data-warn={row.unsupportedOn !== null ? '' : undefined}>{t('PluginMarket.platformsOnly', { platforms: row.platforms })}</span>}
      {row.code !== null && <span className="plugin-tag">{row.code ? t('PluginAccess.hasCode') : t('PluginAccess.noCode')}</span>}
      {row.updatedAt !== null && <span className="plugin-card-scan">{updatedText(row.updatedAt)}</span>}
      {row.downloads !== null && <span className="plugin-card-scan">{t('PluginMarket.downloads', { count: row.downloads })}</span>}
    </div>
    {row.kinds.length > 0 && <p className="plugin-market-detail-meta">{t('PluginMarket.contributes', { kinds: row.kinds.join(t('labels.listSeparator')) })}</p>}
    <section className="plugin-market-detail-access">
      <h4>{t('PluginMarket.accessHeading')}</h4>
      {view && isPinnedPluginEntry(entry) ? <div>
        <AccessGroup heading={t('PluginAccess.antumiHeading')} lines={view.antumi} />
        <AccessGroup heading={t('PluginAccess.declaredHeading')} lines={view.declared} />
        {view.antumi.length === 0 && view.declared.length === 0 && <p className="plugin-access-empty">{t('PluginAccess.declaredNone')}</p>}
        <AccessGroup heading={t('PluginAccess.envHeading')} lines={view.env} />
        {remote && (entry.access.files.length > 0 || entry.access.processes.length > 0) && <p className="plugin-access-empty">{t('PluginAccess.remoteNote')}</p>}
      </div> : <p className="plugin-access-empty">{t('PluginMarket.noAccessList')}</p>}
    </section>
  </div>
}

// The same over what opened it: the market's page, or a file that nothing installed can show.
export function PluginMarketDetailDialog({ refusal, onClose, ...detail }: PluginMarketDetailProps & {
  // Why the last install or update of it failed.
  refusal: string | null
  onClose: () => void
}) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close() }, [])
  return <dialog ref={dialog} className="modal plugin-market-dialog" data-detail="" aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="plugin-market-header">
      <div className="plugin-market-title-row">
        <NamedTitle id={titleId}>{t('PluginMarket.details')}</NamedTitle>
        <button type="button" className="icon-button plugin-market-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
      </div>
      {refusal && <p className="modal-error" role="alert">{refusal}</p>}
    </header>
    <div className="plugin-market-body"><PluginMarketDetail {...detail} /></div>
  </dialog>
}
