import type { DevicePlatformDriver, PlatformContext } from './driver'
import { COMPONENT_BYTES, componentReady, downloadComponent } from './ios-component'
import { KeptServeSims } from './ios-kept-serve-sim'
import { Pasting } from './ios-pasting'
import { startServeSim } from './ios-serve-sim'
import { IOS_BUTTONS } from './ios-stream-protocol'
import { IosTarget } from './ios-target'
import { findXcode, firstLaunchDone, Simctl, xcodeOf } from './ios-xcode'

// Apple's simulators, through the Xcode the user has (docs/DEVICES.md). A simulator is known by its
// UDID, which it keeps when it is renamed.

const kept = new KeptServeSims()

function udidOf(id: string): string {
  const udid = /^ios:([0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$/.exec(id)?.[1]
  if (!udid) throw new Error(`not an iOS simulator: ${id}`)
  return udid
}

async function simctl(context: PlatformContext): Promise<Simctl> {
  const xcode = await findXcode(context.env)
  if (!xcode?.simulators) throw new Error('没有找到 Xcode')
  return new Simctl(xcode.dir, context)
}

export function iosSupported(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string | null {
  if (platform !== 'darwin') return 'iOS 模拟器只能在 Mac 上运行'
  return arch === 'arm64' ? null : '只支持 Apple 芯片的 Mac'
}

export const iosDriver: DevicePlatformDriver = {
  platform: 'ios',
  buttons: IOS_BUTTONS,
  rotates: true,

  async check(context) {
    const unsupported = iosSupported()
    if (unsupported) return { state: 'unsupported', path: null, message: unsupported }
    const xcode = await findXcode(context.env)
    if (!xcode) return { state: 'missing', path: null, message: null }
    const path = xcodeOf(xcode.dir)
    const needs = (message: string) => ({ state: 'needs-setup' as const, path, message })
    if (!xcode.simulators) return needs(`系统当前选用的不是 Xcode，请在终端运行：sudo xcode-select -s ${path}`)
    if (!await firstLaunchDone(xcode.dir, context.env)) return needs('请先打开一次 Xcode，同意许可协议并装完它要的组件')
    if (!(await new Simctl(xcode.dir, context).list()).length) return needs('还没有 iOS 模拟器，请在 Xcode 的「设置 → 组件」里下载 iOS')
    return { state: 'ready', path, message: null }
  },

  component: {
    bytes: COMPONENT_BYTES,
    ready: (context) => componentReady(context.dir),
    download: (context, progress, signal) => downloadComponent(context.dir, { progress, signal })
  },

  async list(context) {
    return (await simctl(context)).list()
  },

  async boot(context, id, signal) {
    await (await simctl(context)).boot(udidOf(id), signal)
  },

  async shutdown(context, id) {
    const udid = udidOf(id)
    await kept.end(udid)
    await (await simctl(context)).shutdown(udid)
  },

  async target(context, id) {
    const udid = udidOf(id)
    const tool = await simctl(context)
    const device = (await tool.list()).find((candidate) => candidate.id === id)
    if (device?.state !== 'booted') throw new Error('模拟器没有在运行')
    const target = new IosTarget(id, device.name, udid, {
      simctl: tool,
      pasting: new Pasting(udid, tool),
      start: async () => kept.take(udid) ?? startServeSim(context, udid, tool),
      done: async (serveSim, sound) => (sound ? kept.keep(udid, serveSim) : serveSim.close())
    })
    await target.ready()
    return target
  }
}
