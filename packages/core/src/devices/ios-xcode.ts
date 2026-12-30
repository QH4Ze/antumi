import { access, constants, readlink } from 'node:fs/promises'
import path from 'node:path/posix'
import { setTimeout as delay } from 'node:timers/promises'
import type { DeviceState } from '@antumi/protocol'
import { commandFailure } from './android-adb'
import type { FoundDevice, PlatformContext } from './driver'
import { execFileAsync } from '../hidden-exec'

// Apple's simulators, through simctl in the Xcode the user has selected. It is run where it lies:
// /usr/bin/xcrun without an Xcode behind it asks the user to install the developer tools.

const TIMEOUT_MS = 30_000
// A new simulator, or one of a new iOS, sets up its data the first time, for minutes.
const BOOT_TIMEOUT_MS = 10 * 60_000
const SHUTDOWN_TIMEOUT_MS = 60_000
const MAX_BUFFER = 64 * 1024 * 1024
const SELECTED = '/var/db/xcode_select_link'
const USUAL = '/Applications/Xcode.app/Contents/Developer'

export type XcodeFiles = {
  // Where a link goes, or null.
  link(file: string): Promise<string | null>
  runs(file: string): Promise<boolean>
}

const diskFiles: XcodeFiles = {
  link: (file) => readlink(file).catch(() => null),
  runs: (file) => access(file, constants.X_OK).then(() => true, () => false)
}

const inside = (dir: string) => (dir.endsWith('.app') ? path.join(dir, 'Contents/Developer') : dir)
export const xcodeOf = (developerDir: string) => /^(.*\.app)\/Contents\/Developer\/?$/.exec(developerDir)?.[1] ?? developerDir

// The developer folder in use, as xcrun looks for it, and whether it is an Xcode's: the command line
// tools alone have no simulators.
export async function findXcode(env: NodeJS.ProcessEnv, files: XcodeFiles = diskFiles): Promise<{ dir: string; simulators: boolean } | null> {
  const has = (dir: string) => files.runs(path.join(dir, 'usr/bin/simctl'))
  const selected = env.DEVELOPER_DIR ? inside(env.DEVELOPER_DIR) : await files.link(SELECTED)
  if (selected && await has(selected)) return { dir: selected, simulators: true }
  if (await has(USUAL)) return { dir: USUAL, simulators: !selected }
  return null
}

// Every start of Xcode's tools would fail until its licence is accepted and its parts installed.
// This only asks; it exits 69 where something is left to do.
export async function firstLaunchDone(dir: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  return execFileAsync(path.join(dir, 'usr/bin/xcodebuild'), ['-checkFirstLaunchStatus'], { env: { ...env, DEVELOPER_DIR: dir }, timeout: TIMEOUT_MS }).then(() => true, () => false)
}

const STATES: Record<string, DeviceState> = { Shutdown: 'shutdown', Booted: 'booted', Booting: 'booting' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

// `simctl list -j devices available`: iPhones and iPads, not watches and televisions.
export function parseSimulators(json: string): FoundDevice[] {
  const parsed: unknown = JSON.parse(json)
  const runtimes = isRecord(parsed) && isRecord(parsed.devices) ? parsed.devices : {}
  return Object.entries(runtimes).flatMap(([runtime, devices]) => {
    // Runtimes made for one model have its name after the version.
    const version = /\.iOS-(\d+(?:-\d+)*)(?:-|$)/.exec(runtime)?.[1]?.replaceAll('-', '.')
    if (!version || !Array.isArray(devices)) return []
    return devices.flatMap((device: unknown): FoundDevice[] => {
      if (!isRecord(device) || typeof device.udid !== 'string' || typeof device.name !== 'string' || device.isAvailable === false) return []
      // One that is shutting down can be started again once it has.
      const state = STATES[String(device.state)] ?? 'shutdown'
      return [{ id: `ios:${device.udid}`, platform: 'ios', name: device.name, osVersion: version, state }]
    })
  })
}

export type SimctlOptions = { timeout?: number; signal?: AbortSignal }

export class Simctl {
  readonly env: NodeJS.ProcessEnv
  private readonly file: string

  constructor(dir: string, context: Pick<PlatformContext, 'env'>) {
    this.env = { ...context.env, DEVELOPER_DIR: dir }
    this.file = path.join(dir, 'usr/bin/simctl')
  }

  async run(args: readonly string[], options: SimctlOptions = {}): Promise<string> {
    try {
      return (await execFileAsync(this.file, args, { env: this.env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, ...options })).stdout
    } catch (error) {
      options.signal?.throwIfAborted()
      throw new Error(commandFailure(error), { cause: error })
    }
  }

  async list(): Promise<FoundDevice[]> {
    return parseSimulators(await this.run(['list', '-j', 'devices', 'available']))
  }

  // No window opens: the simulator runs by itself, whoever started it.
  async boot(udid: string, signal: AbortSignal): Promise<void> {
    const started = await this.run(['boot', udid], { timeout: 120_000, signal }).then(() => true, (error: Error) => {
      if (/current state: Boot(?:ed|ing)/.test(error.message)) return false
      throw error
    })
    try {
      await this.run(['bootstatus', udid, '-b'], { timeout: BOOT_TIMEOUT_MS, signal })
    } catch (error) {
      if (started) await this.shutdown(udid).catch(() => {})
      throw error
    }
  }

  // Ends once it can be started again.
  async shutdown(udid: string): Promise<void> {
    await this.run(['shutdown', udid], { timeout: SHUTDOWN_TIMEOUT_MS }).catch((error: Error) => {
      if (!/current state: (?:Shutdown|Shutting Down)/.test(error.message)) throw error
    })
    for (let tries = 0; tries < 60; tries += 1) {
      if (await this.stateOf(udid) === 'Shutdown') return
      await delay(500)
    }
    throw new Error('模拟器没有关掉')
  }

  // Null for one that was deleted.
  async stateOf(udid: string): Promise<string | null> {
    const parsed: unknown = JSON.parse(await this.run(['list', '-j', 'devices', udid]))
    const runtimes = isRecord(parsed) && isRecord(parsed.devices) ? Object.values(parsed.devices) : []
    const device: unknown = runtimes.flat().find((candidate) => isRecord(candidate) && candidate.udid === udid)
    return isRecord(device) && typeof device.state === 'string' ? device.state : null
  }
}
