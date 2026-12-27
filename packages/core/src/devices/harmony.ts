import type { DevicePlatformDriver, FoundDevice, PlatformContext } from './driver'
import { bootInstance, shutdownInstance, type HarmonyTools } from './harmony-boot'
import { EmulatorTool, findDevEco } from './harmony-deveco'
import { findEmulator, Hdc } from './harmony-hdc'
import { HarmonyTarget } from './harmony-target'

// HarmonyOS' emulators, through the user's DevEco Studio (docs/DEVICES.md). An emulator is known by
// its instance's name; the port hdc reaches it at is whichever was free.

const idOf = (name: string) => `harmony:${name}`

function nameOf(id: string): string {
  const name = /^harmony:(.+)$/.exec(id)?.[1]
  if (!name) throw new Error(`not a HarmonyOS emulator: ${id}`)
  return name
}

async function tools(context: PlatformContext): Promise<HarmonyTools & { mirroring: string | null }> {
  const found = await findDevEco(context)
  if (!found?.emulator || !found.hdc) throw new Error('DevEco Studio 里缺少模拟器工具或 hdc')
  return { emulator: new EmulatorTool(found.emulator, context.env), hdc: new Hdc(found.hdc, context.env), mirroring: found.mirroring }
}

export const harmonyDriver: DevicePlatformDriver = {
  platform: 'harmony',
  buttons: ['back', 'home', 'recents', 'power', 'volume-up', 'volume-down'],
  rotates: true,

  async check(context) {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return { state: 'unsupported', path: null, message: null }
    const found = await findDevEco(context)
    if (!found) return { state: 'missing', path: null, message: context.settings.devecoStudio ? '这个文件夹里没有 DevEco Studio' : null }
    const message = !found.emulator ? 'DevEco Studio 里没有模拟器工具，请更新 DevEco Studio'
      : !found.hdc ? 'DevEco Studio 里没有 HarmonyOS SDK，请先在 DevEco Studio 里安装'
        : (await new EmulatorTool(found.emulator, context.env).instances()).length === 0 ? '还没有创建模拟器，请在 DevEco Studio 的 Device Manager 里新建一个' : null
    return { state: message ? 'needs-setup' : 'ready', path: found.root, message }
  },

  component: null,

  async list(context) {
    const { emulator, hdc } = await tools(context)
    return Promise.all((await emulator.instances()).map(async ({ name, running, osVersion }): Promise<FoundDevice> => {
      const device = running ? await findEmulator(hdc, name).catch(() => null) : null
      return { id: idOf(name), platform: 'harmony', name, osVersion, state: !running ? 'shutdown' : await device?.hasStarted() ? 'booted' : 'booting' }
    }))
  },

  async boot(context, id, signal) {
    await bootInstance({ ...await tools(context), name: nameOf(id), dir: context.dir, signal })
  },

  async shutdown(context, id) {
    await shutdownInstance((await tools(context)).emulator, nameOf(id))
  },

  async target(context, id) {
    const { emulator, hdc, mirroring } = await tools(context)
    const name = nameOf(id)
    const device = await findEmulator(hdc, name)
    if (!device) throw new Error('模拟器没有在运行')
    return new HarmonyTarget({ id, name, device, emulator, mirroring, context })
  }
}
