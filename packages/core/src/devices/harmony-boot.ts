import { spawn } from 'node:child_process'
import { mkdir, open, readFile } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { hasImage, type EmulatorTool, type HarmonyInstance } from './harmony-deveco'
import { findEmulator, type Hdc } from './harmony-hdc'

// Starting and stopping an emulator. It runs on its own, as one started from DevEco Studio does.

const BOOT_TIMEOUT_MS = 240_000
// One with quick boot on writes its memory to disk first.
const SHUTDOWN_TIMEOUT_MS = 90_000
const POLL_MS = 1_000
// How often it is offered to an hdc that has not found it by itself.
const POLLS_PER_CONNECT = 5

export type HarmonyTools = { emulator: EmulatorTool; hdc: Hdc }

type Launch = { ended: string | null; log: string; kill(): void }

async function launch(tool: EmulatorTool, instance: HarmonyInstance, dir: string): Promise<Launch> {
  const log = path.join(dir, 'harmony', `emulator-${encodeURIComponent(instance.name)}.log`)
  await mkdir(path.dirname(log), { recursive: true })
  const output = await open(log, 'w')
  try {
    const child = spawn(tool.file, [
      '-start', instance.name, '-instancePath', path.dirname(instance.path), ...(instance.imageRoot ? ['-imageRoot', instance.imageRoot] : []), '-noWindow'
    ], { cwd: path.dirname(tool.file), env: tool.env, detached: true, windowsHide: true, stdio: ['ignore', output.fd, output.fd] })
    const state: Launch = { ended: null, log, kill: () => void child.kill() }
    child.once('error', (error) => { state.ended = error.message })
    child.once('exit', (code, signal) => { state.ended ??= signal ?? `exit code ${code}` })
    child.unref()
    return state
  } finally {
    await output.close()
  }
}

const lastWords = async (log: string) => (await readFile(log, 'utf8').catch(() => '')).trim().slice(-800)

// The emulator takes the first free port from 5555 on, and says which only in its log.
async function offer(hdc: Hdc, instance: HarmonyInstance): Promise<void> {
  const log = await readFile(path.join(instance.path, 'Log', 'qemu.log'), 'latin1').catch(() => '')
  const port = [...log.matchAll(/listen bridge socket port (\d+)/g)].at(-1)?.[1]
  if (port) await hdc.run(['tconn', `127.0.0.1:${port}`]).catch(() => {})
}

export async function bootInstance(options: HarmonyTools & { name: string; dir: string; signal: AbortSignal; timeoutMs?: number; pollMs?: number }): Promise<void> {
  const { emulator, hdc, name, signal } = options
  const found = await emulator.instance(name)
  if (!found) throw new Error('没有这台模拟器，它可能已经被删除')
  if (!found.running && !await hasImage(found)) throw new Error(`这台模拟器的系统镜像${found.osVersion ? `（HarmonyOS ${found.osVersion}）` : ''}还没有下载，请在 DevEco Studio 的 Device Manager 里下载后再启动`)
  const started = found.running ? null : await launch(emulator, found, options.dir)
  const deadline = Date.now() + (options.timeoutMs ?? BOOT_TIMEOUT_MS)
  try {
    for (let poll = 1; Date.now() < deadline; poll += 1) {
      signal.throwIfAborted()
      const device = await findEmulator(hdc, name).catch(() => null)
      if (device && await device.hasStarted()) return
      if (!device) {
        // Gone, whoever started it: its program may only have lost a race with another's.
        if (started?.ended && !(await emulator.instance(name))?.running) throw new Error(`模拟器启动后退出了：${await lastWords(started.log) || started.ended}`)
        if (poll % POLLS_PER_CONNECT === 0) await offer(hdc, found)
      }
      await delay(options.pollMs ?? POLL_MS, undefined, { signal })
    }
    throw new Error('模拟器启动超时')
  } catch (error) {
    // One that is not wanted, or never came up, is not left behind; one that was up already is.
    if (started && !/successfully/i.test(await emulator.run(['-stop', name]).catch(() => ''))) started.kill()
    throw signal.aborted ? signal.reason : error
  }
}

// Ends once it is gone, so it can be started again right away.
export async function shutdownInstance(emulator: EmulatorTool, name: string, options: { timeoutMs?: number; pollMs?: number } = {}): Promise<void> {
  const running = async () => (await emulator.instance(name))?.running ?? false
  if (!await running()) return
  await emulator.run(['-stop', name])
  const deadline = Date.now() + (options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS)
  while (Date.now() < deadline) {
    if (!await running()) return
    await delay(options.pollMs ?? 500)
  }
  throw new Error('模拟器没有关掉')
}
