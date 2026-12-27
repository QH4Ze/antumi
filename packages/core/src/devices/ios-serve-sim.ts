import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, open, readFile } from 'node:fs/promises'
import { get, type IncomingMessage } from 'node:http'
import { createServer } from 'node:net'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import WebSocket from 'ws'
import { execFileAsync } from '../hidden-exec'
import type { PlatformContext } from './driver'
import { componentReady, isServeSimScript, serveSimScript } from './ios-component'
import { onShutDown } from './ios-shut-down'
import { FROM_SERVE_SIM, jsonOf, parseConfig, pasteMessage, settleMessage, VideoReader, type ScreenConfig } from './ios-stream-protocol'
import type { Simctl } from './ios-xcode'

// serve-sim for one simulator, a child of the device process: on loopback, behind a token of its
// own, for as long as somebody uses the simulator.

// Getting ready takes seconds, or most of a minute on a busy computer and a simulator just started.
const START_TIMEOUT_MS = 120_000
const STOP_TIMEOUT_MS = 8_000
const ANSWER_TIMEOUT_MS = 15_000
const READ_TIMEOUT_MS = 30_000

// Loaded into serve-sim before itself. It would open Xcode's own window of the simulator beside
// ours, with no option against it; that one command does nothing. And its input is a pipe that ends
// with the device process, however that goes: it then stops as if told to.
const PRELOAD = `
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
const run = childProcess.execFileSync
childProcess.execFileSync = (file, ...rest) => (file === '/usr/bin/open' ? '' : run(file, ...rest))
syncBuiltinESMExports()
process.stdin.on('end', () => {
  setTimeout(() => process.exit(1), ${STOP_TIMEOUT_MS}).unref()
  process.kill(process.pid, 'SIGTERM')
}).resume()
`

export function serveSimArguments(script: string, udid: string, port: number): string[] {
  return [
    '--import', `data:text/javascript,${encodeURIComponent(PRELOAD)}`,
    script, udid, '--require-token', '--quiet', '--host', '127.0.0.1', '--port', String(port),
    // What it would otherwise load into every app started meanwhile.
    ...['clipboard', 'camera', 'mic'].flatMap((capability) => ['--disable', capability])
  ]
}

// Those started from this folder for this simulator whose device process is gone, from
// `ps -axo pid=,ppid=,command=`. One in use has its parent; anybody else's runs another file.
export function abandonedServeSims(ps: string, dir: string, udid: string): number[] {
  const after = ` ${udid} --require-token `
  return ps.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+1\s+(.*)$/.exec(line)
    const command = match?.[2] ?? ''
    const end = command.indexOf(after)
    // The folder may have spaces in its name.
    const start = command.lastIndexOf(` ${dir}`, end)
    return match && end > 0 && start >= 0 && isServeSimScript(dir, command.slice(start + 1, end)) ? [Number(match[1])] : []
  })
}

// One left over would keep the simulator to itself.
async function stopAbandoned(dir: string, udid: string): Promise<void> {
  const { stdout } = await execFileAsync('/bin/ps', ['-ww', '-axo', 'pid=,ppid=,command='], { timeout: 10_000, maxBuffer: 16 * 1024 * 1024 }).catch(() => ({ stdout: '' }))
  await Promise.all(abandonedServeSims(stdout, dir, udid).map(async (pid) => {
    const signal = (name: NodeJS.Signals | 0) => {
      try {
        return process.kill(pid, name)
      } catch {
        return false
      }
    }
    signal('SIGTERM')
    for (let waited = 0; signal(0) && waited < STOP_TIMEOUT_MS; waited += 100) await delay(100)
    signal('SIGKILL')
  }))
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no free port'))))
    })
  })
}

type Address = { url: string; token: string }

// Its first line of output, once it listens, or what is wrong.
export function parseStarted(line: string): Address | { error: string } | null {
  const { url, token, error } = jsonOf(Buffer.from(` ${line}`))
  if (typeof url === 'string' && typeof token === 'string' && /^http:\/\/127\.0\.0\.1:\d+$/.test(url)) return { url, token }
  return typeof error === 'string' ? { error } : null
}

async function lastWords(log: string): Promise<string> {
  const lines = (await readFile(log, 'utf8').catch(() => '')).split('\n').map((line) => line.trim())
  return lines.filter((line) => line && !line.startsWith('[startup]')).slice(-3).join('\n').slice(-800)
}

function launched(child: ChildProcess, signal: AbortSignal): Promise<Address> {
  return new Promise((resolve, reject) => {
    if (child.stdout) {
      createInterface({ input: child.stdout }).on('line', (line) => {
        const started = parseStarted(line)
        if (started && 'error' in started) reject(new Error(started.error))
        else if (started) resolve(started)
      })
    }
    child.once('error', reject)
    child.once('exit', () => reject(new Error('')))
    signal.addEventListener('abort', () => reject(new Error('等不到模拟器的画面')))
  })
}

export type Video = { stop(): void }

export type ServeSim = {
  config(): ScreenConfig
  onConfig: ((config: ScreenConfig) => void) | null
  // It ended by itself, or the simulator did.
  onEnd: ((message: string) => void) | null
  send(messages: readonly Buffer[]): void
  // Ends once what was sent before has reached the phone.
  settle(): Promise<void>
  paste(text: string): Promise<void>
  // The screen's elements as it reads them, a tree.
  elements(): Promise<unknown>
  // The bundle ID of the app in front.
  foreground(): Promise<string | null>
  // From a key frame on.
  video(frame: (kind: 'description' | 'key' | 'delta', data: Uint8Array) => void): Video
  close(): Promise<void>
}

// One at a time for a simulator: the next waits for the last to have left it.
const leaving = new Map<string, Promise<void>>()

export async function startServeSim(context: PlatformContext, udid: string, simctl: Pick<Simctl, 'env' | 'stateOf'>): Promise<ServeSim> {
  if (!await componentReady(context.dir)) throw new Error('还没有下载显示画面需要的组件')
  await leaving.get(udid)
  await stopAbandoned(context.dir, udid)
  const log = path.join(context.dir, 'ios', `simulator-${udid}.log`)
  await mkdir(path.dirname(log), { recursive: true })
  const output = await open(log, 'w', 0o600)
  let child: ChildProcess
  try {
    child = spawn(process.execPath, serveSimArguments(serveSimScript(context.dir), udid, await freePort()), {
      // The two are parts ws would look for in folders above ours.
      env: { ...simctl.env, WS_NO_BUFFER_UTIL: '1', WS_NO_UTF_8_VALIDATE: '1', ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}) },
      stdio: ['pipe', 'pipe', output.fd]
    })
  } finally {
    await output.close()
  }
  const connection = new Connection(child, udid)
  const patience = AbortSignal.timeout(START_TIMEOUT_MS)
  try {
    await connection.open(await launched(child, patience), patience)
    connection.endWith(onShutDown(udid, simctl, () => connection.lost('模拟器已经关机')))
    return connection
  } catch (error) {
    await connection.close()
    throw new Error(`没能连上模拟器的画面：${(error instanceof Error && error.message) || await lastWords(log) || '显示画面的程序退出了'}`, { cause: error })
  }
}

type Waiting = { resolve(): void; reject(error: Error): void }

class Connection implements ServeSim {
  onConfig: ServeSim['onConfig'] = null
  onEnd: ServeSim['onEnd'] = null
  private address: Address = { url: '', token: '' }
  private socket: WebSocket | null = null
  private screen: ScreenConfig | null = null
  private readonly waiting = new Map<number, Waiting>()
  private nextRequest = 1
  private closing: Promise<void> | null = null
  private readonly exited: Promise<void>
  private stopWatching = () => {}

  constructor(private readonly child: ChildProcess, private readonly udid: string) {
    this.exited = new Promise((resolve) => {
      child.once('exit', () => resolve())
      child.once('error', () => { if (child.pid === undefined) resolve() })
    })
    // Written to by nobody; it breaks when the program ends.
    child.stdin?.on('error', () => {})
    void this.exited.then(() => this.lost('模拟器的画面中断了'))
  }

  // Ends once the picture's size is known and input is taken.
  open(address: Address, signal: AbortSignal): Promise<void> {
    this.address = address
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`${address.url.replace(/^http/, 'ws')}/helper/${this.udid}/ws`, [`serve-sim.token.${address.token}`])
      this.socket = socket
      signal.addEventListener('abort', () => reject(new Error('等不到模拟器的画面')))
      socket.on('error', reject)
      socket.on('close', () => {
        reject(new Error('closed'))
        this.lost('模拟器的画面中断了，它可能已经关机')
      })
      socket.on('message', (data) => {
        const bytes = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data instanceof ArrayBuffer ? new Uint8Array(data) : data)
        if (bytes[0] === FROM_SERVE_SIM.config) {
          const config = parseConfig(bytes)
          if (!config) return
          this.screen = config
          this.onConfig?.(config)
          resolve()
        } else if (bytes[0] === FROM_SERVE_SIM.settled || bytes[0] === FROM_SERVE_SIM.pasted) this.answered(jsonOf(bytes))
      })
    })
  }

  endWith(stop: () => void): void {
    if (this.closing) stop()
    else this.stopWatching = stop
  }

  config(): ScreenConfig {
    if (!this.screen) throw new Error('closed')
    return this.screen
  }

  send(messages: readonly Buffer[]): void {
    if (this.socket?.readyState === WebSocket.OPEN) for (const message of messages) this.socket.send(message)
  }

  settle(): Promise<void> {
    return this.ask((id) => settleMessage(id), '模拟器没有收到操作')
  }

  paste(text: string): Promise<void> {
    return this.ask((id) => pasteMessage(id, text), '没能把文字粘贴到模拟器')
  }

  elements(): Promise<unknown> {
    return this.read('ax')
  }

  async foreground(): Promise<string | null> {
    const front = await this.read('foreground').catch(() => null)
    return typeof front === 'object' && front && 'bundleId' in front && typeof front.bundleId === 'string' ? front.bundleId : null
  }

  private read(route: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const request = this.get(route, (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(chunk))
        response.on('end', () => {
          try {
            if (response.statusCode !== 200) throw new Error(`HTTP ${response.statusCode}`)
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          } catch (error) {
            reject(error)
          }
        })
        response.on('error', reject)
      }).on('error', reject)
      request.setTimeout(READ_TIMEOUT_MS, () => request.destroy(new Error('no answer')))
    })
  }

  video(frame: Parameters<ServeSim['video']>[0]): Video {
    const reader = new VideoReader()
    let stopped = false
    const over = () => {
      if (!stopped) this.lost('模拟器的画面中断了')
    }
    const request = this.get('stream.avcc', (response) => {
      if (response.statusCode !== 200) return over()
      response.on('data', (chunk: Buffer) => {
        if (stopped) return
        try {
          for (const { kind, data } of reader.push(chunk)) frame(kind, data)
        } catch {
          over()
        }
      })
      response.on('error', over)
      response.on('end', over)
    }).on('error', over)
    return {
      stop: () => {
        stopped = true
        request.destroy()
      }
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    this.closing = (async () => {
      this.stopWatching()
      this.fail(new Error('closed'))
      this.socket?.terminate()
      // It takes what it put into the simulator out again before it ends.
      if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGTERM')
      const force = setTimeout(() => this.child.kill('SIGKILL'), STOP_TIMEOUT_MS)
      await this.exited
      clearTimeout(force)
      if (leaving.get(this.udid) === this.closing) leaving.delete(this.udid)
    })()
    leaving.set(this.udid, this.closing)
    return this.closing
  }

  // node:http knows nothing of the proxy the downloads take.
  private get(route: string, answer: (response: IncomingMessage) => void) {
    return get(`${this.address.url}/helper/${this.udid}/${route}`, { headers: { authorization: `Bearer ${this.address.token}` }, agent: false }, answer)
  }

  private ask(message: (id: number) => Buffer, failure: string): Promise<void> {
    const id = this.nextRequest++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.answered({ requestId: id, ok: false }), ANSWER_TIMEOUT_MS)
      this.waiting.set(id, {
        resolve: () => { clearTimeout(timer); resolve() },
        reject: () => { clearTimeout(timer); reject(new Error(failure)) }
      })
      if (this.closing || this.socket?.readyState !== WebSocket.OPEN) this.answered({ requestId: id, ok: false })
      else this.send([message(id)])
    })
  }

  private answered({ requestId, ok }: Record<string, unknown>): void {
    if (typeof requestId !== 'number') return
    const waiting = this.waiting.get(requestId)
    this.waiting.delete(requestId)
    if (ok === true) waiting?.resolve()
    else waiting?.reject(new Error('refused'))
  }

  private fail(error: Error): void {
    for (const { reject } of this.waiting.values()) reject(error)
    this.waiting.clear()
  }

  lost(message: string): void {
    if (this.closing) return
    void this.close()
    this.onEnd?.(message)
  }
}
