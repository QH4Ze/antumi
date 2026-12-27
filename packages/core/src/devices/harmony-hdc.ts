import { spawn } from 'node:child_process'
import { execFileAsync } from '../hidden-exec'
import { commandFailure } from './android-adb'

// Everything Antumi asks of a HarmonyOS emulator goes through DevEco Studio's own hdc. An emulator
// is reached at a loopback port and names itself; anything else hdc knows, a phone above all, is
// left alone. hdc's server is never stopped.

const TIMEOUT_MS = 15_000
const MAX_BUFFER = 64 * 1024 * 1024

export type HdcOptions = { timeout?: number; signal?: AbortSignal }

const isLoopback = (target: string) => /^127\.0\.0\.1:\d+$/.test(target)

// `hdc list targets -v`: the ones at a loopback port that answer.
export function parseTargets(text: string): string[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const [target, , state] = line.trim().split(/\s+/)
    return target && isLoopback(target) && state === 'Connected' ? [target] : []
  })
}

// hdc ends well whatever happened, and says so in its answer.
export function hdcProblem(output: string): string | null {
  return /^\s*\[Fail\]\s*(?:\[E\w+\]\s*)?(.*)/.exec(output)?.[1]?.trim() ?? null
}

// `aa` and `bm` explain at length; the first line says it.
export function toolProblem(output: string): string | null {
  if (!/^\s*error:/m.test(output)) return null
  return /Error Message:\s*(.+)/.exec(output)?.[1]?.trim() ?? /^\s*error:\s*(.+)$/m.exec(output)?.[1]?.trim() ?? output.trim().slice(0, 300)
}

export class Hdc {
  private started: Promise<void> | null = null

  constructor(readonly file: string, readonly env: NodeJS.ProcessEnv) {}

  async run(args: readonly string[], options: HdcOptions = {}): Promise<string> {
    await this.serve()
    let output: string
    try {
      output = (await execFileAsync(this.file, args, { env: this.env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, ...options })).stdout
    } catch (error) {
      options.signal?.throwIfAborted()
      throw new Error(commandFailure(error), { cause: error })
    }
    const problem = hdcProblem(output)
    if (problem !== null) throw new Error(problem || 'hdc failed')
    return output
  }

  async targets(): Promise<string[]> {
    return parseTargets(await this.run(['list', 'targets', '-v']))
  }

  on(target: string): HdcDevice {
    if (!isLoopback(target)) throw new Error('not an emulator')
    return new HdcDevice(this, target)
  }

  // Started here, the server keeps nothing of ours open; a command that starts it by the way would
  // leave it holding the pipes its answer is read from. Does nothing when it runs already.
  private serve(): Promise<void> {
    this.started ??= new Promise((resolve) => {
      const child = spawn(this.file, ['start'], { env: this.env, stdio: 'ignore', windowsHide: true, timeout: TIMEOUT_MS })
      child.once('error', () => resolve())
      child.once('exit', () => resolve())
    })
    return this.started
  }
}

export class HdcDevice {
  constructor(readonly hdc: Hdc, readonly target: string) {}

  run(args: readonly string[], options?: HdcOptions): Promise<string> {
    return this.hdc.run(['-t', this.target, ...args], options)
  }

  // A script for the device's shell, whose parts the caller has quoted (deviceCommand).
  shell(script: string, options?: HdcOptions): Promise<string> {
    return this.run(['shell', script], options)
  }

  // A real device has no such parameter, and answers with an error.
  async instanceName(): Promise<string | null> {
    const answer = (await this.shell('param get ohos.qemu.hvd.name', { timeout: 5_000 }).catch(() => '')).trim()
    return answer && !/errnum|^get parameter/i.test(answer) ? answer : null
  }

  async hasStarted(): Promise<boolean> {
    return (await this.shell('param get bootevent.boot.completed', { timeout: 5_000 }).catch(() => '')).trim() === 'true'
  }
}

export async function findEmulator(hdc: Hdc, name: string): Promise<HdcDevice | null> {
  for (const target of await hdc.targets()) {
    const device = hdc.on(target)
    if (await device.instanceName() === name) return device
  }
  return null
}
