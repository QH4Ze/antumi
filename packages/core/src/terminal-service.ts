import type { AccountAuthCommand } from './agent-command'
import { applyActiveAgentProxy, blankProxyUnset, refreshActiveAgentProxy } from './agent-proxy'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { DatabaseSync } from 'node:sqlite'
import { agentDescriptor, PROCESS_OWNER_ENV, processOwner, Terminal, type AgentKind, type AgentCliInstallation, type ProcessOwner, type TerminalOutput } from '@antumi/protocol'
import { nodeLaunchHost, resolveCommand, type LaunchHost, type SessionInfo } from '@antumi/protocol/node'
import type { SessionHost } from './daemon-client'
import { Rejection } from './rejection'
import { terminalEnv, type ShellPrompt } from './shell-prompt'

// Marks everything a terminal starts as its owner's, so a server the shell outlives still shows.
function ownedBy(owner: ProcessOwner): Record<string, string> {
  return { [PROCESS_OWNER_ENV]: processOwner(owner) }
}

// The user's own login shell, started the way their terminal app would. An interactive shell is
// the point here; agent commands, by contrast, never go through one. On Windows that is
// PowerShell, as in Windows Terminal and VS Code: PowerShell 7 where it is installed.
export function userShell(env: NodeJS.ProcessEnv = process.env, host: LaunchHost = nodeLaunchHost): { command: string; args: string[] } {
  if (host.platform === 'win32') {
    // A Store install's pwsh.exe is an app alias, which ConPTY refuses to start.
    const pwsh = resolveCommand('pwsh.exe', os.homedir(), env, host)
    return { command: pwsh && !/[\\/]WindowsApps[\\/]/i.test(pwsh) ? pwsh : 'powershell.exe', args: ['-NoLogo'] }
  }
  return { command: env.SHELL || '/bin/sh', args: ['-l'] }
}

// An agent's command, run by the user's shell as the user's terminal would, but as the shell's
// command rather than typed at its prompt: the tab ends with the command, and says how it ended.
// The command is the agent's, so a shell has to read it; the agent's own permission prompt, or
// Antumi's where the agent has none, is what stands in front of it.
export function commandShell(command: string, env: NodeJS.ProcessEnv = process.env): { command: string; args: string[] } {
  if (process.platform === 'win32') return { command: env.COMSPEC ?? 'cmd.exe', args: ['/d', '/s', '/c', command] }
  return { command: env.SHELL || '/bin/sh', args: ['-l', '-c', command] }
}

// What a terminal printed, as plain text for a model: colours, cursor moves and titles dropped,
// and a line drawn over with carriage returns (a progress bar) kept as it last stood.
export function plainOutput(raw: string): string {
  const stripped = raw
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '')
    .replace(/\r\n/g, '\n')
  return stripped.split('\n').map((line) => line.slice(line.lastIndexOf('\r') + 1)).join('\n')
}

// The first http(s) address in what a terminal printed, as one string: up to a space, a quote, an angle bracket
// or the line's end, a sentence's closing punctuation left off. Windows ends lines with \r\n and a progress
// line is drawn over with \r: plainOutput takes both away first.
export function webAddressIn(raw: string): string | null {
  const match = /https?:\/\/[^\s"'<>`\\]+/i.exec(plainOutput(raw))
  if (!match) return null
  // What ends a sentence is left off, and so is a closing bracket the address did not open.
  let end = match[0].length
  while (end > 0) {
    const last = match[0][end - 1]!
    if ('.,;:!?'.includes(last)) { end--; continue }
    const open = last === ')' ? '(' : last === ']' ? '[' : last === '}' ? '{' : null
    if (open && match[0].slice(0, end).split(last).length > match[0].slice(0, end).split(open).length) { end--; continue }
    break
  }
  const url = match[0].slice(0, end)
  return url.length > 'https://'.length ? url : null
}

const DEFAULT_TAIL = 8000

type Row = { id: string; sessionId: string; cwd: string; title: string; createdAt: number; conversationId: string | null; command: string | null; exited: number; exitCode: number | null; purpose: TerminalPurpose | typeof QUIET | null }

type TerminalPurpose = NonNullable<Terminal['purpose']>

// A command no tab shows (runQuietly). Its row is there for a core started again to find it by.
const QUIET = 'quiet'
const StoredTerminal = Terminal.extend({ exited: Terminal.shape.createdAt })
const StoredQuiet = StoredTerminal.extend({ purpose: z.literal(QUIET) })
export type QuietRun = { exitCode: number | null; timedOut: boolean; output: string }
// How long a command stopped has to go, then again once it is forced to.
const QUIET_STOP_MS = 2000
// Of each of its two streams; plain text comes out shorter.
const QUIET_READ = 16_000

// A command Antumi runs for a project rather than for the agent: its own tab title and environment.
export type RunOptions = { title?: string; env?: Record<string, string>; purpose?: TerminalPurpose }

// Rows live in `terminals`, which TaskStore's migrations create. They outlive a core restart
// because the daemon keeps the shells running; reconcile drops the ones it no longer has.
export class TerminalService {
  private readonly db: DatabaseSync
  private beforeCloseUpgrade: (() => Promise<void>) | null = null
  private readonly stopping = new Map<string, Promise<void>>()
  private readonly confirming = new Map<string, Promise<void>>()
  private readonly closedCommands = new Map<string, string>()
  private readonly spawning = new Map<string, Set<Promise<Terminal>>>()
  // The sessions of the quiet commands this core waits on.
  private readonly quiet = new Set<string>()
  private readonly exits = new Map<string, ((exitCode: number | null) => void)[]>()

  constructor(
    file: string,
    private readonly daemon: SessionHost,
    private readonly emit: (terminals: Terminal[]) => void,
    private readonly now: () => number = Date.now,
    private readonly prompt: Pick<ShellPrompt, 'env'> | null = null
  ) {
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  onBeforeCloseUpgrade(reconcile: () => Promise<void>): void { this.beforeCloseUpgrade = reconcile }

  close(): void {
    this.db.close()
  }

  list(): Terminal[] {
    return this.rows().flatMap(({ exited, ...row }) => row.purpose === QUIET ? [] : [Terminal.parse({ ...row, exited: exited === 1 })])
  }

  private rows(): Row[] {
    const rows: unknown[] = this.db
      .prepare(`SELECT id, session_id AS sessionId, cwd, title, created_at AS createdAt, conversation_id AS conversationId,
        command, exited, exit_code AS exitCode, purpose FROM terminals ORDER BY created_at`)
      .all()
    return rows.flatMap((row) => {
      const parsed = z.union([StoredTerminal, StoredQuiet]).safeParse(row)
      return parsed.success ? [{ ...parsed.data, conversationId: parsed.data.conversationId ?? null, command: parsed.data.command ?? null, exitCode: parsed.data.exitCode ?? null, purpose: parsed.data.purpose ?? null }] : []
    })
  }

  // A conversation's own terminal; any other is as good as missing.
  private agentTerminal(conversationId: string, id: string): Row {
    const row = this.rows().find((each) => each.id === id && each.conversationId === conversationId)
    if (!row) throw new Rejection('terminal-not-found', 'no such terminal of this conversation')
    return row
  }

  owns(sessionId: string): boolean {
    return this.db.prepare('SELECT 1 FROM terminals WHERE session_id = ?').get(sessionId) !== undefined
  }

  // In the folder the user is looking at when there is one, else their home. colorPrompt: a shell
  // whose prompt the user never set gets one in colour (ShellPrompt).
  async open(cwd: string | undefined, colorPrompt = false): Promise<Terminal> {
    const folder = cwd && path.isAbsolute(cwd) && (await stat(cwd).catch(() => null))?.isDirectory() ? cwd : os.homedir()
    const shell = userShell()
    // Without its files the shell still opens, only with the prompt it came with.
    const prompt = colorPrompt && this.prompt ? await this.prompt.env(shell.command).catch(() => null) : null
    const id = randomUUID()
    await refreshActiveAgentProxy()
    let proxy = applyActiveAgentProxy(null, { ...terminalEnv(), ...prompt, ...ownedBy({ kind: 'terminal', id }) })
    if (proxy.unsetEnv.length && !(await this.daemon.request('info', {})).features?.includes('unset-env')) proxy = blankProxyUnset(proxy)
    const { sessionId } = await this.daemon.request('spawn', { ...shell, cwd: folder, env: proxy.env, ...(proxy.unsetEnv.length ? { unsetEnv: proxy.unsetEnv } : {}), cols: 100, rows: 30 })
    const terminal = { id, sessionId, cwd: folder, title: path.basename(folder) || folder, createdAt: this.now() }
    this.db.prepare('INSERT INTO terminals (id, session_id, cwd, title, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(terminal.id, terminal.sessionId, terminal.cwd, terminal.title, terminal.createdAt)
    this.changed()
    return terminal
  }

  // An agent's command in a tab of its own, in that folder or not at all: the user may have allowed
  // it for there.
  async run(conversationId: string, cwd: string, command: string, options: RunOptions = {}): Promise<Terminal> {
    const pending = this.spawning.get(conversationId) ?? new Set<Promise<Terminal>>()
    this.spawning.set(conversationId, pending)
    const spawning = this.spawnCommand(conversationId, cwd, command, options)
    pending.add(spawning)
    try {
      return await spawning
    } finally {
      pending.delete(spawning)
      if (pending.size === 0) this.spawning.delete(conversationId)
    }
  }

  async requireFolder(cwd: string): Promise<void> {
    if (!path.isAbsolute(cwd) || !(await stat(cwd).catch(() => null))?.isDirectory()) throw new Rejection('terminal-folder-missing', `没有运行：文件夹 ${cwd} 不存在。`)
  }

  private async spawnCommand(conversationId: string, cwd: string, command: string, options: RunOptions): Promise<Terminal> {
    await this.requireFolder(cwd)
    const shell = commandShell(command)
    // Owned by the conversation rather than the tab: a server it starts outlives a closed tab.
    const env = { ...terminalEnv(), ...options.env, ...ownedBy({ kind: 'conversation', id: conversationId }) }
    const { sessionId } = await this.daemon.request('spawn', { command: shell.command, args: shell.args, cwd, env, cols: 120, rows: 32 })
    const title = options.title ?? (command.length > 60 ? `${command.slice(0, 59)}…` : command)
    const purpose = options.purpose ?? null
    const terminal = { id: randomUUID(), sessionId, cwd, title, createdAt: this.now(), conversationId, command, purpose }
    this.db.prepare('INSERT INTO terminals (id, session_id, cwd, title, created_at, conversation_id, command, purpose) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(terminal.id, terminal.sessionId, terminal.cwd, terminal.title, terminal.createdAt, conversationId, command, purpose)
    this.changed()
    // A command that fails at once can end before the spawn reply reaches core.
    const attached = await this.daemon.request('attach', { sessionId }).catch(() => null)
    if (attached?.exited) this.handleExit(sessionId, attached.exitCode)
    return this.list().find((each) => each.id === terminal.id) ?? { ...terminal, exited: false, exitCode: null }
  }

  // Resolves with the exit code once the command ends, however it does: by itself, stopped from
  // the panel, or its tab closed (null).
  waitForExit(id: string): Promise<number | null> {
    const row = this.rows().find((each) => each.id === id)
    if (!row) return Promise.resolve(null)
    if (row.exited === 1) return Promise.resolve(row.exitCode)
    return new Promise((resolve) => this.exits.set(row.sessionId, [...(this.exits.get(row.sessionId) ?? []), resolve]))
  }

  // Whether the session is a quiet command's, no agent's and no tab's.
  isQuiet(sessionId: string): boolean {
    return this.quiet.has(sessionId)
  }

  // A command nobody watches, run by the shell and in the environment an agent's or a project's is
  // (spawnCommand), but over pipes: it is given nothing to read, and no tab shows it. Resolves once it
  // ended, or was stopped with all it started for running over its time or by the signal; an exit code
  // of null where the daemon lost it. Rejects where it could not be started.
  async runQuietly(cwd: string, command: string, { timeoutMs, tail = DEFAULT_TAIL, signal }: { timeoutMs: number; tail?: number; signal?: AbortSignal }): Promise<QuietRun> {
    const id = randomUUID()
    const { sessionId } = await this.daemon.request('spawnPipe', { ...commandShell(command), cwd, env: { ...terminalEnv(), ...ownedBy({ kind: 'terminal', id }) } })
    this.quiet.add(sessionId)
    let timedOut = false
    let stopping: ReturnType<typeof setTimeout> | undefined
    let giveUp = () => {}
    const abandoned = new Promise<null>((resolve) => { giveUp = () => resolve(null) })
    const stop = () => {
      if (stopping) return
      const kill = (force: boolean) => void this.daemon.request('kill', { sessionId, force }).catch(() => {})
      kill(false)
      stopping = setTimeout(() => {
        kill(true)
        stopping = setTimeout(giveUp, QUIET_STOP_MS)
      }, QUIET_STOP_MS)
    }
    const timeout = setTimeout(() => { timedOut = true; stop() }, timeoutMs)
    signal?.addEventListener('abort', stop, { once: true })
    try {
      this.db.prepare('INSERT INTO terminals (id, session_id, cwd, title, created_at, command, purpose) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, sessionId, cwd, command.slice(0, 60), this.now(), command, QUIET)
      const ended = this.waitForExit(id)
      if (signal?.aborted) stop()
      await this.daemon.request('requestSessionExit', { sessionId }).catch(() => {})
      // It can end before the spawn reply reaches core.
      const attached = await this.daemon.request('attach', { sessionId, maxChars: 0 }).catch(() => null)
      if (attached?.exited) this.handleExit(sessionId, attached.exitCode)
      const exitCode = await Promise.race([ended, abandoned])
      const printed = await this.daemon.request('attach', { sessionId, maxChars: QUIET_READ }).catch(() => null)
      const output = [printed?.buffer, printed?.stderr].map((text) => plainOutput(text ?? '').trimEnd()).filter(Boolean).join('\n')
      return { exitCode, timedOut, output: output.slice(-tail) }
    } finally {
      clearTimeout(timeout)
      clearTimeout(stopping)
      signal?.removeEventListener('abort', stop)
      this.quiet.delete(sessionId)
      // Not waited for, and core may be stopping: what is left is found again as the daemon is next met.
      void this.forget(sessionId).catch(() => {})
    }
  }

  // A quiet command's row and the daemon's record of it go. One still running is forced to end, its
  // row kept for the exit to come back here by.
  private async forget(sessionId: string): Promise<void> {
    const running = await this.daemon.request('release', { sessionId }).then(() => false, (error: unknown) => error instanceof Error && error.message === 'session-running')
    if (running) await this.daemon.request('kill', { sessionId, force: true })
    else this.db.prepare('DELETE FROM terminals WHERE session_id = ?').run(sessionId)
  }

  private settle(sessionId: string, exitCode: number | null): void {
    const waiting = this.exits.get(sessionId)
    this.exits.delete(sessionId)
    for (const resolve of waiting ?? []) resolve(exitCode)
  }

  // A user-started installer is a finite command, retained just like an agent's command.
  async installCli(installation: AgentCliInstallation): Promise<Terminal> {
    const shell = installation.shell === 'powershell'
      ? { command: 'powershell.exe', args: ['-NoLogo', '-NoProfile', '-Command', `$ErrorActionPreference = 'Stop'; ${installation.command}`] }
      : { command: '/bin/bash', args: ['-o', 'pipefail', '-c', installation.command] }
    await refreshActiveAgentProxy()
    const proxy = applyActiveAgentProxy(installation.agent)
    return this.runFinite(shell, `安装 ${agentDescriptor(installation.agent).label} CLI`, installation.command, proxy.env, installation.agent, undefined, proxy.unsetEnv)
  }

  // An agent's CLI signing in to an account: its own argv, no shell, pointed at the account's folder.
  signIn(argv: AccountAuthCommand, env: Record<string, string>, title: string, agent?: AgentKind, cwd?: string, unsetEnv?: readonly string[]): Promise<Terminal> {
    return this.runFinite({ command: argv.command, args: [...argv.args] }, title, [argv.command, ...argv.args].join(' '), env, agent, cwd, unsetEnv, argv.io)
  }

  async upgradeCli(agent: AgentKind, upgradeId: string, argv: { command: string; args: string[] }): Promise<Terminal> {
    const cwd = os.homedir()
    await refreshActiveAgentProxy()
    let proxy = applyActiveAgentProxy(agent, { ...terminalEnv(), ...ownedBy({ kind: 'terminal', id: upgradeId }) })
    if (proxy.unsetEnv.length && !(await this.daemon.request('info', {})).features?.includes('unset-env')) proxy = blankProxyUnset(proxy)
    const { sessionId } = await this.daemon.request('spawnCliUpgrade', { ...argv, agent, upgradeId, cwd, ...proxy, cols: 120, rows: 32 })
    return this.adoptUpgrade(agent, upgradeId, sessionId, [argv.command, ...argv.args].join(' '))
  }

  async adoptUpgrade(agent: AgentKind, id: string, sessionId: string, command: string): Promise<Terminal> {
    this.db.prepare('INSERT OR IGNORE INTO terminals (id, session_id, cwd, title, created_at, command) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, sessionId, os.homedir(), `升级 ${agentDescriptor(agent).label} CLI`, this.now(), command)
    const attached = await this.daemon.request('attach', { sessionId })
    if (attached.exited) this.handleExit(sessionId, attached.exitCode)
    this.changed()
    const terminal = this.list().find((each) => each.id === id)
    if (!terminal) throw new Rejection('terminal-not-found')
    return terminal
  }

  // A finite command the user started and follows in a tab; command: how the tab names it.
  private async runFinite(argv: { command: string; args: string[] }, title: string, command: string, env: Record<string, string> = {}, agent?: AgentKind, cwd = os.homedir(), unsetEnv?: readonly string[], io?: 'pipe'): Promise<Terminal> {
    const id = randomUUID()
    if (unsetEnv?.length && !(await this.daemon.request('info', {})).features?.includes('unset-env')) {
      ({ env, unsetEnv } = blankProxyUnset({ env, unsetEnv }))
      if (unsetEnv.length) throw new Rejection('daemon-outdated', '当前运行的 Antumi 后台版本过旧，无法安全隔离环境变量，请重启后台后重试')
    }
    const launch = { ...argv, agent, cwd, env: { ...terminalEnv(), ...env, ...ownedBy({ kind: 'terminal', id }) }, ...(unsetEnv?.length ? { unsetEnv: [...unsetEnv] } : {}) }
    const { sessionId } = io === 'pipe' ? await this.daemon.request('spawnPipe', launch) : await this.daemon.request('spawn', { ...launch, cols: 120, rows: 32 })
    const terminal = { id, sessionId, cwd, title, createdAt: this.now(), command }
    this.db.prepare('INSERT INTO terminals (id, session_id, cwd, title, created_at, command) VALUES (?, ?, ?, ?, ?, ?)')
      .run(terminal.id, sessionId, cwd, terminal.title, terminal.createdAt, terminal.command)
    this.changed()
    // A missing shell or download tool can end before the spawn reply reaches core.
    const attached = await this.daemon.request('attach', { sessionId }).catch(() => null)
    if (attached?.exited) this.handleExit(sessionId, attached.exitCode)
    return this.list().find((each) => each.id === terminal.id) ?? { ...terminal, exited: attached?.exited ?? false, exitCode: attached?.exitCode ?? null }
  }

  // The end of what an agent's command printed, as plain text, and whether it still runs.
  async read(conversationId: string, id: string, tail = DEFAULT_TAIL): Promise<TerminalOutput> {
    const row = this.agentTerminal(conversationId, id)
    const attached = await this.daemon.request('attach', { sessionId: row.sessionId }).catch(() => null)
    const output = plainOutput(attached?.buffer ?? '').replace(/\n+$/, '')
    const exited = row.exited === 1 || attached?.exited === true
    return {
      id,
      command: row.command ?? row.title,
      output: output.length > tail ? output.slice(-tail) : output,
      truncated: output.length > tail || (attached?.bufferStart ?? 0) > 0,
      running: !exited && attached !== null,
      exitCode: row.exitCode ?? attached?.exitCode ?? null
    }
  }

  // The first web address a terminal printed, from what it printed rather than from its screen: the screen
  // wraps a long one at the terminal's width (and a Windows terminal need not say it did), what was written
  // does not. Null where it has printed none, or the terminal is gone.
  async firstWebAddress(id: string): Promise<string | null> {
    const row = this.rows().find((each) => each.id === id)
    if (!row) return null
    const attached = await this.daemon.request('attach', { sessionId: row.sessionId }).catch(() => null)
    return webAddressIn(attached?.buffer ?? '')
  }

  // Closing is scoped too: an agent cannot remove another conversation's tab, even once it ended.
  async stop(conversationId: string, id: string, close = false): Promise<void> {
    const row = this.agentTerminal(conversationId, id)
    if (row.exited !== 1) await this.stopSession(row.sessionId)
    if (close) {
      const current = this.rows().find((terminal) => terminal.id === id)
      if (current) this.closeTab(current)
      await this.daemon.request('release', { sessionId: row.sessionId }).catch(() => {})
    }
  }

  private stopSession(sessionId: string): Promise<void> {
    let stopping = this.stopping.get(sessionId)
    if (!stopping) {
      stopping = this.daemon.request('kill', { sessionId }).then(() => {}, (error: unknown) => {
        this.stopping.delete(sessionId)
        if (error instanceof Error && error.message === 'session-not-found') this.handleExit(sessionId)
        else throw error
      })
      this.stopping.set(sessionId, stopping)
    }
    return stopping
  }

  private waitForConfirmedExit(sessionId: string): Promise<void> {
    let confirming = this.confirming.get(sessionId)
    if (!confirming) {
      let timer: ReturnType<typeof setTimeout>
      let settled = false
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Rejection('squad-terminal-stopping', '成员命令尚未停止，团队已暂停')), 5000)
      })
      const poll = async () => {
        while (!settled) {
          const row = this.rows().find((terminal) => terminal.sessionId === sessionId)
          if (row?.exited === 1) return
          const attached = await this.daemon.request('attach', { sessionId }).catch((error: unknown) => {
            if (error instanceof Error && error.message === 'session-not-found') return null
            throw error
          })
          if (settled) return
          if (!attached || attached.exited) {
            this.handleExit(sessionId, attached?.exitCode ?? null)
            return
          }
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      }
      confirming = Promise.race([poll(), timeout]).finally(() => {
        settled = true
        clearTimeout(timer)
        this.confirming.delete(sessionId)
        this.stopping.delete(sessionId)
      })
      this.confirming.set(sessionId, confirming)
    }
    return confirming
  }

  async stopForConversation(conversationId: string): Promise<void> {
    while (true) {
      const spawning = this.spawning.get(conversationId)
      if (spawning?.size) await Promise.allSettled(spawning)
      const live = new Set(this.rows().flatMap((row) => row.conversationId === conversationId && row.exited !== 1 ? [row.sessionId] : []))
      for (const [sessionId, owner] of this.closedCommands) if (owner === conversationId) live.add(sessionId)
      if (!live.size && !this.spawning.has(conversationId)) return
      await Promise.all([...live].map(async (sessionId) => {
        await this.stopSession(sessionId)
        await this.waitForConfirmedExit(sessionId)
      }))
    }
  }

  // A deleted conversation's commands stop, and their tabs go once stopped: nothing is left to read
  // them for. One that will not stop keeps its tab, so a process still running is never hidden.
  async closeForConversation(conversationId: string): Promise<void> {
    try {
      await this.stopForConversation(conversationId)
    } finally {
      for (const row of this.rows()) {
        if (row.conversationId !== conversationId || row.exited !== 1) continue
        this.remove(row.sessionId)
        await this.daemon.request('release', { sessionId: row.sessionId }).catch(() => {})
      }
    }
  }

  // Ends the shell; its row goes at once rather than waiting for the exit event. An agent's
  // command that already ended leaves its output with the daemon until now.
  async kill(id: string): Promise<void> {
    const terminal = this.rows().find((each) => each.id === id)
    if (!terminal) return
    if (terminal.exited === 1) await this.beforeCloseUpgrade?.()
    this.closeTab(terminal)
    if (terminal.exited === 1) await this.daemon.request('release', { sessionId: terminal.sessionId }).catch(() => {})
    else await this.stopSession(terminal.sessionId).catch(() => {})
  }

  private closeTab(row: Row): void {
    if (row.conversationId && row.exited !== 1) this.closedCommands.set(row.sessionId, row.conversationId)
    this.remove(row.sessionId)
  }

  // Interactive shells close on exit; finite commands keep their output and exit code.
  handleExit(sessionId: string, exitCode: number | null = null): void {
    this.closedCommands.delete(sessionId)
    this.stopping.delete(sessionId)
    const row = this.rows().find((each) => each.sessionId === sessionId)
    if (!row) return
    if (row.command === null) return this.remove(sessionId)
    if (row.purpose === QUIET && !this.quiet.has(sessionId)) return void this.forget(sessionId).catch(() => {})
    if (row.exited === 1) return
    this.db.prepare('UPDATE terminals SET exited = 1, exit_code = ? WHERE session_id = ?').run(exitCode, sessionId)
    if (row.purpose !== QUIET) this.changed()
    this.settle(sessionId, exitCode)
  }

  // Finished commands stay while the daemon still holds their output.
  reconcile(sessions: readonly SessionInfo[]): void {
    const known = new Map(sessions.map((session) => [session.sessionId, session]))
    for (const row of this.rows()) {
      const session = known.get(row.sessionId)
      // Left behind by a core that stopped: nobody waits on it any more.
      if (session && row.purpose === QUIET && !this.quiet.has(row.sessionId)) { void this.forget(row.sessionId).catch(() => {}); continue }
      if (!session || (session.exited && row.command === null)) this.remove(row.sessionId)
      else if (session.exited && row.exited === 0) this.handleExit(row.sessionId, session.exitCode)
    }
  }

  private remove(sessionId: string): void {
    if (this.db.prepare('DELETE FROM terminals WHERE session_id = ?').run(sessionId).changes > 0) this.changed()
    this.settle(sessionId, null)
  }

  private changed(): void {
    this.emit(this.list())
  }
}
