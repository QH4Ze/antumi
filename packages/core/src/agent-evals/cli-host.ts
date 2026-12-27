import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { cleanEnv, withoutEnv, type DaemonEvent, type DaemonMethod, type DaemonParams, type DaemonResult } from '@antumi/protocol/node'
import { PROCESS_OWNER_ENV } from '@antumi/protocol'
import type { SessionHost } from '../daemon-client'

type Session = { child: ChildProcess; output: string; stderr: string; exitCode: number | null }
type Handlers = { [M in DaemonMethod]?: (params: DaemonParams<M>) => DaemonResult<M> | Promise<DaemonResult<M>> }

// Processes left by an eval that is itself stopped (Ctrl-C) would go on spending.
const running = new Set<ChildProcess>()
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return
  try {
    if (process.platform === 'win32') child.kill(signal)
    else process.kill(-child.pid, signal)
  } catch {
    // Gone already.
  }
}
export function stopEveryCli(): void { for (const child of running) killTree(child, 'SIGKILL') }

// Stands where the daemon does for core: starts the agent's CLI as core asked, confined, and keeps
// what it says as the run's transcript.
export class CliHost implements SessionHost {
  deliver: (event: DaemonEvent) => void = () => {}
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly dir: string, private readonly confine: (args: readonly string[]) => string[], private readonly beforeStart: () => Promise<void>) {}

  private keep(file: string, text: string): void { appendFileSync(path.join(this.dir, file), text) }

  private async start({ command, args, cwd, env, unsetEnv }: DaemonParams<'spawnPipe'>): Promise<{ sessionId: string }> {
    await this.beforeStart()
    const confined = this.confine(args)
    this.keep('launch.json', `${JSON.stringify({ command, args: confined, cwd }, null, 2)}\n`)
    // Nothing of the user's own environment but what a process needs, and none of the session the
    // eval itself may be run from.
    const { [PROCESS_OWNER_ENV]: _owner, ...given } = env
    const child = spawn(command, confined, { cwd, env: withoutEnv({ ...cleanEnv(process.env), ...given }, unsetEnv), stdio: 'pipe', detached: process.platform !== 'win32' })
    const sessionId = randomUUID()
    const session: Session = { child, output: '', stderr: '', exitCode: null }
    this.sessions.set(sessionId, session)
    running.add(child)
    const over = (exitCode: number) => {
      if (session.exitCode !== null) return
      session.exitCode = exitCode
      running.delete(child)
      this.deliver({ event: 'exit', sessionId, exitCode })
    }
    child.stdout.setEncoding('utf8').on('data', (data: string) => {
      const offset = session.output.length
      session.output += data
      this.keep('transcript.jsonl', data)
      this.deliver({ event: 'data', sessionId, data, offset })
    })
    child.stderr.setEncoding('utf8').on('data', (data: string) => {
      session.stderr += data
      this.keep('stderr.log', data)
      this.deliver({ event: 'stderr', sessionId, data })
    })
    child.stdin.on('error', () => {})
    child.on('error', (error) => { this.keep('stderr.log', `${error.message}\n`); over(127) })
    child.on('close', (code) => over(code ?? 1))
    return { sessionId }
  }

  private session(sessionId: string): Session {
    const session = this.sessions.get(sessionId)
    if (!session) throw new Error(`no session ${sessionId}`)
    return session
  }

  private readonly handlers: Handlers = {
    info: () => ({ version: '0.0.0', pid: process.pid, features: ['clean-pipe', 'unset-env'] }),
    spawnPipe: (params) => this.start(params),
    write: ({ sessionId, data }) => {
      this.keep('input.jsonl', data)
      this.session(sessionId).child.stdin?.write(data)
      return { ok: true }
    },
    kill: ({ sessionId, force }) => { killTree(this.session(sessionId).child, force ? 'SIGKILL' : 'SIGTERM'); return { ok: true } },
    requestSessionExit: ({ sessionId }) => { this.session(sessionId).child.stdin?.end(); return { ok: true } },
    attach: ({ sessionId }) => {
      const { output, stderr, exitCode } = this.session(sessionId)
      return { sessionId, exited: exitCode !== null, exitCode, io: 'pipe', buffer: output, bufferStart: 0, endOffset: output.length, stderr }
    },
    list: () => ({ sessions: [...this.sessions].map(([sessionId, { exitCode }]) => ({ sessionId, exited: exitCode !== null, exitCode, io: 'pipe' })) }),
    release: () => ({ ok: true })
  }

  async request<M extends DaemonMethod>(method: M, params: DaemonParams<M>): Promise<DaemonResult<M>> {
    const handler: Handlers[M] = this.handlers[method]
    if (!handler) throw new Error(`the eval host does not serve ${method}`)
    return handler(params)
  }

  onEvent(): () => void { return () => {} }

  close(): void { for (const { child, exitCode } of this.sessions.values()) if (exitCode === null) killTree(child, 'SIGKILL') }
}
