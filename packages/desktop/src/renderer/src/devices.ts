import type { Device, DevicePlatform, DevicesStatus, RpcConnection } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { useHostKey } from './host-scope'
import { coreOf } from './hosts'
import { localized, t } from './i18n'
import { hiddenUtilityPanel, useWindow } from './window-store'

// This computer's phone emulators (docs/DEVICES.md): the panel connects to them on loopback, so
// they are offered only for the backend that runs here, and never to a browser.

const served = (features: readonly string[] | undefined): boolean =>
  (features?.includes('devices') ?? false) && !(typeof window !== 'undefined' && window.antumi?.web)

export function followsDevices(host: HostKey, rpc: Pick<RpcConnection, 'features'>): boolean {
  return host === 'local' && served(rpc.features)
}

// Whether this computer's backend has them, from any scope.
export function useDevicesSupported(): boolean {
  const useLocal = coreOf('local')
  return useLocal((s) => served(s.rpc?.features))
}

// And whether what is in front is on this computer.
export function useDevicesHere(): boolean {
  const supported = useDevicesSupported()
  return useHostKey() === 'local' && supported
}

export function receiveDevices(host: HostKey, devices: DevicesStatus): void {
  coreOf(host).setState({ devices })
  if (!devices.enabled) useWindow.setState((w) => (w.devicesPanelOpen ? hiddenUtilityPanel(w, 'devices') : {}))
}

export const DEVICE_PLATFORM_NAMES: Record<DevicePlatform, string> = localized(() => ({
  android: 'Android',
  harmony: t('DevicePanel.harmony'),
  ios: 'iOS'
}))

export function devicesOfPlatform(devices: readonly Device[], platform: DevicePlatform): Device[] {
  return devices.filter((device) => device.platform === platform)
}
