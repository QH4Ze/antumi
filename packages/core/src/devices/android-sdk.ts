import { constants } from 'node:fs'
import { access, readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { execFileAsync } from '../hidden-exec'
import type { PlatformContext } from './driver'

// Where the user's Android SDK is, and the virtual devices made with it.

export type AndroidSdk = { root: string; adb: string | null; emulator: string | null }

export type Computer = { platform: NodeJS.Platform; home: string; runs(file: string): Promise<boolean> }

const thisComputer: Computer = {
  platform: process.platform,
  home: homedir(),
  runs: (file) => access(file, process.platform === 'win32' ? constants.F_OK : constants.X_OK).then(() => true, () => false)
}

// The usual folders of Android Studio, the command-line tools and package managers.
export function sdkFolders(env: NodeJS.ProcessEnv, computer: Pick<Computer, 'platform' | 'home'>): string[] {
  const { platform, home } = computer
  const usual = platform === 'darwin'
    ? [path.join(home, 'Library/Android/sdk'), '/opt/homebrew/share/android-commandlinetools', '/usr/local/share/android-commandlinetools']
    : platform === 'win32'
      ? [env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Android', 'Sdk') : '', path.win32.join(home, 'AppData', 'Local', 'Android', 'Sdk')]
      : [path.join(home, 'Android/Sdk'), path.join(home, 'Android/sdk'), '/usr/lib/android-sdk', '/opt/android-sdk']
  return [...new Set([env.ANDROID_HOME ?? '', env.ANDROID_SDK_ROOT ?? '', ...usual].filter(Boolean))]
}

export async function findSdk(context: Pick<PlatformContext, 'settings' | 'env'>, computer: Computer = thisComputer): Promise<AndroidSdk | null> {
  const exe = computer.platform === 'win32' ? '.exe' : ''
  const at = async (root: string): Promise<AndroidSdk | null> => {
    const adb = path.join(root, 'platform-tools', `adb${exe}`)
    const emulator = path.join(root, 'emulator', `emulator${exe}`)
    const [hasAdb, hasEmulator] = await Promise.all([computer.runs(adb), computer.runs(emulator)])
    return hasAdb || hasEmulator ? { root, adb: hasAdb ? adb : null, emulator: hasEmulator ? emulator : null } : null
  }
  // One the user named is the one, right or wrong.
  if (context.settings.androidSdk) return at(context.settings.androidSdk)
  let partial: AndroidSdk | null = null
  for (const root of sdkFolders(context.env, computer)) {
    const sdk = await at(root)
    if (sdk?.adb && sdk.emulator) return sdk
    partial ??= sdk
  }
  if (partial) return partial
  for (const dir of (context.env.PATH ?? '').split(path.delimiter).filter((dir) => path.isAbsolute(dir))) {
    const adb = path.join(dir, `adb${exe}`)
    if (!await computer.runs(adb)) continue
    // A link on PATH leads into the SDK it belongs to.
    const real = await realpath(adb).catch(() => adb)
    return await at(path.dirname(path.dirname(real))) ?? { root: path.dirname(adb), adb, emulator: null }
  }
  return null
}

// `emulator -list-avds` may put notices of its own among the names.
export function parseAvdList(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^[A-Za-z0-9._-]+$/.test(line))
}

export async function listAvds(emulator: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  return parseAvdList((await execFileAsync(emulator, ['-list-avds'], { env, timeout: 15_000 })).stdout)
}

// Android's version for an API level: its own number since 13, and what it was before.
export function androidVersion(level: number): string | null {
  if (level >= 33) return String(level - 20)
  const before: Record<number, string> = { 32: '12L', 31: '12', 30: '11', 29: '10', 28: '9', 27: '8.1', 26: '8.0', 25: '7.1', 24: '7.0', 23: '6.0', 22: '5.1', 21: '5.0' }
  return before[level] ?? null
}

const setting = (ini: string, key: string) => new RegExp(`^${key.replaceAll('.', '\\.')}\\s*=\\s*(.*)$`, 'm').exec(ini)?.[1]?.trim() || null

// What the virtual device's own files say of it while it is not running.
export async function describeAvd(name: string, env: NodeJS.ProcessEnv, home = homedir()): Promise<{ name: string; osVersion: string | null }> {
  const shown = name.replaceAll('_', ' ')
  const folder = env.ANDROID_AVD_HOME || path.join(env.ANDROID_USER_HOME || path.join(env.ANDROID_EMULATOR_HOME || path.join(home, '.android')), 'avd')
  const ini = await readFile(path.join(folder, `${name}.ini`), 'utf8').catch(() => '')
  const config = await readFile(path.join(setting(ini, 'path') ?? path.join(folder, `${name}.avd`), 'config.ini'), 'utf8').catch(() => '')
  const level = /android-(\d+)/.exec(setting(ini, 'target') ?? setting(config, 'image.sysdir.1') ?? '')?.[1]
  return { name: (setting(config, 'avd.ini.displayname') ?? shown).slice(0, 200), osVersion: level ? androidVersion(Number(level)) : null }
}
