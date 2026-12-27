import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Adb } from './android-adb'
import { bootAvd, findRunning, hasStarted, shutdownAvd } from './android-boot'
import { describeAvd, findSdk, listAvds, type AndroidSdk } from './android-sdk'
import { AndroidTarget } from './android-target'
import { downloadFile, matchesPin } from './component-download'
import type { DevicePlatformDriver, FoundDevice, PlatformContext } from './driver'
import { SCRCPY_VERSION } from './scrcpy-protocol'

// Android's emulators, through the SDK the user has (docs/DEVICES.md). An emulator is known by its
// virtual device's name, which stays while its adb serial comes and goes.

const SERVER = {
  urls: [`https://github.com/Genymobile/scrcpy/releases/download/v${SCRCPY_VERSION}/scrcpy-server-v${SCRCPY_VERSION}`],
  bytes: 734_514,
  pin: { sha256: '7adb82c9634e015df3b34d7eef44a2a0fde4cd2a5d302a886e438e47f15c1739' }
}

const serverFile = (context: PlatformContext) => path.join(context.dir, 'android', `scrcpy-server-${SCRCPY_VERSION}`)
const idOf = (avd: string) => `android:${avd}`

function avdOf(id: string): string {
  const avd = /^android:([A-Za-z0-9._-]+)$/.exec(id)?.[1]
  if (!avd) throw new Error(`not an Android emulator: ${id}`)
  return avd
}

async function tools(context: PlatformContext): Promise<{ adb: Adb; emulator: string }> {
  const sdk = await findSdk(context)
  if (!sdk?.adb || !sdk.emulator) throw new Error('Android SDK 里缺少 adb 或 emulator')
  return { adb: new Adb(sdk.adb, context.env), emulator: sdk.emulator }
}

function lacking(sdk: AndroidSdk): string | null {
  if (!sdk.emulator) return 'Android SDK 里没有 Android Emulator，请在 Android Studio 的 SDK Manager 里安装'
  if (!sdk.adb) return 'Android SDK 里没有 Platform-Tools，请在 Android Studio 的 SDK Manager 里安装'
  return null
}

export const androidDriver: DevicePlatformDriver = {
  platform: 'android',
  buttons: ['back', 'home', 'recents', 'power', 'volume-up', 'volume-down'],
  rotates: true,

  async check(context) {
    const sdk = await findSdk(context)
    if (!sdk) return { state: 'missing', path: null, message: context.settings.androidSdk ? '这个文件夹里没有 Android SDK' : null }
    const message = lacking(sdk) ?? (sdk.emulator && (await listAvds(sdk.emulator, context.env)).length === 0 ? '还没有创建模拟器，请在 Android Studio 的 Device Manager 里新建一个' : null)
    return { state: message ? 'needs-setup' : 'ready', path: sdk.root, message }
  },

  component: {
    bytes: SERVER.bytes,
    ready: async (context) => await readFile(serverFile(context)).then((data) => matchesPin(data, SERVER.pin), () => false),
    download: (context, progress, signal) => downloadFile(serverFile(context), { urls: SERVER.urls, pin: SERVER.pin, maxBytes: SERVER.bytes, progress, signal })
  },

  async list(context) {
    const { adb, emulator } = await tools(context)
    const running = new Map<string, FoundDevice['state']>()
    const versions = new Map<string, string>()
    const [avds, emulators] = await Promise.all([listAvds(emulator, context.env), adb.emulators()])
    await Promise.all(emulators.map(async ({ serial, ready }) => {
      const device = adb.on(serial)
      const avd = await device.avdName()
      if (!avd) return
      const up = ready && await hasStarted(device)
      running.set(avd, up ? 'booted' : 'booting')
      if (up) versions.set(avd, (await device.shell('getprop ro.build.version.release').catch(() => '')).trim())
    }))
    // One made with another SDK's emulator still shows while it runs.
    const names = [...new Set([...avds, ...running.keys()])].filter((name) => /^[A-Za-z0-9._-]+$/.test(name))
    return Promise.all(names.map(async (avd): Promise<FoundDevice> => {
      const about = await describeAvd(avd, context.env)
      return { id: idOf(avd), platform: 'android', name: about.name, osVersion: versions.get(avd) || about.osVersion, state: running.get(avd) ?? 'shutdown' }
    }))
  },

  async boot(context, id, signal) {
    await bootAvd({ ...await tools(context), avd: avdOf(id), dir: context.dir, signal })
  },

  async shutdown(context, id) {
    await shutdownAvd((await tools(context)).adb, avdOf(id))
  },

  async target(context, id) {
    const avd = avdOf(id)
    const running = await findRunning((await tools(context)).adb, avd)
    if (!running?.ready) throw new Error('模拟器没有在运行')
    return new AndroidTarget(id, (await describeAvd(avd, context.env)).name, running.device, serverFile(context), context)
  }
}
