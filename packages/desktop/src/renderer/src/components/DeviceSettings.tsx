import { useState } from 'react'
import { antumiToolsOn, DEVICE_PLATFORMS, type Device, type DevicePlatform, type DevicePlatformStatus, type DeviceSettingsChange, type DevicesStatus } from '@antumi/protocol'
import { setChatSettings, useCore, useHostKey, usePerform } from '../core-store'
import { canPickFolder, pickFolder } from '../desktop-bridge'
import { DEVICE_PLATFORM_NAMES, devicesOfPlatform, receiveDevices } from '../devices'
import { localized, t } from '../i18n'
import { formatBytes } from '../worktree-groups'
import { ChatPicker, type PickerOption } from './ChatPicker'
import { SettingsRow, Toggle } from './SettingsControls'
import { CheckIcon, InfoIcon, RefreshIcon, WarningIcon } from './icons'
import './devices.css'

// 设置 → 手机模拟器 (docs/DEVICES.md), this computer's.

const TOOL_NAMES: Record<DevicePlatform, string> = localized(() => ({
  android: 'Android SDK',
  harmony: t('DeviceSettings.harmonyTool'),
  ios: t('DeviceSettings.iosTool')
}))

const STATE_TEXT: Record<DevicePlatformStatus['state'], string> = localized(() => ({
  checking: t('DeviceSettings.checking'),
  ready: t('DeviceSettings.ready'),
  missing: t('DeviceSettings.missing'),
  'needs-setup': t('DeviceSettings.needsSetup'),
  unsupported: t('DeviceSettings.unsupported'),
  error: t('DeviceSettings.error')
}))

type Change = (status: DevicesStatus) => void

export function DeviceSettings() {
  const status = useCore((s) => s.devices)
  const host = useHostKey()
  if (!status) return <p className="muted device-settings-loading">{t('DevicePanel.loading')}</p>
  return <DevicesSettingsPanel status={status} onStatus={(next) => receiveDevices(host, next)} />
}

export function DevicesSettingsPanel({ status, onStatus }: { status: DevicesStatus; onStatus: Change }) {
  const perform = usePerform()
  const apply = (next: DevicesStatus | null) => { if (next) onStatus(next) }
  const change = (settings: DeviceSettingsChange) => void perform((rpc) => rpc.call('devices.setSettings', settings)).then(apply)
  return (
    <>
      <SettingsRow
        label={t('DeviceSettings.enable')}
        description={t('DeviceSettings.enableDescription')}
        control={(labelId) => <Toggle labelId={labelId} checked={status.enabled} onChange={(enabled) => void perform((rpc) => rpc.call('devices.setEnabled', { enabled })).then(apply)} />}
      />
      {status.enabled && (
        <>
          <Availability status={status} onStatus={onStatus} />
          {DEVICE_PLATFORMS.map((platform) => {
            const found = status.platforms.find((each) => each.platform === platform)
            return found ? <PlatformRow key={platform} platform={found} status={status} onStatus={onStatus} change={change} /> : null
          })}
          <SettingsRow
            label={t('DeviceSettings.opening')}
            control={() => (
              <ChatPicker
                label={t('DeviceSettings.opening')}
                placement="below"
                align="end"
                value={status.settings.opening}
                placeholder={t('DeviceSettings.openingLast')}
                options={openingOptions(status)}
                onChange={(opening) => change({ opening })}
              />
            )}
          />
          <SettingsRow
            label={t('DeviceSettings.clipboard')}
            description={t('DeviceSettings.clipboardDescription')}
            control={(labelId) => <Toggle labelId={labelId} checked={status.settings.androidClipboard} onChange={(androidClipboard) => change({ androidClipboard })} />}
          />
          <AgentToolsRow />
        </>
      )}
    </>
  )
}

// The same switch as 设置 → Antumi 工具's.
function AgentToolsRow() {
  const host = useHostKey()
  const groups = useCore((s) => s.chatSettings?.antumiTools)
  if (!groups) return null
  return (
    <SettingsRow
      label={t('DeviceSettings.agentTools')}
      description={t('DeviceSettings.agentToolsDescription')}
      control={(labelId) => <Toggle labelId={labelId} checked={antumiToolsOn(groups).devices} onChange={(devices) => void setChatSettings(host, { antumiTools: { devices } })} />}
    />
  )
}

export function openingOptions(status: DevicesStatus): PickerOption[] {
  const { opening } = status.settings
  const options: PickerOption[] = [
    { value: 'last', label: t('DeviceSettings.openingLast') },
    { value: 'ask', label: t('DeviceSettings.openingAsk') },
    ...DEVICE_PLATFORMS.flatMap((platform) => devicesOfPlatform(status.devices, platform).map((device: Device): PickerOption => (
      { value: device.id, label: device.name, section: DEVICE_PLATFORM_NAMES[platform], ...(device.osVersion ? { suffix: device.osVersion } : {}) }
    )))
  ]
  // One chosen before and not found now still says which it was.
  if (!options.some((option) => option.value === opening)) options.push({ value: opening, label: opening.slice(opening.indexOf(':') + 1) })
  return options
}

export function overallState(status: DevicesStatus): 'ready' | 'checking' | 'none' {
  if (status.platforms.some((each) => each.state === 'ready')) return 'ready'
  return status.platforms.length === 0 || status.platforms.some((each) => each.state === 'checking') ? 'checking' : 'none'
}

function Availability({ status, onStatus }: { status: DevicesStatus; onStatus: Change }) {
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const overall = overallState(status)
  const refresh = () => {
    setBusy(true)
    void perform((rpc) => rpc.call('devices.refresh', {})).then((next) => { setBusy(false); if (next) onStatus(next) })
  }
  return (
    <SettingsRow
      label={t('DeviceSettings.availability')}
      description={t('DeviceSettings.found', { count: status.devices.length })}
      control={() => (
        <span className="device-availability">
          <span className="device-badge" data-state={overall} role="status">
            {overall === 'ready' ? t('DeviceSettings.available') : overall === 'checking' ? t('DeviceSettings.checking') : t('DeviceSettings.unavailable')}
          </span>
          <button type="button" className="tool-button" aria-label={t('DeviceSettings.refresh')} data-tooltip={t('DeviceSettings.refresh')} aria-busy={busy || undefined} disabled={busy} onClick={refresh}><RefreshIcon /></button>
        </span>
      )}
    />
  )
}

function PlatformRow({ platform, status, onStatus, change }: { platform: DevicePlatformStatus; status: DevicesStatus; onStatus: Change; change: (settings: DeviceSettingsChange) => void }) {
  const host = useHostKey()
  const folder = platform.platform === 'android' ? 'androidSdk' : platform.platform === 'harmony' ? 'devecoStudio' : null
  const chosen = folder ? status.settings[folder] : null
  const name = TOOL_NAMES[platform.platform]
  const choose = async () => {
    const picked = await pickFolder(host, chosen ?? platform.path ?? undefined, t('DeviceSettings.chooseFolderFor', { name }))
    if (picked && folder) change({ [folder]: picked })
  }
  return (
    <SettingsRow
      label={<span className="device-platform"><StateMark state={platform.state} />{name}</span>}
      description={
        <>
          {platform.path && <span className="device-path">{platform.path}</span>}
          <span className="device-message">{platformMessage(platform)}</span>
        </>
      }
      control={() => (
        <span className="device-platform-controls">
          <ComponentControl platform={platform} onStatus={onStatus} />
          {folder && chosen !== null && <button type="button" className="button ghost small" onClick={() => change({ [folder]: null })}>{t('DeviceSettings.automatic')}</button>}
          {folder && canPickFolder() && <button type="button" className="button small" onClick={() => void choose()}>{t('DeviceSettings.chooseFolder')}</button>}
        </span>
      )}
    />
  )
}

export function platformMessage(platform: DevicePlatformStatus): string {
  if (platform.platform === 'ios' && platform.state === 'unsupported') return t('DeviceSettings.iosUnsupported')
  return platform.message ?? STATE_TEXT[platform.state]
}

function StateMark({ state }: { state: DevicePlatformStatus['state'] }) {
  return (
    <span className="device-state-mark" data-state={state} role="img" aria-label={STATE_TEXT[state]}>
      {state === 'ready' ? <CheckIcon /> : state === 'needs-setup' || state === 'error' ? <WarningIcon /> : state === 'checking' ? <RefreshIcon /> : <InfoIcon />}
    </span>
  )
}

// What Antumi itself has to fetch before the platform's screen can be shown; the panel shows it too.
export function ComponentControl({ platform, onStatus }: { platform: DevicePlatformStatus; onStatus: Change }) {
  const perform = usePerform()
  const { state, bytes, received, error } = platform.component
  if (state === 'downloading') {
    const percent = bytes ? Math.min(100, Math.floor((received / bytes) * 100)) : null
    return (
      <span className="device-download" role="status">
        <progress {...(percent === null ? {} : { value: percent, max: 100 })} aria-label={t('DeviceSettings.downloading')} />
        <span className="muted">{percent === null ? t('DeviceSettings.downloading') : t('DeviceSettings.downloadingPercent', { percent })}</span>
      </span>
    )
  }
  if (state !== 'needed' && state !== 'failed') return null
  return (
    <span className="device-download">
      {state === 'failed' && <span className="device-download-error" role="alert">{error ?? t('DeviceSettings.downloadFailed')}</span>}
      <button type="button" className="button small" onClick={() => void perform((rpc) => rpc.call('devices.download', { platform: platform.platform })).then((next) => { if (next) onStatus(next) })}>
        {bytes === null ? t('DeviceSettings.download') : t('DeviceSettings.downloadSize', { size: formatBytes(bytes) })}
      </button>
    </span>
  )
}
