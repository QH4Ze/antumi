import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DeviceSettings } from '@antumi/protocol'
import { androidVersion, describeAvd, findSdk, parseAvdList, sdkFolders } from './android-sdk'

const settings: DeviceSettings = { opening: 'last', androidClipboard: false, androidSdk: null, devecoStudio: null }
const dirs: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-sdk-'))
  dirs.push(dir)
  return dir
}
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))

const computer = (...files: string[]) => ({ platform: 'linux' as const, home: '/home/me', runs: async (file: string) => files.includes(file) })

describe('finding the Android SDK', () => {
  it('looks where the variables say, then in each system\'s usual folder', () => {
    expect(sdkFolders({ ANDROID_HOME: '/a', ANDROID_SDK_ROOT: '/a' }, { platform: 'darwin', home: '/Users/me' }).slice(0, 2)).toEqual(['/a', path.join('/Users/me', 'Library/Android/sdk')])
    expect(sdkFolders({ LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, { platform: 'win32', home: 'C:\\Users\\me' })).toEqual(['C:\\Users\\me\\AppData\\Local\\Android\\Sdk'])
  })

  it.skipIf(process.platform === 'win32')('prefers a whole SDK over an earlier one without the emulator', async () => {
    const found = await findSdk({ settings, env: { ANDROID_HOME: '/a' } }, computer('/a/platform-tools/adb', '/home/me/Android/Sdk/platform-tools/adb', '/home/me/Android/Sdk/emulator/emulator'))
    expect(found?.root).toBe('/home/me/Android/Sdk')
  })

  it.skipIf(process.platform === 'win32')('takes the user\'s own folder and no other', async () => {
    const files = ['/home/me/Android/Sdk/platform-tools/adb', '/home/me/Android/Sdk/emulator/emulator']
    expect(await findSdk({ settings: { ...settings, androidSdk: '/mine' }, env: {} }, computer(...files))).toBeNull()
    expect(await findSdk({ settings: { ...settings, androidSdk: '/home/me/Android/Sdk' }, env: {} }, computer(...files))).toMatchObject({ root: '/home/me/Android/Sdk' })
  })

  it.skipIf(process.platform === 'win32')('falls back to adb on PATH', async () => {
    expect(await findSdk({ settings, env: { PATH: 'relative:/usr/bin' } }, computer('/usr/bin/adb'))).toEqual({ root: '/usr/bin', adb: '/usr/bin/adb', emulator: null })
    expect(await findSdk({ settings, env: { PATH: '/usr/bin' } }, computer())).toBeNull()
  })
})

describe('virtual devices', () => {
  it('reads their names out of the emulator\'s notices', () => {
    expect(parseAvdList('INFO    | Storing crashdata in: /tmp\r\nPixel_7_API_36\r\nantumi-test\r\n\r\n')).toEqual(['Pixel_7_API_36', 'antumi-test'])
  })

  it('knows Android\'s version from the API level', () => {
    expect([36, 33, 32, 28, 21, 3].map(androidVersion)).toEqual(['16', '13', '12L', '9', '5.0', null])
  })

  it('names one from its own files, and does without them', async () => {
    const home = tempDir()
    const avd = path.join(home, 'elsewhere')
    mkdirSync(avd)
    writeFileSync(path.join(home, 'Pixel_7.ini'), `avd.ini.encoding=UTF-8\npath=${avd}\ntarget=android-36.1\n`)
    writeFileSync(path.join(avd, 'config.ini'), 'avd.ini.displayname=Pixel 7 演示\n')
    expect(await describeAvd('Pixel_7', { ANDROID_AVD_HOME: home })).toEqual({ name: 'Pixel 7 演示', osVersion: '16' })
    expect(await describeAvd('My_Phone', { ANDROID_AVD_HOME: home })).toEqual({ name: 'My Phone', osVersion: null })
  })
})
