import { access, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { execFileAsync } from '../hidden-exec'
import type { PlatformContext } from './driver'

// The user's DevEco Studio, and the emulators made with it.

export type DevEco = { root: string; emulator: string | null; hdc: string | null; mirroring: string | null }

export type Computer = { platform: NodeJS.Platform; home: string; has(file: string): Promise<boolean>; list(dir: string): Promise<string[]> }

const thisComputer: Computer = {
  platform: process.platform,
  home: homedir(),
  has: (file) => access(file).then(() => true, () => false),
  list: (dir) => readdir(dir).catch(() => [])
}

export function devEcoFolders(env: NodeJS.ProcessEnv, { platform, home }: Pick<Computer, 'platform' | 'home'>): string[] {
  if (platform === 'darwin') return ['/Applications/DevEco-Studio.app', path.join(home, 'Applications', 'DevEco-Studio.app')]
  if (platform !== 'win32') return []
  const at = path.win32
  return [...new Set([
    // It points at the sdk folder inside DevEco Studio.
    env.DEVECO_SDK_HOME ? at.dirname(env.DEVECO_SDK_HOME) : '',
    ...[env.ProgramFiles, env.ProgramW6432, 'C:\\Program Files', 'D:\\Program Files'].map((dir) => dir ? at.join(dir, 'Huawei', 'DevEco Studio') : ''),
    env.LOCALAPPDATA ? at.join(env.LOCALAPPDATA, 'Programs', 'DevEco Studio') : ''
  ].filter(Boolean))]
}

const later = (a: string, b: string) => b.localeCompare(a, 'en', { numeric: true })

export async function findDevEco(context: Pick<PlatformContext, 'settings' | 'env'>, computer: Computer = thisComputer): Promise<DevEco | null> {
  const { platform, has, list } = computer
  const join = platform === 'win32' ? path.win32.join : path.posix.join
  const exe = platform === 'win32' ? '.exe' : ''
  const at = async (given: string): Promise<DevEco | null> => {
    // The app itself is what a Mac user would choose.
    const root = platform === 'darwin' && await has(join(given, 'Contents', 'tools')) ? join(given, 'Contents') : given
    const emulator = join(root, 'tools', 'emulator', `Emulator${exe}`)
    const hdc = join(root, 'sdk', 'default', 'openharmony', 'toolchains', `hdc${exe}`)
    const [hasEmulator, hasHdc] = await Promise.all([has(emulator), has(hdc)])
    if (!hasEmulator && !hasHdc) return null
    const jars = join(root, 'plugins', 'screen-mirroring', 'lib')
    const jar = (await list(jars)).filter((name) => /^hosScrcpy-.*\.jar$/i.test(name)).sort(later)[0]
    return { root, emulator: hasEmulator ? emulator : null, hdc: hasHdc ? hdc : null, mirroring: jar ? join(jars, jar) : null }
  }
  // One the user named is the one, right or wrong.
  if (context.settings.devecoStudio) return at(context.settings.devecoStudio)
  let partial: DevEco | null = null
  for (const folder of devEcoFolders(context.env, computer)) {
    const found = await at(folder)
    if (found?.emulator && found.hdc) return found
    partial ??= found
  }
  return partial
}

const Listed = z.object({
  name: z.string().min(1).max(200),
  isRunning: z.string().optional(),
  instancePath: z.string(),
  imageRoot: z.string().optional(),
  imageSubPath: z.string().optional(),
  'os.osVersion': z.string().optional()
})
export type HarmonyInstance = { name: string; running: boolean; path: string; imageRoot: string | null; image: string | null; osVersion: string | null }

// `Emulator -list -details`: JSON, or [Empty].
export function parseInstances(text: string): HarmonyInstance[] {
  if (/^\s*\[Empty\]\s*$/i.test(text) || !text.trim()) return []
  const start = text.search(/\[\s*\{/)
  const end = text.lastIndexOf(']')
  if (start < 0 || end < start) throw new Error(`DevEco Studio 的模拟器工具没有给出列表：${text.trim().slice(0, 300)}`)
  return z.array(z.unknown()).parse(JSON.parse(text.slice(start, end + 1))).flatMap((entry) => {
    const { data } = Listed.safeParse(entry)
    if (!data) return []
    return [{
      name: data.name, running: data.isRunning === 'true', path: data.instancePath, imageRoot: data.imageRoot || null,
      image: data.imageRoot && data.imageSubPath ? path.join(data.imageRoot, data.imageSubPath) : null,
      osVersion: data['os.osVersion']?.replace(/^HarmonyOS\s+/, '').replace(/\([^)]*\)/, '').trim() || null
    }]
  })
}

export class EmulatorTool {
  constructor(readonly file: string, readonly env: NodeJS.ProcessEnv) {}

  // It finds its libraries from the folder it is started in.
  async run(args: readonly string[]): Promise<string> {
    const { stdout, stderr } = await execFileAsync(this.file, args, { cwd: path.dirname(this.file), env: this.env, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 })
    return stdout.trim() ? stdout : stderr
  }

  // Its own default folder, unless told of another (which the live tests do, to leave the user's
  // emulators alone).
  async instances(): Promise<HarmonyInstance[]> {
    const folder = this.env.ANTUMI_HARMONY_INSTANCES
    return parseInstances(await this.run(['-list', '-details', ...(folder ? ['-instancePath', folder] : [])]))
  }

  async instance(name: string): Promise<HarmonyInstance | null> {
    return (await this.instances()).find((instance) => instance.name === name) ?? null
  }
}

// Without its system the program neither starts nor ends.
export async function hasImage({ image }: HarmonyInstance): Promise<boolean> {
  return image === null || await stat(image).then((info) => info.isDirectory(), () => false)
}
