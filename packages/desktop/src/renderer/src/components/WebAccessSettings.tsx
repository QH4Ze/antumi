import { useEffect, useState } from 'react'
import { WEB_DEFAULT_PORT, WEB_ORIGINS_MAX, WebPort, type WebAccessStatus, type WebDevice, type WebSignIn } from '@antumi/protocol'
import type { RemoteBackend } from '../../../shared/backend-location'
import { askConfirm } from '../confirm-dialog'
import { useCore, usePerform, useHostKey } from '../core-store'
import { backendAccess } from '../desktop-bridge'
import { t } from '../i18n'
import { agoText } from '../labels'
import { isHttp, linkUsed, readOrigins, signInLinks, tunnelCommand, type SignInLink } from '../web-access'
import { lacksFiles, sendWebFiles, useWebFiles } from '../web-files'
import type { NotificationAccess } from '../web/web-client'
import { CopyButton } from './CopyButton'
import { SettingsGroup, SettingsRow, Toggle } from './SettingsControls'
import { GlobeIcon, MonitorIcon } from './icons'
import { coreOf } from '../hosts'
import { useHostPlace } from '../host-place'

// 设置 → 网页访问 (docs/WEB.md). The desktop decides who may sign in; a browser sees only its own sign-in.

type SetStatus = (status: WebAccessStatus | null) => void

export function useWebAccessSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('web-access') ?? false)
}

function useWebAccessStatus(): [WebAccessStatus | null, SetStatus] {
  const perform = usePerform()
  const rpc = useCore((s) => s.rpc)
  const [status, setStatus] = useState<WebAccessStatus | null>(null)
  useEffect(() => {
    if (!rpc) return
    let live = true
    const off = rpc.on('web.changed', ({ status: next }) => { if (live) setStatus(next) })
    void perform((client) => client.call('web.status', {})).then((next) => { if (live && next) setStatus(next) })
    return () => { live = false; off() }
  }, [rpc, perform])
  return [status, (next) => { if (next) setStatus(next) }]
}

export function WebAccessSettings() {
  const [status, setStatus] = useWebAccessStatus()
  if (!status) return <SettingsGroup><p className="muted mobile-empty">{t('WebAccess.loading')}</p></SettingsGroup>
  return window.antumi?.web ? <ThisBrowser status={status} /> : <WebAccessPanel status={status} onStatus={setStatus} />
}

export function webStateText(status: WebAccessStatus, sending: boolean): string {
  switch (status.state) {
    case 'running': return t('WebAccess.running', { port: status.port })
    case 'starting': return t('WebAccess.starting')
    case 'missing-files': return sending ? t('WebAccess.sendingFiles') : t('WebAccess.missingFiles')
    case 'failed': return status.error === 'port-in-use' ? t('MobileSettings.portInUse', { port: status.port }) : t('MobileSettings.failed', { error: status.error ?? '' })
    case 'off': return t('MobileSettings.off')
  }
}

export function WebAccessPanel({ status, onStatus }: { status: WebAccessStatus; onStatus: SetStatus }) {
  const at = useHostPlace()
  const perform = usePerform()
  const host = useHostKey()
  const [where, setWhere] = useState<RemoteBackend | null>(null)
  useEffect(() => { void backendAccess(host).then((access) => setWhere(access.where)) }, [host])
  return (
    <>
      <SettingsGroup title={t('WebAccess.title')} icon={<GlobeIcon />}>
        <SettingsRow
          label={t('WebAccess.allow')}
          description={<>{t('WebAccess.allowDescription', at)}<span className="web-access-warning">{t('WebAccess.warning')}</span></>}
          control={(labelId) => <Toggle labelId={labelId} checked={status.enabled} onChange={(enabled) => void perform((rpc) => rpc.call('web.setEnabled', { enabled })).then(onStatus)} />}
        />
        {status.enabled && <StateRow status={status} elsewhere={where !== null} />}
        <PortRow status={status} onStatus={onStatus} />
        <OriginsRow saved={status.origins} lanOpen={status.lanProxy === true} onStatus={onStatus} />
        {status.lanProxy !== undefined && (
          <SettingsRow
            label={t('WebAccess.lanProxy')}
            description={<>{t('WebAccess.lanProxyDescription', at)}<span className="web-access-warning">{t('WebAccess.lanProxyWarning')}</span></>}
            control={(labelId) => <Toggle labelId={labelId} checked={status.lanProxy === true} onChange={(enabled) => void perform((rpc) => rpc.call('web.setLanProxy', { enabled })).then(onStatus)} />}
          />
        )}
      </SettingsGroup>
      {status.enabled && (
        <SettingsGroup title={t('WebAccess.browsers')} icon={<MonitorIcon />}>
          <SignInRow status={status} host={where?.kind === 'ssh' ? where.host : null} />
          {status.devices.length === 0 && <p className="settings-row-description mobile-empty">{t('WebAccess.noBrowsers')}</p>}
          {status.devices.map((device) => <BrowserRow key={device.id} device={device} onStatus={onStatus} />)}
        </SettingsGroup>
      )}
    </>
  )
}

function StateRow({ status, elsewhere }: { status: WebAccessStatus; elsewhere: boolean }) {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  const { sending, error } = useWebFiles()
  const missing = lacksFiles(status)
  const bad = status.state === 'failed' || (missing && !sending)
  return (
    <SettingsRow
      label={t('MobileSettings.state')}
      description={missing && !sending ? error ? <span className="mobile-field-error" role="alert">{error}</span> : elsewhere ? undefined : t('WebAccess.missingFilesHere') : undefined}
      control={() => (
        <span className="mobile-device-controls">
          <span className={bad ? 'mobile-state-failed' : 'muted'} role="status">{webStateText(status, sending)}</span>
          {missing && elsewhere && !sending && <button type="button" className="button small" onClick={() => { if (rpc) void sendWebFiles(host, rpc) }}>{t('WebAccess.sendFiles')}</button>}
        </span>
      )}
    />
  )
}

function PortRow({ status, onStatus }: { status: WebAccessStatus; onStatus: SetStatus }) {
  const perform = usePerform()
  const [draft, setDraft] = useState(String(status.port))
  useEffect(() => setDraft(String(status.port)), [status.port])
  const port = WebPort.safeParse(Number(draft))
  const changed = port.success && port.data !== status.port
  return (
    <SettingsRow
      label={t('MobileSettings.port')}
      description={t('WebAccess.portDescription', { port: WEB_DEFAULT_PORT })}
      control={(labelId) => (
        <form className="mobile-inline-form" onSubmit={(event) => {
          event.preventDefault()
          if (changed) void perform((rpc) => rpc.call('web.setPort', { port: port.data })).then(onStatus)
        }}>
          <input className="input mobile-port" aria-labelledby={labelId} inputMode="numeric" value={draft} onChange={(event) => setDraft(event.target.value.replace(/\D/g, ''))} />
          <button type="submit" className="button" disabled={!changed}>{t('MobileSettings.save')}</button>
        </form>
      )}
    />
  )
}

const ORIGIN_PROBLEM = { invalid: 'WebAccess.originInvalid', http: 'WebAccess.originHttp', 'http-outdated': 'WebAccess.originHttpOutdated' } as const

function OriginsRow({ saved, lanOpen, onStatus }: { saved: readonly string[]; lanOpen: boolean; onStatus: SetStatus }) {
  const perform = usePerform()
  const lanHttp = useCore((s) => s.rpc?.features.includes('web-lan-http') ?? true)
  const joined = saved.join(', ')
  const [draft, setDraft] = useState(joined)
  useEffect(() => setDraft(joined), [joined])
  const { origins, problem } = readOrigins(draft, lanHttp)
  const changed = origins.join(', ') !== joined
  return (
    <SettingsRow
      label={t('WebAccess.origins')}
      description={problem
        ? <span className="mobile-field-error" role="alert">{problem.kind === 'too-many' ? t('WebAccess.originsTooMany', { max: WEB_ORIGINS_MAX }) : t(ORIGIN_PROBLEM[problem.kind], { address: problem.address })}</span>
        : <>
            {t('WebAccess.originsDescription')}
            {origins.some(isHttp) && <span className="web-access-warning">{t('WebAccess.originHttpWarning')}{!lanOpen && ` ${t('WebAccess.originHttpClosed')}`}</span>}
          </>}
      control={(labelId) => (
        <form className="mobile-inline-form" onSubmit={(event) => {
          event.preventDefault()
          if (!problem && changed) void perform((rpc) => rpc.call('web.setOrigins', { origins })).then(onStatus)
        }}>
          <input className="input mobile-hosts" aria-labelledby={labelId} placeholder="https://antumi.example.com" value={draft} onChange={(event) => setDraft(event.target.value)} />
          <button type="submit" className="button" disabled={problem !== null || !changed}>{t('MobileSettings.save')}</button>
        </form>
      )}
    />
  )
}

function SignInRow({ status, host }: { status: WebAccessStatus; host: string | null }) {
  const perform = usePerform()
  const [made, setMade] = useState<{ link: WebSignIn; before: string[] } | null>(null)
  const running = status.state === 'running'
  const shown = made && running && !linkUsed(made.before, status) ? made.link : null
  const create = () => {
    const before = status.devices.map((device) => device.id)
    void perform((rpc) => rpc.call('web.beginSignIn', {})).then((link) => { if (link) setMade({ link, before }) })
  }
  return (
    <>
      <SettingsRow
        label={t('WebAccess.addBrowser')}
        description={t('WebAccess.addBrowserDescription')}
        control={() => <button type="button" className="button" disabled={!running} onClick={create}>{shown ? t('WebAccess.newLink') : t('WebAccess.createLink')}</button>}
      />
      {shown && <SignInPanel key={shown.code} status={status} link={shown} host={host} />}
    </>
  )
}

function SignInPanel({ status, link, host }: { status: WebAccessStatus; link: WebSignIn; host: string | null }) {
  const [now, setNow] = useState(Date.now())
  const left = Math.max(0, Math.round((link.expiresAt - now) / 1000))
  const expired = left === 0
  useEffect(() => {
    if (expired) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [expired])
  return (
    <div className="web-access-links">
      <p className="settings-row-description" role={expired ? 'alert' : undefined}>{expired ? t('WebAccess.linkExpired') : t('WebAccess.linkExpires', { minutes: Math.floor(left / 60), seconds: String(left % 60).padStart(2, '0') })}</p>
      {!expired && signInLinks(status, link.code, host !== null).map((each) => <SignInLinkRow key={each.address} link={each} port={status.port} host={host} />)}
    </div>
  )
}

function SignInLinkRow({ link, port, host }: { link: SignInLink; port: number; host: string | null }) {
  const command = link.tunnel && host ? tunnelCommand(port, host) : null
  return (
    <div className="web-access-link">
      {command && <>
        <p className="settings-row-description">{t('WebAccess.tunnel')}</p>
        <span className="backend-location-command"><code>{command}</code><CopyButton text={command} label={t('WebAccess.copyCommand')} /></span>
      </>}
      <div className="web-access-link-row">
        <span className="mono web-access-address">{link.address}</span>
        <CopyButton text={link.url} label={t('WebAccess.copyLink')}>{t('WebAccess.copyLink')}</CopyButton>
        {!command && <a className="button small" href={link.url} target="_blank" rel="noopener noreferrer">{t('WebAccess.open')}</a>}
      </div>
    </div>
  )
}

function deviceText(device: WebDevice): string {
  return [
    device.online ? t('MobileSettings.online') : t('MobileSettings.lastSeen', { ago: agoText(device.lastSeenAt) }),
    t('WebAccess.signedInAgo', { ago: agoText(device.signedInAt) }),
    ...(device.approvedBy ? [t('WebAccess.approvedBy', { phone: device.approvedBy })] : [])
  ].join(' · ')
}

function BrowserRow({ device, onStatus }: { device: WebDevice; onStatus: SetStatus }) {
  const perform = usePerform()
  const revoke = async () => {
    const confirmed = await askConfirm({ message: t('WebAccess.revokeConfirm', { name: device.name }), confirm: t('MobileSettings.revoke'), danger: true })
    if (confirmed) onStatus(await perform((rpc) => rpc.call('web.revoke', { deviceId: device.id })))
  }
  return (
    <SettingsRow
      label={<span className="mobile-device-name">{device.online ? <span className="mobile-device-online" aria-hidden="true" /> : null}{device.name}</span>}
      description={deviceText(device)}
      control={() => <button type="button" className="button small" onClick={() => void revoke()}>{t('MobileSettings.revoke')}</button>}
    />
  )
}

export function ThisBrowser({ status }: { status: WebAccessStatus }) {
  const host = useHostKey()
  const web = window.antumi?.web
  const device = status.devices.find((each) => each.id === web?.deviceId())
  const signOut = async () => {
    const id = web?.deviceId()
    if (!web || !await askConfirm({ message: t('WebAccess.signOutConfirm'), confirm: t('WebAccess.signOut'), danger: true })) return
    // Core drops this connection as it revokes, so the answer may never come.
    if (id) await coreOf(host).getState().rpc?.call('web.revoke', { deviceId: id }).catch(() => {})
    web.signedOut()
  }
  return (
    <SettingsGroup title={t('WebAccess.thisBrowser')} icon={<MonitorIcon />}>
      <SettingsRow
        label={device?.name ?? t('WebAccess.thisBrowser')}
        description={device ? t('WebAccess.signedInAgo', { ago: agoText(device.signedInAt) }) : undefined}
        control={() => <button type="button" className="button" onClick={() => void signOut()}>{t('WebAccess.signOut')}</button>}
      />
      <BrowserNotificationsRow />
    </SettingsGroup>
  )
}

const NOTIFICATION_TEXT = { granted: 'WebAccess.notificationsAllowed', denied: 'WebAccess.notificationsBlocked', undecided: 'WebAccess.notificationsAsk' } as const

// Only the user's own click may make a browser ask, so nothing asks on its own.
export function BrowserNotificationsRow() {
  const web = window.antumi?.web
  const [access, setAccess] = useState<NotificationAccess>(() => web?.notificationAccess() ?? 'unsupported')
  if (!web || access === 'unsupported') return null
  return (
    <SettingsRow
      label={t('WebAccess.notifications')}
      description={t(NOTIFICATION_TEXT[access])}
      control={() => access === 'undecided' ? <button type="button" className="button" onClick={() => void web.allowNotifications().then(setAccess)}>{t('WebAccess.allowNotifications')}</button> : null}
    />
  )
}
