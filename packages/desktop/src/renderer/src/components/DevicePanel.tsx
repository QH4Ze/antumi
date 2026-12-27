import { useState } from 'react'
import { DEVICE_PLATFORMS, type Device, type DevicePlatform, type DevicesStatus } from '@antumi/protocol'
import { useCore, useHostKey, usePerform } from '../core-store'
import { DEVICE_PLATFORM_NAMES, devicesOfPlatform, receiveDevices } from '../devices'
import { localized, t } from '../i18n'
import { setDevicesMaximized, setSettingsOpen, toggleDevicesPanel, useWindow } from '../window-store'
import { ChatPicker, type PickerOption } from './ChatPicker'
import { ComponentControl } from './DeviceSettings'
import { DeviceScreenView } from './DeviceScreenView'
import { CloseIcon, EmulatorIcon, MaximizeIcon, RefreshIcon, RestoreIcon } from './icons'
import { useShown } from './use-shown'
import './devices.css'

const NONE_MADE: Record<DevicePlatform, string> = localized(() => ({
  android: t('DevicePanel.noAndroid'),
  harmony: t('DevicePanel.noHarmony'),
  ios: t('DevicePanel.noIos')
}))

// What a new panel opens, as far as it is there.
export function openingDevice(status: DevicesStatus): string | null {
  const { opening } = status.settings
  const id = opening === 'ask' ? null : opening === 'last' ? status.lastDeviceId : opening
  return status.devices.some((device) => device.id === id) ? id : null
}

export function DevicePanel() {
  const status = useCore((s) => s.devices)
  const maximized = useWindow((s) => s.devicesMaximized)
  const [picked, setPicked] = useState<string | null>(null)
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const shown = useShown(panel)
  const initial = status?.enabled && !picked ? openingDevice(status) : null
  // Kept once chosen: which was last used moves as others are opened.
  if (initial) setPicked(initial)
  const device = status?.enabled ? status.devices.find((each) => each.id === picked) : undefined
  const maximizeText = maximized ? t('BrowserSidePanel.restore') : t('BrowserSidePanel.maximize')
  return (
    <aside ref={setPanel} className="side-panel device-panel" aria-label={t('DevicePanel.title')} data-maximized={maximized || undefined}>
      <header className="terminal-panel-header device-panel-header">
        <h2>
          <EmulatorIcon />
          {status?.enabled
            ? <ChatPicker label={t('DevicePanel.emulator')} placement="below" value={device?.id ?? null} placeholder={t('DevicePanel.choose')} options={deviceOptions(status.devices)} disabled={status.devices.length === 0} onChange={setPicked} />
            : t('DevicePanel.title')}
        </h2>
        <button type="button" className="tool-button" aria-label={maximizeText} data-tooltip={maximizeText} onClick={() => setDevicesMaximized(!maximized)}>{maximized ? <RestoreIcon /> : <MaximizeIcon />}</button>
        <button type="button" className="tool-button" aria-label={t('DevicePanel.hide')} data-tooltip={t('DevicePanel.hide')} onClick={toggleDevicesPanel}><CloseIcon /></button>
      </header>
      {status && device
        ? <DeviceScreenView key={device.id} device={device} status={status} shown={shown} />
        : <div className="device-stage"><NoDevice status={status} /></div>}
    </aside>
  )
}

export function deviceOptions(devices: readonly Device[]): PickerOption[] {
  return DEVICE_PLATFORMS.flatMap((platform) => devicesOfPlatform(devices, platform).map((device): PickerOption => ({
    value: device.id,
    label: device.name,
    section: DEVICE_PLATFORM_NAMES[platform],
    icon: <span className="device-dot" data-running={device.state === 'booted' || undefined} />,
    ...(device.osVersion ? { suffix: device.osVersion } : {}),
    ...(device.state === 'booted' ? { status: t('DevicePanel.running') } : {})
  })))
}

export function NoDevice({ status }: { status: DevicesStatus | null }) {
  const perform = usePerform()
  const host = useHostKey()
  if (!status) return <div className="device-state"><p>{t('DevicePanel.loading')}</p></div>
  const settings = <button type="button" className="button small" onClick={() => setSettingsOpen(true, 'devices')}>{t('DevicePanel.openSettings')}</button>
  if (!status.enabled) return <div className="device-state"><p>{t('DevicePanel.off')}</p>{settings}</div>
  const without = status.platforms.filter((each) => (each.state === 'ready' || each.state === 'needs-setup') && devicesOfPlatform(status.devices, each.platform).length === 0)
  const checking = status.platforms.length === 0 || status.platforms.some((each) => each.state === 'checking')
  const nothing = status.devices.length === 0 && without.length === 0
  return (
    <div className="device-state">
      {status.devices.length > 0 && <p>{t('DevicePanel.chooseAbove')}</p>}
      {without.map((each) => <p key={each.platform}>{NONE_MADE[each.platform]}</p>)}
      {/* A component can be fetched before there is an emulator to open. */}
      {without.map((each) => <ComponentControl key={each.platform} platform={each} onStatus={(next) => receiveDevices(host, next)} />)}
      {nothing && <p>{checking ? t('DevicePanel.looking') : t('DevicePanel.noTools')}</p>}
      {nothing && !checking && settings}
      <button type="button" className="button ghost small" onClick={() => void perform((rpc) => rpc.call('devices.refresh', {})).then((next) => { if (next) receiveDevices(host, next) })}>
        <RefreshIcon />{t('DeviceSettings.refresh')}
      </button>
    </div>
  )
}
