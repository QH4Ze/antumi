import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { devEcoFolders, findDevEco, parseInstances, type Computer } from './harmony-deveco'

const settings = { opening: 'last' as const, androidClipboard: false, androidSdk: null, devecoStudio: null }

function computer(platform: NodeJS.Platform, files: string[], home = '/home/u'): Computer {
  const under = platform === 'win32' ? path.win32 : path.posix
  return {
    platform, home,
    has: async (file) => files.some((known) => known === file || known.startsWith(file + under.sep)),
    list: async (dir) => files.filter((file) => under.dirname(file) === dir).map((file) => under.basename(file))
  }
}

const inside = (root: string) => ['tools/emulator/Emulator', 'sdk/default/openharmony/toolchains/hdc', 'plugins/screen-mirroring/lib/hosScrcpy-1.0.9.jar', 'plugins/screen-mirroring/lib/hosScrcpy-1.0.20-beta.jar', 'plugins/screen-mirroring/lib/screen-mirroring-26.0.0.865.jar'].map((file) => `${root}/${file}`)

describe('finding DevEco Studio', () => {
  it('takes the app itself on a Mac, and the newest of its mirroring', async () => {
    const root = '/Applications/DevEco-Studio.app/Contents'
    const expected = { root, emulator: `${root}/tools/emulator/Emulator`, hdc: `${root}/sdk/default/openharmony/toolchains/hdc`, mirroring: `${root}/plugins/screen-mirroring/lib/hosScrcpy-1.0.20-beta.jar` }
    expect(await findDevEco({ settings, env: {} }, computer('darwin', inside(root)))).toEqual(expected)
    const moved = inside('/x/DevEco.app/Contents')
    expect(await findDevEco({ settings, env: {} }, computer('darwin', moved))).toBeNull()
    for (const devecoStudio of ['/x/DevEco.app', '/x/DevEco.app/Contents']) expect((await findDevEco({ settings: { ...settings, devecoStudio }, env: {} }, computer('darwin', moved)))?.root).toBe('/x/DevEco.app/Contents')
    // One the user named that is wrong is not made up for.
    expect(await findDevEco({ settings: { ...settings, devecoStudio: '/nope' }, env: {} }, computer('darwin', inside(root)))).toBeNull()
  })

  it('looks where Windows installs it, and says what is lacking', async () => {
    const env = { ProgramFiles: 'C:\\Program Files', DEVECO_SDK_HOME: 'E:\\DevEco\\sdk' }
    expect(devEcoFolders(env, { platform: 'win32', home: 'C:\\Users\\u' }).slice(0, 2)).toEqual(['E:\\DevEco', 'C:\\Program Files\\Huawei\\DevEco Studio'])
    const root = 'C:\\Program Files\\Huawei\\DevEco Studio'
    expect(await findDevEco({ settings, env }, computer('win32', [`${root}\\tools\\emulator\\Emulator.exe`]))).toEqual({ root, emulator: `${root}\\tools\\emulator\\Emulator.exe`, hdc: null, mirroring: null })
    expect(devEcoFolders({}, { platform: 'linux', home: '/home/u' })).toEqual([])
  })
})

describe('the emulators DevEco Studio lists', () => {
  it('reads their names, whether they run, and which system they need', () => {
    const listed = [
      { name: 'Mate 90 Pro', isRunning: 'true', instancePath: '/u/deployed/Mate 90 Pro', imageRoot: '/u/Sdk', imageSubPath: 'system-image/HarmonyOS-7.0.0/phone_all_arm/', 'os.osVersion': 'HarmonyOS 7.0.0(26.0.0)' },
      { name: '我的 平板', isRunning: 'false', instancePath: '/u/deployed/我的 平板', 'os.osVersion': 'HarmonyOS 6.0.1(21) Beta1' }, { nonsense: 1 }
    ]
    expect(parseInstances(`[WARNING]something\n${JSON.stringify(listed, null, 4)}\n`)).toEqual([
      { name: 'Mate 90 Pro', running: true, path: '/u/deployed/Mate 90 Pro', imageRoot: '/u/Sdk', image: path.join('/u/Sdk/system-image/HarmonyOS-7.0.0/phone_all_arm/'), osVersion: '7.0.0' },
      { name: '我的 平板', running: false, path: '/u/deployed/我的 平板', imageRoot: null, image: null, osVersion: '6.0.1 Beta1' }
    ])
    expect(parseInstances('[Empty]\n')).toEqual([])
    expect(() => parseInstances('Please accept the agreement')).toThrow('agreement')
  })
})
