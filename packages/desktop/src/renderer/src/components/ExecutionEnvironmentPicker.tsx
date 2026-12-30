import { useEffect, useMemo, useRef, useState } from 'react'
import {
  agentCloudEnvironment,
  agentDescriptor,
  agentSupportsEnvironment,
  type AgentKind,
  type CloudEnvironmentItem,
  type DirectoryEntry,
  type ExecutionEnvironment,
  type SshHostEntry
} from '@antumi/protocol'
import { useBackendLocation } from '../backend-location-state'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCore } from '../core-store'
import { t } from '../i18n'
import { parentFolder, pathSteps } from '../server-folder-dialog'
import { ArrowUpIcon, CheckIcon, ChevronRightIcon, CloudIcon, DocumentIcon, FolderIcon, LaptopIcon, PersonIcon, PlusIcon, SearchIcon, TerminalIcon, TrashIcon } from './icons'
import './execution-environment-picker.css'

type SubView = 'root' | 'cloud' | 'ssh'

export function formatExecutionEnvironment(env: ExecutionEnvironment | null | undefined, compact = false): string {
  if (!env || env.kind === 'local') return t('ExecutionEnvironment.local')
  if (env.kind === 'cloud') {
    if (compact) return env.environmentLabel ?? env.environmentId ?? t('ExecutionEnvironment.cloud')
    return env.environmentLabel
      ? `${t('ExecutionEnvironment.cloud')} · ${env.environmentLabel}`
      : env.environmentId
        ? `${t('ExecutionEnvironment.cloud')} · ${env.environmentId}`
        : `${t('ExecutionEnvironment.cloud')} · ${t('ExecutionEnvironment.defaultCloud')}`
  }
  const host = env.hostLabel || env.host
  if (compact || !env.remotePath) return host
  const shortDir = env.remotePath.length > 26 ? `…${env.remotePath.slice(-24)}` : env.remotePath
  return `${host}:${shortDir}`
}

export function ExecutionEnvironmentBadge({ environment, compact = false }: { environment?: ExecutionEnvironment | null; compact?: boolean }) {
  if (!environment || environment.kind === 'local') return null
  const label = formatExecutionEnvironment(environment, compact)
  const title = environment.kind === 'ssh'
    ? `${environment.host}${environment.remotePath ? `:${environment.remotePath}` : ''}`
    : formatExecutionEnvironment(environment, false)
  return (
    <span className="env-badge" data-kind={environment.kind} data-compact={compact || undefined} title={title}>
      {environment.kind === 'cloud' ? <CloudIcon /> : <TerminalIcon />}
      <span className="env-badge-text">{label}</span>
    </span>
  )
}

export function SshFolderDialog({
  host,
  initialPath,
  onPick,
  onClose
}: {
  host: string
  initialPath?: string
  onPick: (remotePath: string) => void
  onClose: () => void
}) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const rpc = useCore((s) => s.rpc)
  const [listing, setListing] = useState<{ path: string; entries: DirectoryEntry[]; truncated: boolean } | { path: string; error: string } | null>(null)
  const [typed, setTyped] = useState(initialPath || '~')
  const [hidden, setHidden] = useState(false)
  const seq = useRef(0)

  const open = async (target?: string) => {
    if (!rpc) return
    const id = ++seq.current
    try {
      const result = await rpc.call('environments.listSshDir', { host, ...(target ? { path: target } : {}) })
      if (id === seq.current) {
        setListing(result)
        setTyped(result.path)
      }
    } catch (error) {
      if (id === seq.current) setListing({ path: target ?? '~', error: error instanceof Error ? error.message : String(error) })
    }
  }

  useEffect(() => {
    dialog.current?.showModal()
    void open(initialPath || '~')
    return () => dialog.current?.close()
  }, [host])

  const currentPath = listing?.path ?? ''
  const up = currentPath ? parentFolder(currentPath) : null
  const entries = listing && 'entries' in listing
    ? listing.entries.filter((entry) => (hidden || !entry.name.startsWith('.')) && entry.kind === 'directory')
    : []

  return (
    <dialog ref={dialog} className="modal server-folder-dialog" aria-labelledby="ssh-folder-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form className="server-folder-body" onSubmit={(event) => { event.preventDefault(); if (typed.trim()) onPick(typed.trim()) }}>
        <h2 id="ssh-folder-title">{t('ExecutionEnvironment.pickRemoteDir', { host })}</h2>
        <div className="server-folder-bar">
          <button type="button" className="icon-button" title={t('ServerFolder.up')} aria-label={t('ServerFolder.up')} disabled={!up} onClick={() => { if (up) void open(up) }}><ArrowUpIcon /></button>
          <button type="button" className="icon-button" title={t('ServerFolder.home')} aria-label={t('ServerFolder.home')} onClick={() => void open('~')}><PersonIcon /></button>
          <input
            className="input mono"
            aria-label={t('ServerFolder.path')}
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (typed.trim()) void open(typed.trim())
            }}
          />
        </div>
        {currentPath.startsWith('/') && (
          <nav className="server-folder-steps" aria-label={t('ServerFolder.path')}>
            {pathSteps(currentPath).map(([name, at]) => <button key={at} type="button" onClick={() => void open(at)}>{name}</button>)}
          </nav>
        )}
        <ul className="server-folder-list" role="listbox" aria-label={currentPath}>
          {listing === null && <li className="server-folder-empty muted">{t('ExecutionEnvironment.loading')}</li>}
          {listing && 'error' in listing && <li className="server-folder-empty muted">{listing.error}</li>}
          {listing && 'entries' in listing && entries.length === 0 && <li className="server-folder-empty muted">{t('ExecutionEnvironment.emptyDir')}</li>}
          {entries.map((entry) => (
            <li key={entry.path}>
              <button type="button" className="server-folder-entry" onClick={() => void open(entry.path)}>
                {entry.kind === 'directory' ? <FolderIcon /> : <DocumentIcon />}
                <span>{entry.name}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="server-folder-footer">
          <label className="server-folder-hidden">
            <input type="checkbox" checked={hidden} onChange={(event) => setHidden(event.target.checked)} />
            <span>{t('ExecutionEnvironment.showHidden')}</span>
          </label>
          <div className="server-folder-actions">
            <button type="button" className="button ghost" onClick={onClose}>{t('ExecutionEnvironment.cancel')}</button>
            <button type="submit" className="button primary" disabled={!typed.trim()}>{t('ExecutionEnvironment.useDirectory')}</button>
          </div>
        </div>
      </form>
    </dialog>
  )
}

export function ExecutionEnvironmentPicker({
  agent,
  account,
  value,
  disabled,
  onChange
}: {
  agent: AgentKind
  account?: string | null
  value: ExecutionEnvironment
  disabled?: boolean
  onChange: (next: ExecutionEnvironment) => void
}) {
  const rpc = useCore((s) => s.rpc)
  const backendHosts = useBackendLocation((s) => s.hosts)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<SubView>('root')
  const [query, setQuery] = useState('')
  const [sshHosts, setSshHosts] = useState<SshHostEntry[]>([])
  const [sshAvailable, setSshAvailable] = useState(true)
  const [cloudItems, setCloudItems] = useState<CloudEnvironmentItem[]>([])
  const [addingCloud, setAddingCloud] = useState(false)
  const [cloudId, setCloudId] = useState('')
  const [cloudLabel, setCloudLabel] = useState('')
  const [addingSsh, setAddingSsh] = useState(false)
  const [sshHostInput, setSshHostInput] = useState('')
  const [sshLabelInput, setSshLabelInput] = useState('')
  const [sshPathInput, setSshPathInput] = useState('')
  const [status, setStatus] = useState<{ tone: 'info' | 'ok' | 'error'; text: string } | null>(null)
  const [testing, setTesting] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)

  const supportsCloud = agentSupportsEnvironment(agent, 'cloud')
  const supportsSsh = agentSupportsEnvironment(agent, 'ssh')
  const cloudSpec = agentCloudEnvironment(agent)

  const loadEnvironments = async () => {
    if (!rpc) return
    if (supportsSsh) {
      await rpc.call('environments.sshHosts', {}).then((res) => {
        setSshAvailable(res.sshAvailable)
        setSshHosts(res.hosts)
      }).catch(() => {})
    }
    if (supportsCloud) {
      await rpc.call('environments.cloudEnvironments', { agent, ...(account ? { account } : {}) }).then((res) => {
        setCloudItems(res.items)
      }).catch(() => {})
    }
  }

  useEffect(() => {
    if (!open) return
    void loadEnvironments()
    const onPointerDown = (event: MouseEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, agent, account])

  const mergedSshHosts = useMemo<SshHostEntry[]>(() => {
    const seen = new Set(sshHosts.map((h) => h.host))
    const extras: SshHostEntry[] = []
    for (const host of backendHosts) {
      if (host.location.kind !== 'ssh' || seen.has(host.location.host)) continue
      seen.add(host.location.host)
      extras.push({ host: host.location.host, ...(host.name ? { label: host.name } : {}), source: 'saved' })
    }
    return [...sshHosts, ...extras]
  }, [sshHosts, backendHosts])

  if (!supportsCloud && !supportsSsh) return null

  const normalizedQuery = query.trim().toLowerCase()
  const filteredCloud = cloudItems.filter((item) => !normalizedQuery || item.label.toLowerCase().includes(normalizedQuery) || (item.id ?? '').toLowerCase().includes(normalizedQuery))
  const filteredSsh = mergedSshHosts.filter((item) => !normalizedQuery || item.host.toLowerCase().includes(normalizedQuery) || (item.label ?? '').toLowerCase().includes(normalizedQuery) || (item.hostname ?? '').toLowerCase().includes(normalizedQuery))

  const close = () => {
    setOpen(false)
    setView('root')
    setQuery('')
    setAddingCloud(false)
    setAddingSsh(false)
    setStatus(null)
  }

  const pickCloud = (item: CloudEnvironmentItem) => {
    onChange({
      kind: 'cloud',
      environmentId: item.id,
      ...(item.id ? { environmentLabel: item.label } : {})
    })
    close()
  }

  const pickSsh = (item: SshHostEntry) => {
    onChange({
      kind: 'ssh',
      host: item.host,
      ...(item.label ? { hostLabel: item.label } : {}),
      ...(item.defaultPath ? { remotePath: item.defaultPath } : {})
    })
    close()
  }

  const saveCloud = async () => {
    if (!rpc || !cloudId.trim()) return
    setStatus(null)
    try {
      const saved = await rpc.call('environments.saveCloudEnvironment', {
        agent,
        id: cloudId.trim(),
        ...(cloudLabel.trim() ? { label: cloudLabel.trim() } : {})
      })
      setCloudId('')
      setCloudLabel('')
      setAddingCloud(false)
      await loadEnvironments()
      pickCloud(saved)
    } catch (error) {
      setStatus({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const removeCloud = async (id: string) => {
    if (!rpc) return
    await rpc.call('environments.removeCloudEnvironment', { agent, id }).catch(() => {})
    if (value.kind === 'cloud' && value.environmentId === id) onChange({ kind: 'cloud', environmentId: null })
    await loadEnvironments()
  }

  const testSsh = async () => {
    if (!rpc || !sshHostInput.trim()) return
    setTesting(true)
    setStatus({ tone: 'info', text: t('ExecutionEnvironment.testing') })
    try {
      const res = await rpc.call('environments.testSshHost', { host: sshHostInput.trim(), agent })
      if (!res.ok) {
        setStatus({ tone: 'error', text: res.error || t('ExecutionEnvironment.testFailed') })
      } else {
        if (!sshPathInput.trim() && res.home) setSshPathInput(res.home)
        setStatus({
          tone: res.agentFound === false ? 'error' : 'ok',
          text: res.agentFound === false
            ? t('ExecutionEnvironment.testConnectedNoCli', { cli: agentDescriptor(agent).cli })
            : t('ExecutionEnvironment.testOk', { home: res.home ?? '~' })
        })
      }
    } catch (error) {
      setStatus({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setTesting(false)
    }
  }

  const saveSsh = async () => {
    if (!rpc || !sshHostInput.trim()) return
    setStatus(null)
    try {
      const saved = await rpc.call('environments.saveSshHost', {
        host: sshHostInput.trim(),
        ...(sshLabelInput.trim() ? { label: sshLabelInput.trim() } : {}),
        ...(sshPathInput.trim() ? { defaultPath: sshPathInput.trim() } : {})
      })
      setSshHostInput('')
      setSshLabelInput('')
      setSshPathInput('')
      setAddingSsh(false)
      await loadEnvironments()
      pickSsh(saved)
    } catch (error) {
      setStatus({ tone: 'error', text: error instanceof Error ? error.message : String(error) })
    }
  }

  const removeSsh = async (host: string) => {
    if (!rpc) return
    await rpc.call('environments.removeSshHost', { host }).catch(() => {})
    if (value.kind === 'ssh' && value.host === host) onChange({ kind: 'local' })
    await loadEnvironments()
  }

  const defaultCloudLabel = cloudSpec?.targetKind === 'project'
    ? t('ExecutionEnvironment.defaultCloudProject')
    : t('ExecutionEnvironment.defaultCloud')
  const triggerIcon = value.kind === 'cloud' ? <CloudIcon /> : value.kind === 'ssh' ? <TerminalIcon /> : <LaptopIcon />
  const triggerLabel = formatExecutionEnvironment(value, true)
  const cloudSummary = value.kind === 'cloud'
    ? (value.environmentLabel || value.environmentId || defaultCloudLabel)
    : defaultCloudLabel

  return (
    <div ref={anchorRef} className="env-picker-anchor">
      <button
        type="button"
        className="env-picker-trigger"
        data-kind={value.kind}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('ExecutionEnvironment.workLocation')}
        title={formatExecutionEnvironment(value, false)}
        disabled={disabled}
        onClick={() => {
          if (open) close()
          else { setView('root'); setOpen(true) }
        }}
      >
        {triggerIcon}
        <span className="env-picker-trigger-label">{triggerLabel}</span>
      </button>

      {open && (
        <div className="env-picker-popover" role="menu" aria-label={t('ExecutionEnvironment.workLocation')}>
          {view === 'root' && (
            <>
              <div className="env-picker-search">
                <SearchIcon />
                <input
                  type="text"
                  autoFocus
                  placeholder={t('ExecutionEnvironment.workLocation')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>

              {(!normalizedQuery || t('ExecutionEnvironment.local').toLowerCase().includes(normalizedQuery) || 'local'.includes(normalizedQuery)) && (
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={value.kind === 'local'}
                  className="env-picker-item"
                  data-selected={value.kind === 'local' || undefined}
                  onClick={() => { onChange({ kind: 'local' }); close() }}
                >
                  <span className="env-picker-item-icon"><LaptopIcon /></span>
                  <span className="env-picker-item-body">
                    <span className="env-picker-item-label">{t('ExecutionEnvironment.local')}</span>
                    <span className="env-picker-item-desc">{t('ExecutionEnvironment.localDescription')}</span>
                  </span>
                  <span className="env-picker-item-trail">{value.kind === 'local' && <CheckIcon />}</span>
                </button>
              )}

              {supportsCloud && (!normalizedQuery || t('ExecutionEnvironment.cloud').toLowerCase().includes(normalizedQuery) || 'cloud'.includes(normalizedQuery) || filteredCloud.length > 0) && (
                <button
                  type="button"
                  role="menuitem"
                  className="env-picker-item"
                  data-selected={value.kind === 'cloud' || undefined}
                  onClick={() => { setView('cloud'); setStatus(null) }}
                >
                  <span className="env-picker-item-icon"><CloudIcon /></span>
                  <span className="env-picker-item-body">
                    <span className="env-picker-item-row">
                      <span className="env-picker-item-label">{t('ExecutionEnvironment.cloud')}</span>
                      <span className="env-picker-item-summary">{cloudSummary}</span>
                    </span>
                    <span className="env-picker-item-desc">{t('ExecutionEnvironment.cloudDescription')}</span>
                  </span>
                  <span className="env-picker-item-trail">
                    {value.kind === 'cloud' && <CheckIcon />}
                    <ChevronRightIcon />
                  </span>
                </button>
              )}

              {supportsSsh && (!normalizedQuery || t('ExecutionEnvironment.ssh').toLowerCase().includes(normalizedQuery) || 'ssh'.includes(normalizedQuery) || filteredSsh.length > 0) && (
                <>
                  <div className="env-picker-divider" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    className="env-picker-item"
                    data-selected={value.kind === 'ssh' || undefined}
                    onClick={() => { setView('ssh'); setStatus(null) }}
                  >
                    <span className="env-picker-item-icon"><TerminalIcon /></span>
                    <span className="env-picker-item-body">
                      <span className="env-picker-item-row">
                        <span className="env-picker-item-label">{t('ExecutionEnvironment.ssh')}</span>
                        {value.kind === 'ssh' && <span className="env-picker-item-summary">{value.hostLabel || value.host}</span>}
                      </span>
                    </span>
                    <span className="env-picker-item-trail">
                      {value.kind === 'ssh' && <CheckIcon />}
                      <ChevronRightIcon />
                    </span>
                  </button>
                </>
              )}
            </>
          )}

          {view === 'cloud' && (
            <>
              <div className="env-picker-subhead">
                <button type="button" className="env-picker-back" onClick={() => { setView('root'); setAddingCloud(false); setStatus(null) }}>←</button>
                <span>{t('ExecutionEnvironment.cloud')}</span>
              </div>
              <div className="env-picker-list">
                {filteredCloud.map((item) => {
                  const selected = value.kind === 'cloud' && (value.environmentId ?? null) === item.id
                  const displayLabel = item.source === 'default' ? defaultCloudLabel : item.label
                  return (
                    <div key={item.id ?? '__default__'} className="env-picker-row-wrap">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="env-picker-item"
                        data-selected={selected || undefined}
                        onClick={() => pickCloud(item)}
                      >
                        <span className="env-picker-item-icon"><CloudIcon /></span>
                        <span className="env-picker-item-body">
                          <span className="env-picker-item-label">{displayLabel}</span>
                          {item.description && <span className="env-picker-item-desc">{item.description}</span>}
                        </span>
                        <span className="env-picker-item-trail">{selected && <CheckIcon />}</span>
                      </button>
                      {item.source === 'saved' && item.id && (
                        <button type="button" className="env-picker-delete" aria-label={t('ExecutionEnvironment.delete')} onClick={() => void removeCloud(item.id!)}>
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="env-picker-divider" role="separator" />
              {!addingCloud ? (
                <button type="button" className="env-picker-item" onClick={() => setAddingCloud(true)}>
                  <span className="env-picker-item-icon"><PlusIcon /></span>
                  <span className="env-picker-item-label">
                    {cloudSpec?.targetKind === 'project' ? t('ExecutionEnvironment.addCloudProject') : t('ExecutionEnvironment.addCloudEnv')}
                  </span>
                </button>
              ) : (
                <div className="env-picker-form">
                  <input
                    type="text"
                    autoFocus
                    placeholder={cloudSpec?.placeholder || t('ExecutionEnvironment.cloudIdPlaceholder')}
                    value={cloudId}
                    onChange={(event) => setCloudId(event.target.value)}
                  />
                  <input
                    type="text"
                    placeholder={t('ExecutionEnvironment.optionalName')}
                    value={cloudLabel}
                    onChange={(event) => setCloudLabel(event.target.value)}
                  />
                  {status && <div className="env-picker-status" data-tone={status.tone}>{status.text}</div>}
                  <div className="env-picker-form-actions">
                    <button type="button" className="button ghost" onClick={() => { setAddingCloud(false); setStatus(null) }}>{t('ExecutionEnvironment.cancel')}</button>
                    <button type="button" className="button primary" disabled={!cloudId.trim()} onClick={() => void saveCloud()}>{t('ExecutionEnvironment.save')}</button>
                  </div>
                </div>
              )}
            </>
          )}

          {view === 'ssh' && (
            <>
              <div className="env-picker-subhead">
                <button type="button" className="env-picker-back" onClick={() => { setView('root'); setAddingSsh(false); setStatus(null) }}>←</button>
                <span>{t('ExecutionEnvironment.ssh')}</span>
              </div>
              {!sshAvailable && <div className="env-picker-status" data-tone="error">{t('ExecutionEnvironment.sshUnavailable')}</div>}
              <div className="env-picker-list">
                {filteredSsh.length === 0 && !addingSsh && (
                  <div className="env-picker-status">{t('ExecutionEnvironment.noSshHosts')}</div>
                )}
                {filteredSsh.map((item) => {
                  const selected = value.kind === 'ssh' && value.host === item.host
                  const desc = item.label
                    ? item.host
                    : item.hostname
                      ? [item.user ? `${item.user}@${item.hostname}` : item.hostname, item.source === 'ssh-config' ? '~/.ssh/config' : null].filter(Boolean).join(' · ')
                      : item.source === 'ssh-config' ? '~/.ssh/config' : item.defaultPath
                  return (
                    <div key={item.host} className="env-picker-row-wrap">
                      <button
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="env-picker-item"
                        data-selected={selected || undefined}
                        disabled={!sshAvailable}
                        onClick={() => pickSsh(item)}
                      >
                        <span className="env-picker-item-icon"><TerminalIcon /></span>
                        <span className="env-picker-item-body">
                          <span className="env-picker-item-label">{item.label || item.host}</span>
                          {desc && <span className="env-picker-item-desc">{desc}</span>}
                        </span>
                        <span className="env-picker-item-trail">{selected && <CheckIcon />}</span>
                      </button>
                      {item.source === 'saved' && sshHosts.some((saved) => saved.host === item.host && saved.source === 'saved') && (
                        <button type="button" className="env-picker-delete" aria-label={t('ExecutionEnvironment.delete')} onClick={() => void removeSsh(item.host)}>
                          <TrashIcon />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="env-picker-divider" role="separator" />
              {!addingSsh ? (
                <button type="button" className="env-picker-item" disabled={!sshAvailable} onClick={() => setAddingSsh(true)}>
                  <span className="env-picker-item-icon"><PlusIcon /></span>
                  <span className="env-picker-item-label">{t('ExecutionEnvironment.addSshHost')}</span>
                </button>
              ) : (
                <div className="env-picker-form">
                  <input
                    type="text"
                    autoFocus
                    placeholder={t('ExecutionEnvironment.sshHostPlaceholder')}
                    value={sshHostInput}
                    onChange={(event) => setSshHostInput(event.target.value)}
                  />
                  <input
                    type="text"
                    placeholder={t('ExecutionEnvironment.optionalName')}
                    value={sshLabelInput}
                    onChange={(event) => setSshLabelInput(event.target.value)}
                  />
                  <input
                    type="text"
                    placeholder={t('ExecutionEnvironment.sshDefaultPathPlaceholder')}
                    value={sshPathInput}
                    onChange={(event) => setSshPathInput(event.target.value)}
                  />
                  {status && <div className="env-picker-status" data-tone={status.tone}>{status.text}</div>}
                  <div className="env-picker-form-actions">
                    <button type="button" className="button ghost" disabled={!sshHostInput.trim() || testing} onClick={() => void testSsh()}>
                      {t('ExecutionEnvironment.testConnection')}
                    </button>
                    <button type="button" className="button ghost" onClick={() => { setAddingSsh(false); setStatus(null) }}>{t('ExecutionEnvironment.cancel')}</button>
                    <button type="button" className="button primary" disabled={!sshHostInput.trim()} onClick={() => void saveSsh()}>{t('ExecutionEnvironment.save')}</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
