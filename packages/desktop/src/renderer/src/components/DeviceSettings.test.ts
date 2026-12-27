import { createElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { DevicePlatformStatus, DevicesStatus } from '@antumi/protocol'
import { deviceOptions, NoDevice, openingDevice } from './DevicePanel'
import { DevicesSettingsPanel, openingOptions, overallState } from './DeviceSettings'
import { renderToStaticMarkup } from '../test-host'

const platform = (more: Partial<DevicePlatformStatus> & Pick<DevicePlatformStatus, 'platform'>): DevicePlatformStatus => ({
  state: 'ready', path: null, message: null, component: { state: 'none', bytes: null, received: 0, error: null }, ...more
})

const status: DevicesStatus = {
  enabled: true,
  settings: { opening: 'last', androidClipboard: false, androidSdk: '/sdk', devecoStudio: null },
  platforms: [
    platform({ platform: 'android', path: '/sdk', component: { state: 'needed', bytes: 5 * 1024 ** 2, received: 0, error: null } }),
    platform({ platform: 'harmony', state: 'missing' }),
    platform({ platform: 'ios', state: 'unsupported' })
  ],
  devices: [{ id: 'android:Pixel_9', platform: 'android', name: 'Pixel 9', osVersion: '16', state: 'booted', startedHere: false, conversationId: null }],
  lastDeviceId: 'android:Pixel_9'
}

afterEach(() => vi.unstubAllGlobals())

const settings = (next: DevicesStatus) => {
  vi.stubGlobal('window', { antumi: {} })
  return renderToStaticMarkup(createElement(DevicesSettingsPanel, { status: next, onStatus: () => {} }))
}

it('shows nothing but the switch while off', () => {
  const html = settings({ ...status, enabled: false, platforms: [], devices: [] })
  expect(html).toContain('启用手机模拟器')
  expect(html).not.toContain('可用性')
  expect(html).not.toContain('打开时')
})

it('lists each platform, what to download and why iOS cannot run', () => {
  const html = settings(status)
  expect(html).toContain('已检测 1 个模拟器')
  expect(html).toContain('/sdk')
  expect(html).toContain('下载组件（5 MB）')
  expect(html).toContain('Apple 芯片')
  expect(html).toContain('鸿蒙模拟器 (DevEco Studio)')
  // Only a folder the user chose has a way back.
  expect(html.match(/自动查找/g)).toHaveLength(1)
  expect(html.match(/选择文件夹/g)).toHaveLength(2)
})

it('says how far a download is', () => {
  const [android, ...rest] = status.platforms
  const html = settings({ ...status, platforms: [{ ...android!, component: { state: 'downloading', bytes: 100, received: 40, error: null } }, ...rest] })
  expect(html).toContain('正在下载… 40%')
  expect(html).not.toContain('下载组件')
})

it('sums the platforms up', () => {
  expect(overallState(status)).toBe('ready')
  expect(overallState({ ...status, platforms: [] })).toBe('checking')
  expect(overallState({ ...status, platforms: [platform({ platform: 'android', state: 'missing' })] })).toBe('none')
})

it('keeps an emulator chosen before among the choices once it is gone', () => {
  const gone = { ...status, settings: { ...status.settings, opening: 'android:Old' } }
  expect(openingOptions(gone).map((option) => option.label)).toContain('Old')
  expect(openingDevice(gone)).toBeNull()
})

it('opens what the setting says', () => {
  expect(openingDevice(status)).toBe('android:Pixel_9')
  expect(openingDevice({ ...status, settings: { ...status.settings, opening: 'ask' } })).toBeNull()
  expect(openingDevice({ ...status, lastDeviceId: 'android:Old' })).toBeNull()
  expect(deviceOptions(status.devices)[0]).toMatchObject({ section: 'Android', suffix: '16', status: '运行中' })
})

it('says where to make an emulator for a platform that has none', () => {
  const html = renderToStaticMarkup(createElement(NoDevice, { status: { ...status, platforms: [platform({ platform: 'harmony' })] } }))
  expect(html).toContain('DevEco Studio 里创建')
  expect(html).toContain('在上方选择')
})
