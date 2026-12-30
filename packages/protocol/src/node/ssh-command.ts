import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { envValue } from './command-launch'

export type SshEnv = Readonly<Record<string, string>>

export type SshResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export type SshRunOptions = {
  input?: string | Uint8Array
  timeoutMs?: number
  env?: SshEnv
}

export type SshHost = {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  isFile(file: string): boolean
  spawn(file: string, args: string[], options: SpawnOptions): ChildProcess
  controlDir: string | null
}

// A socket's path is short (104 bytes on macOS), and ssh names it by a 40-character hash and, while
// it is made, 17 more: a folder longer than this shares no connections rather than failing them all.
const CONTROL_DIR_MAX = 45
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const DEFAULT_TIMEOUT_MS = 30_000
const EXIT_GRACE_MS = 1000
const EXTRA_REMOTE_PATH = '/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.nvm/current/bin'

export function nodeSshHost(controlDir: string | null): SshHost {
  const shared = process.platform !== 'win32' && controlDir !== null && controlDir.length <= CONTROL_DIR_MAX ? controlDir : null
  return {
    platform: process.platform,
    env: process.env,
    isFile(file) {
      try {
        return statSync(file).isFile()
      } catch {
        return false
      }
    },
    spawn: (file, args, options) => spawn(file, args, options),
    controlDir: shared
  }
}

export function sshExecutable(host: SshHost): string | null {
  const file = host.platform === 'win32'
    ? path.win32.join(envValue(host.env, 'SystemRoot', 'win32') ?? 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe')
    : '/usr/bin/ssh'
  return host.isFile(file) ? file : null
}

export function validSshDestination(destination: string): boolean {
  return destination.length > 0 && destination.length <= 255 && !destination.startsWith('-') && !/[\s\x00-\x1f\x7f]/.test(destination)
}

export function shellQuote(word: string): string {
  return `'${word.replaceAll("'", `'\\''`)}'`
}

function remoteDirExpr(dir: string): string {
  if (dir === '~') return '"$HOME"'
  if (dir.startsWith('~/')) return `"$HOME/"${shellQuote(dir.slice(2))}`
  return shellQuote(dir)
}

function encodeRemoteScript(script: string): string {
  return `/bin/sh -c 'eval "$(echo ${Buffer.from(script).toString('base64')} | base64 -d)"'`
}

export function remoteCommand(argv: readonly string[], env: SshEnv = {}): string {
  if (argv.length === 0 || !argv[0]) throw new Error('ssh-empty-command')
  const assignments = Object.entries(env).map(([key, value]) => {
    if (!ENV_NAME.test(key)) throw new Error('ssh-bad-env-name')
    return `${key}=${value}`
  })
  const words = assignments.length > 0 ? ['/usr/bin/env', ...assignments, ...argv] : [...argv]
  return encodeRemoteScript(`exec ${words.map(shellQuote).join(' ')}`)
}

export function remoteCommandInDir(dir: string | undefined, argv: readonly string[], env: SshEnv = {}): string {
  if (argv.length === 0 || !argv[0]) throw new Error('ssh-empty-command')
  const assignments = Object.entries(env).map(([key, value]) => {
    if (!ENV_NAME.test(key)) throw new Error('ssh-bad-env-name')
    return `${key}=${value}`
  })
  const words = assignments.length > 0 ? ['/usr/bin/env', ...assignments, ...argv] : [...argv]
  const cd = dir ? `cd -- ${remoteDirExpr(dir)} || exit 1; ` : ''
  return encodeRemoteScript(`export PATH="$PATH:${EXTRA_REMOTE_PATH}"; ${cd}exec ${words.map(shellQuote).join(' ')}`)
}

const controlPath = (controlDir: string) => `ControlPath=${path.posix.join(controlDir, '%C')}`

export function sshArgs(host: SshHost, destination: string, command: string): string[] {
  if (!validSshDestination(destination)) throw new Error('ssh-bad-destination')
  const options = [
    'BatchMode=yes',
    'ConnectTimeout=15',
    'ServerAliveInterval=15',
    'ServerAliveCountMax=3',
    'RequestTTY=no',
    'RemoteCommand=none',
    'ClearAllForwardings=yes',
    'PermitLocalCommand=no',
    ...(host.controlDir ? ['ControlMaster=auto', controlPath(host.controlDir), 'ControlPersist=300'] : [])
  ]
  return ['-T', ...options.flatMap((option) => ['-o', option]), '--', destination, command]
}

export function endSharedConnection(host: SshHost, destination: string, waitMs = 1000): Promise<void> {
  const { controlDir } = host
  const file = sshExecutable(host)
  if (!controlDir || !file || !validSshDestination(destination)) return Promise.resolve()
  return new Promise((resolve) => {
    const child = host.spawn(file, ['-o', controlPath(controlDir), '-O', 'exit', '--', destination], { stdio: 'ignore', windowsHide: true })
    const timer = setTimeout(() => {
      child.kill()
      resolve()
    }, waitMs)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    child.on('error', done)
    child.on('exit', done)
  })
}

export function withoutClosingNoise(stderr: string): string {
  return stderr.replace(/^close - IO is still pending on closed socket\.[^\n]*\n?/gm, '')
}

export function prepareSsh(host: SshHost): string | null {
  if (host.controlDir) {
    try {
      mkdirSync(host.controlDir, { recursive: true, mode: 0o700 })
    } catch {
      // ssh reports folder issues on connect.
    }
  }
  return sshExecutable(host)
}

export async function runOverSsh(host: SshHost, destination: string, argv: readonly string[], options: SshRunOptions = {}): Promise<SshResult> {
  const result = await runOverSshBytes(host, destination, argv, options)
  return { ...result, stdout: result.stdout.toString('utf8') }
}

export function runOverSshBytes(host: SshHost, destination: string, argv: readonly string[], options: SshRunOptions = {}): Promise<Omit<SshResult, 'stdout'> & { stdout: Buffer }> {
  const file = prepareSsh(host)
  if (!file) return Promise.resolve({ code: null, stdout: Buffer.alloc(0), stderr: 'ssh not found', timedOut: false })
  return new Promise((resolve) => {
    const out: Buffer[] = []
    const err: Buffer[] = []
    let settled = false
    const settle = (code: number | null, timedOut: boolean, note = '') => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const stderr = withoutClosingNoise(Buffer.concat(err).toString('utf8'))
      resolve({ code, stdout: Buffer.concat(out), stderr: note ? `${stderr}${stderr ? '\n' : ''}${note}` : stderr, timedOut })
    }
    let child: ChildProcess
    try {
      child = host.spawn(file, sshArgs(host, destination, remoteCommand(argv, options.env)), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    } catch (error) {
      resolve({ code: null, stdout: Buffer.alloc(0), stderr: String(error), timedOut: false })
      return
    }
    const timer = setTimeout(() => {
      child.kill()
      settle(null, true)
    }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk))
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk))
    child.on('error', (error) => settle(null, false, String(error)))
    let ended = 0
    let exited: number | null | undefined
    const done = () => { if (exited !== undefined && ended === 2) settle(exited, false) }
    for (const stream of [child.stdout, child.stderr]) stream?.on('end', () => { ended += 1; done() })
    child.on('exit', (code) => {
      exited = code
      done()
      setTimeout(() => settle(code, false), EXIT_GRACE_MS).unref()
    })
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input)
  })
}

export function spawnOverSsh(host: SshHost, destination: string, argv: readonly string[], env: SshEnv = {}): ChildProcess {
  const file = prepareSsh(host)
  if (!file) throw new Error('ssh-not-found')
  return host.spawn(file, sshArgs(host, destination, remoteCommand(argv, env)), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
}
