import { spawn } from 'node:child_process'
import { mkdir, open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Adb, AdbDevice } from './android-adb'

// Starting and stopping an emulator. It runs on its own: neither the device process nor core going
// away ends it, as with one started from Android Studio.

const BOOT_TIMEOUT_MS = 240_000
const SHUTDOWN_TIMEOUT_MS = 30_000
const POLL_MS = 1_000
// An emulator is in adb's list a second or two after it starts. One whose program has ended by then
// may have found the same device already starting, in another's hands.
const POLLS_AFTER_EXIT = 5

export function emulatorArguments(avd: string, platform: NodeJS.Platform = process.platform): string[] {
  return [
    '-avd', avd, '-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot-save',
    // Without a window the emulator settles for software rendering, half as fast, unless told.
    ...(platform === 'darwin' || platform === 'win32' ? ['-gpu', 'host'] : [])
  ]
}

export async function findRunning(adb: Adb, avd: string): Promise<{ device: AdbDevice; ready: boolean } | null> {
  for (const { serial, ready } of await adb.emulators()) {
    const device = adb.on(serial)
    if (await device.avdName() === avd) return { device, ready }
  }
  return null
}

export async function hasStarted(device: AdbDevice): Promise<boolean> {
  return (await device.shell('getprop sys.boot_completed', { timeout: 5_000 }).catch(() => '')).trim() === '1'
}

type Launch = { ended: string | null; stop(): void }

async function launch(emulator: string, avd: string, env: NodeJS.ProcessEnv, log: string): Promise<Launch> {
  await mkdir(path.dirname(log), { recursive: true })
  const output = await open(log, 'w')
  try {
    // Detached on Windows means a console of its own, which would stay open on screen.
    const child = spawn(emulator, emulatorArguments(avd), { env, detached: true, windowsHide: true, stdio: ['ignore', output.fd, output.fd] })
    const state: Launch = { ended: null, stop: () => void child.kill() }
    child.once('error', (error) => { state.ended = error.message })
    child.once('exit', (code, signal) => { state.ended ??= signal ?? `exit code ${code}` })
    child.unref()
    return state
  } finally {
    await output.close()
  }
}

// The emulator says why it gave up last.
async function lastWords(log: string): Promise<string> {
  const lines = (await readFile(log, 'utf8').catch(() => '')).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const reasons = lines.filter((line) => /FATAL|ERROR|PANIC/.test(line))
  return (reasons.length ? reasons : lines).slice(-3).join('\n').slice(-800)
}

export async function bootAvd(options: { adb: Adb; emulator: string; avd: string; dir: string; signal: AbortSignal; timeoutMs?: number; pollMs?: number }): Promise<void> {
  const { adb, emulator, avd, signal } = options
  const log = path.join(options.dir, 'android', `emulator-${avd}.log`)
  const started = await findRunning(adb, avd) ? null : await launch(emulator, avd, adb.env, log)
  const deadline = Date.now() + (options.timeoutMs ?? BOOT_TIMEOUT_MS)
  let afterExit = 0
  try {
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      const ended = started?.ended ?? null
      const running = await findRunning(adb, avd).catch(() => null)
      if (running?.ready && await hasStarted(running.device)) return
      if (!running && ended !== null && ++afterExit >= POLLS_AFTER_EXIT) throw new Error(`模拟器启动后退出了：${await lastWords(log) || ended}`)
      await delay(options.pollMs ?? POLL_MS, undefined, { signal })
    }
    throw new Error('模拟器启动超时')
  } catch (error) {
    // One that is not wanted, or never came up, is not left behind; one that was up already is.
    if (started && started.ended === null) {
      const running = await findRunning(adb, avd).catch(() => null)
      await running?.device.run(['emu', 'kill'], { timeout: 5_000 }).catch(() => {})
      started.stop()
    }
    throw error
  }
}

// Ends once it is gone, so it can be started again right away.
export async function shutdownAvd(adb: Adb, avd: string, options: { timeoutMs?: number; pollMs?: number } = {}): Promise<void> {
  const running = await findRunning(adb, avd)
  if (!running) return
  const { serial } = running.device
  await running.device.run(['emu', 'kill'])
  const deadline = Date.now() + (options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS)
  while (Date.now() < deadline) {
    if (!(await adb.emulators()).some((emulator) => emulator.serial === serial)) return
    await delay(options.pollMs ?? 300)
  }
  throw new Error('模拟器没有关掉')
}
