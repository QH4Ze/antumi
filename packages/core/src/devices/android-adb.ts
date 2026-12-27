import { execFileAsync, execFileBufferAsync } from '../hidden-exec'

// Everything Antumi asks of an Android emulator goes through the SDK's own adb. Only emulators:
// a phone that is plugged in is never listed nor spoken to, and adb's server is never stopped.

const TIMEOUT_MS = 15_000
const MAX_BUFFER = 64 * 1024 * 1024

// adb hands its words, joined, to a shell on the device: each is quoted for that shell.
export function quoteForDevice(word: string): string {
  if (word.includes('\0')) throw new Error('a NUL cannot be sent to the device')
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll('\'', '\'\\\'\'')}'`
}

export const deviceCommand = (...words: string[]) => words.map(quoteForDevice).join(' ')

export function isEmulatorSerial(serial: string): boolean {
  return /^emulator-\d+$/.test(serial)
}

export type AdbEmulator = { serial: string; ready: boolean }

// `adb devices`, its emulators only.
export function parseAdbDevices(text: string): AdbEmulator[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const match = /^(\S+)\s+(\w+)/.exec(line)
    const serial = match?.[1]
    return serial && isEmulatorSerial(serial) ? [{ serial, ready: match[2] === 'device' }] : []
  })
}

// What a command that failed had to say, for a message.
export function commandFailure(error: unknown): string {
  const said = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : ''
  if (said) return said.slice(-800)
  return error instanceof Error ? error.message.slice(0, 800) : String(error)
}

export type AdbOptions = { timeout?: number; signal?: AbortSignal }

export class Adb {
  constructor(readonly file: string, readonly env: NodeJS.ProcessEnv) {}

  async run(args: readonly string[], options: AdbOptions = {}): Promise<string> {
    try {
      return (await execFileAsync(this.file, args, { env: this.env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, ...options })).stdout
    } catch (error) {
      options.signal?.throwIfAborted()
      throw new Error(commandFailure(error), { cause: error })
    }
  }

  emulators(options?: AdbOptions): Promise<AdbEmulator[]> {
    return this.run(['devices'], options).then(parseAdbDevices)
  }

  on(serial: string): AdbDevice {
    if (!isEmulatorSerial(serial)) throw new Error('not an emulator')
    return new AdbDevice(this, serial)
  }
}

export class AdbDevice {
  constructor(readonly adb: Adb, readonly serial: string) {}

  run(args: readonly string[], options?: AdbOptions): Promise<string> {
    return this.adb.run(['-s', this.serial, ...args], options)
  }

  // A script for the device's shell, whose parts the caller has quoted (deviceCommand).
  shell(script: string, options?: AdbOptions): Promise<string> {
    return this.run(['shell', script], options)
  }

  async binary(script: string): Promise<Buffer> {
    try {
      return (await execFileBufferAsync(this.adb.file, ['-s', this.serial, 'exec-out', script], { env: this.adb.env, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER })).stdout
    } catch (error) {
      throw new Error(commandFailure(error), { cause: error })
    }
  }

  // The virtual device's name, from the emulator's console, which answers before Android is up.
  async avdName(): Promise<string | null> {
    const answer = await this.run(['emu', 'avd', 'name'], { timeout: 4_000 }).catch(() => '')
    const name = answer.split(/\r?\n/)[0]?.trim()
    if (name && name !== 'OK' && !name.startsWith('KO')) return name
    const property = await this.shell('getprop ro.boot.qemu.avd_name', { timeout: 4_000 }).catch(() => '')
    return property.trim() || null
  }
}
