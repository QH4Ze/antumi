import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { AGENT_KINDS, agentCliOwner, agentsUsingCli, AgentCliStatus, initialAgentCliStatus, isAgentKind, type AgentKind, type AgentCliUpgrade, Environment } from '@antumi/protocol'
import type { SessionInfo } from '@antumi/protocol/node'
import { agentCliAccess } from './agent-cli-access'
import { cliCommandText, compareCliVersions, latestCliVersion, resolveCliTarget, type CliTarget } from './agent-cli-target'
import type { SessionHost } from './daemon-client'
import type { EnvironmentService } from './environment-check'
import type { TerminalService } from './terminal-service'
import { Rejection } from './rejection'

const Operation = z.object({
  status: AgentCliStatus,
  id: z.string().uuid(),
  before: z.string().nullable(),
  target: z.string().nullable(),
  command: z.string(),
  sessionId: z.string().nullable(),
  environment: Environment
})
type Operation = z.infer<typeof Operation>
type Dependencies = {
  environment: Pick<EnvironmentService, 'check'>
  daemon: SessionHost
  terminals: Pick<TerminalService, 'upgradeCli' | 'adoptUpgrade' | 'list'>
  changed(status: AgentCliStatus): void
  invalidate(agent: AgentKind): void | Promise<void>
  resolve?: typeof resolveCliTarget
  latest?: typeof latestCliVersion
  now?: () => number
}

export class AgentCliMaintenance {
  private readonly db: DatabaseSync
  // Key maintenance by installation. Keep the initiating agent for its proxy, terminal and RPC replies.
  private readonly statuses = new Map<AgentKind, AgentCliStatus>()
  private readonly targets = new Map<AgentKind, CliTarget>()
  private readonly checks = new Map<AgentKind, Promise<AgentCliStatus>>()
  private readonly operations = new Map<AgentKind, Operation>()
  private readonly releases = new Map<AgentKind, () => void>()
  private readonly finishing = new Set<AgentKind>()
  private pendingOwner: AgentKind | null = null
  private readonly cancelled = new Set<AgentKind>()
  private pending: Promise<AgentCliUpgrade> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private readonly now: () => number

  constructor(file: string, private readonly deps: Dependencies) {
    this.db = new DatabaseSync(file)
    this.now = deps.now ?? Date.now
    for (const row of this.db.prepare('SELECT data FROM agent_cli_operations').all()) {
      if (typeof row.data !== 'string') continue
      try {
        const operation = Operation.parse(JSON.parse(row.data))
        // Older cores could leave a result for each agent. A live upgrade takes precedence.
        const { status } = operation
        const owner = agentCliOwner(status.agent)
        if (this.operations.has(owner)) continue
        if (status.phase === 'starting' || status.phase === 'running') {
          this.releases.set(owner, agentCliAccess.reserve(owner))
          this.operations.set(owner, operation)
        } else if ((this.statuses.get(owner)?.checkedAt ?? -1) > (status.checkedAt ?? -1)) continue
        this.statuses.set(owner, status)
      } catch { /* A malformed historic result must not prevent core from starting. */ }
    }
    this.syncTimer()
  }

  private syncTimer(): void {
    if (this.operations.size > 0) {
      if (!this.timer) {
        this.timer = setInterval(() => { void this.reconcile().catch(() => {}) }, 1000)
        this.timer.unref()
      }
    } else if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  close(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    for (const release of this.releases.values()) release()
    this.db.close()
  }

  private status(agent: AgentKind): AgentCliStatus {
    const status = this.statuses.get(agentCliOwner(agent))
    return status ? { ...status, agent } : initialAgentCliStatus(agent)
  }
  private update(agent: AgentKind, fields: Partial<AgentCliStatus>): AgentCliStatus {
    const owner = agentCliOwner(agent)
    const previous = this.status(agent)
    const status = { ...previous, ...fields, revision: previous.revision + 1 }
    this.statuses.set(owner, status)
    const operation = this.operations.get(owner)
    if (operation) { operation.status = status; this.save(operation) }
    for (const kind of agentsUsingCli(agent)) this.deps.changed({ ...status, agent: kind })
    return status
  }
  private save(operation: Operation): void {
    this.db.prepare('INSERT INTO agent_cli_operations (agent, data) VALUES (?, ?) ON CONFLICT(agent) DO UPDATE SET data = excluded.data')
      .run(operation.status.agent, JSON.stringify(operation))
  }

  async list(agent?: AgentKind, refresh = false): Promise<AgentCliStatus[]> {
    await this.reconcile()
    const kinds = agent ? [agent] : AGENT_KINDS
    await Promise.all(kinds.map((kind) => this.check(kind, refresh)))
    return kinds.map((kind) => this.status(kind))
  }

  async refreshInstalled(environment: Environment): Promise<void> {
    await Promise.all(environment.checks.map(async ({ tool, status, path }) => {
      if (status !== 'ok' || !path || !isAgentKind(tool)) return
      await this.checks.get(agentCliOwner(tool))
      if (this.status(tool).availability === 'missing') await this.check(tool, true, environment)
    }))
  }

  private check(agent: AgentKind, refresh: boolean, detected?: Environment): Promise<AgentCliStatus> {
    const owner = agentCliOwner(agent)
    if (this.operations.has(owner) || this.pendingOwner === owner) return Promise.resolve(this.status(agent))
    const pending = this.checks.get(owner)
    if (pending) return pending
    const status = this.status(agent)
    const ttl = status.error || status.availability === 'unknown' ? 5 * 60_000 : 60 * 60_000
    if (!refresh && status.checkedAt !== null && this.now() - status.checkedAt < ttl) return Promise.resolve(status)
    const promise = (async () => {
      this.update(agent, { phase: 'checking', error: null, blockers: [] })
      try {
        const environment = detected ?? await this.deps.environment.check(refresh)
        const target = await agentCliAccess.use(agent, () => (this.deps.resolve ?? resolveCliTarget)(agent, environment))
        if (!target) return this.update(agent, { ...initialAgentCliStatus(agent), availability: 'missing', checkedAt: this.now() })
        this.targets.set(owner, target)
        let latest: string | null = null
        let error: string | null = null
        try { latest = await (this.deps.latest ?? latestCliVersion)(target) } catch { error = 'agent-cli-network' }
        let supported = false
        try { supported = (await this.deps.daemon.request('info', {})).features?.includes('agent-cli-maintenance') ?? false; if (!supported) error ??= 'agent-cli-daemon-outdated' } catch { error ??= 'daemon-unavailable' }
        const comparison = latest && target.version ? compareCliVersions(target.version, latest) : null
        return this.update(agent, {
          currentVersion: target.version, latestVersion: latest, path: target.path, channel: target.channel,
          canUpgrade: supported && target.command !== null && target.version !== null,
          availability: comparison !== null ? comparison < 0 ? 'available' : 'current' : target.channel === 'native' || target.channel === 'desktop' ? 'managed' : 'unknown',
          phase: 'idle', error, checkedAt: this.now(), upgradeCommand: target.command ? cliCommandText(target.command) : target.manual ?? null,
          compatibility: compatibility(target, latest)
        })
      } catch (error) {
        return this.update(agent, { phase: 'error', error: reason(error), checkedAt: this.now() })
      }
    })().finally(() => this.checks.delete(owner))
    this.checks.set(owner, promise)
    return promise
  }

  upgrade(agent: AgentKind): Promise<AgentCliUpgrade> {
    const owner = agentCliOwner(agent)
    if (this.pending) return this.pendingOwner === owner
      ? this.pending.then(({ status, terminal }) => ({ status: { ...status, agent }, terminal }))
      : Promise.resolve({ status: { ...this.status(agent), error: 'agent-cli-maintenance-running' }, terminal: null })
    const operation = this.operations.get(owner)
    if (operation) return Promise.resolve({ status: this.status(agent), terminal: this.deps.terminals.list().find((each) => each.id === operation.id) ?? null })
    this.pendingOwner = owner
    this.cancelled.delete(owner)
    this.pending = this.start(agent).finally(() => { this.pending = null; this.pendingOwner = null })
    return this.pending
  }

  private async start(agent: AgentKind): Promise<AgentCliUpgrade> {
    const owner = agentCliOwner(agent)
    let release: (() => void) | undefined
    try {
      await this.checks.get(owner)
      if (!(await this.deps.daemon.request('info', {})).features?.includes('agent-cli-maintenance')) throw new Rejection('agent-cli-daemon-outdated')
      const environment = await this.deps.environment.check(true)
      release = agentCliAccess.reserve(agent)
      const { sessions } = await this.deps.daemon.request('list', {})
      const blockers = sessions.filter((session) => !session.exited && (session.agent ? agentCliOwner(session.agent) === owner : session.io === 'pipe'))
      if (blockers.length) {
        this.update(agent, { blockers: blockers.map((session) => session.sessionId) })
        throw new Rejection('agent-cli-active')
      }
      const operation: Operation = {
        id: randomUUID(), before: null, target: null, command: '', sessionId: null, environment,
        status: { ...this.status(agent), phase: 'starting', terminalId: null, error: null, blockers: [] }
      }
      this.operations.set(owner, operation)
      this.syncTimer()
      this.releases.set(owner, release)
      release = undefined
      this.update(agent, operation.status)
      const target = await (this.deps.resolve ?? resolveCliTarget)(agent, environment)
      const checked = this.targets.get(owner)
      if (checked && checked.identity !== target?.identity) throw new Rejection('agent-cli-target-changed')
      if (!target?.command || !target.version) throw new Rejection('agent-cli-source-unknown')
      this.targets.set(owner, target)
      const latest = await (this.deps.latest ?? latestCliVersion)(target).catch(() => null)
      if (target.latestUrl && !latest) throw new Rejection('agent-cli-network')
      const current = latest ? compareCliVersions(target.version, latest) : null
      if (current !== null && current >= 0) {
        const status = this.update(agent, { phase: 'unchanged', currentVersion: target.version, latestVersion: latest, availability: 'current', error: 'agent-cli-version-unchanged' })
        this.release(owner)
        return { status, terminal: null }
      }
      if (this.cancelled.has(owner)) throw new Rejection('agent-cli-cancelled')
      operation.before = target.version
      operation.target = latest
      operation.command = [target.command.command, ...target.command.args].join(' ')
      this.update(agent, { currentVersion: target.version, latestVersion: latest, path: target.path, channel: target.channel })
      const terminal = await this.deps.terminals.upgradeCli(agent, operation.id, target.command)
      operation.sessionId = terminal.sessionId
      if (this.cancelled.has(owner)) await this.deps.daemon.request('kill', { sessionId: terminal.sessionId })
      const status = this.update(agent, { phase: 'running', terminalId: terminal.id })
      return { status, terminal }
    } catch (error) {
      release?.()
      // A disconnected reply does not prove spawn failed: recover by operation id on reconnect.
      if (this.operations.has(owner) && reason(error) === 'daemon-unavailable') {
        return { status: this.update(agent, { error: 'daemon-unavailable' }), terminal: null }
      }
      const status = this.update(agent, { phase: reason(error) === 'agent-cli-cancelled' ? 'cancelled' : 'error', error: reason(error) })
      this.release(owner)
      return { status, terminal: null }
    }
  }

  async cancel(agent: AgentKind): Promise<AgentCliStatus> {
    const owner = agentCliOwner(agent)
    this.cancelled.add(owner)
    const operation = this.operations.get(owner)
    if (operation?.sessionId) await this.deps.daemon.request('kill', { sessionId: operation.sessionId })
    await this.reconcile()
    return this.status(agent)
  }

  async reconcile(known?: readonly SessionInfo[]): Promise<void> {
    if (!this.operations.size || this.pending) return
    const sessions = known ?? (await this.deps.daemon.request('list', {})).sessions
    await Promise.all([...this.operations].map(async ([owner, operation]) => {
      const { agent } = operation.status
      if (this.finishing.has(owner)) return
      const session = sessions.find((each) => each.upgradeId === operation.id)
      if (!session) {
        this.update(agent, { phase: 'error', error: 'agent-cli-interrupted' })
        this.release(owner)
        return
      }
      this.finishing.add(owner)
      try {
        operation.sessionId = session.sessionId
        // Rebuild a tab if core died between daemon spawn and terminal persistence. A deliberately
        // closed tab stays closed; the operation still follows the daemon until its actual exit.
        if (!operation.status.terminalId) {
          await this.deps.terminals.adoptUpgrade(agent, operation.id, session.sessionId, operation.command)
          this.update(agent, { terminalId: operation.id, phase: 'running', error: null })
        }
        if (!session.exited) return
        const after = await (this.deps.resolve ?? resolveCliTarget)(agent, operation.environment).catch(() => null)
        const comparison = after?.version && operation.before ? compareCliVersions(after.version, operation.before) : null
        const reached = after?.version && operation.target ? compareCliVersions(after.version, operation.target) : null
        let phase: AgentCliStatus['phase'] = 'error'
        let error: string | null = null
        if (session.stopReason) { phase = session.stopReason === 'cancelled' ? 'cancelled' : 'error'; error = session.stopReason === 'cancelled' ? 'agent-cli-cancelled' : 'agent-cli-timed-out' }
        else if (session.exitCode !== 0) error = 'agent-cli-command-failed'
        else if (!after?.version || comparison === null) error = 'agent-cli-version-unverified'
        else if (comparison > 0 && (!operation.target || (reached !== null && reached >= 0))) phase = 'succeeded'
        else if (comparison === 0) { phase = 'unchanged'; error = 'agent-cli-version-unchanged' }
        else error = 'agent-cli-target-not-reached'
        if (after) this.targets.set(owner, after)
        this.update(agent, {
          currentVersion: after?.version ?? null, phase, error, checkedAt: this.now(), availability: phase === 'succeeded' && operation.target ? 'current' : this.status(agent).availability,
          ...(after ? { upgradeCommand: after.command ? cliCommandText(after.command) : after.manual ?? null, compatibility: compatibility(after, this.status(agent).latestVersion) } : {})
        })
        this.release(owner)
        await Promise.all(agentsUsingCli(agent).map((kind) => this.deps.invalidate(kind)))
        await this.deps.environment.check(true).catch(() => {})
      } finally { this.finishing.delete(owner) }
    }))
  }

  private release(owner: AgentKind): void {
    this.operations.delete(owner)
    this.syncTimer()
    this.releases.get(owner)?.()
    this.releases.delete(owner)
  }
}
// A release Antumi has not been checked with is said, never refused: the user may need it.
function compatibility(target: CliTarget, latest: string | null): AgentCliStatus['compatibility'] {
  const checked = target.checkedVersion
  if (!checked) return null
  const newer = (version: string | null) => version !== null && (compareCliVersions(version, checked) ?? 0) > 0
  const which = newer(target.version) ? 'current' : newer(latest) ? 'latest' : null
  return which && { checkedVersion: checked, newer: which, rollbackCommand: target.rollback ? cliCommandText(target.rollback) : null }
}
function reason(error: unknown): string {
  return error instanceof Rejection ? error.reason : error instanceof Error && /^agent-cli-/.test(error.message) ? error.message : 'agent-cli-command-failed'
}
