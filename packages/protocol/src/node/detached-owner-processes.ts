import { execFile } from 'node:child_process'
import { basename } from 'node:path'
import { promisify } from 'node:util'
import { parseProcessOwner, PROCESS_OWNER_ENV } from '../ports'

const execute = promisify(execFile)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// The appId in electron-builder.yml.
const APP_BUNDLE_ID = 'dev.antumi.desktop'

export type DetachedOwnerProcess = {
  pid: number
  startedAt: string
  command: string
  owner: string
}

export type MacProcessRow = {
  pid: number
  parentPid: number
  startedAt: string
  command: string
}

export type DetachedOwnerController = {
  list: (excludedRoots?: readonly number[]) => Promise<DetachedOwnerProcess[]>
  stop: (confirmed: readonly DetachedOwnerProcess[], excludedRoots?: readonly number[]) => Promise<DetachedOwnerProcess[]>
}

export function detachedProcessBlockerId(proc: Pick<DetachedOwnerProcess, 'pid' | 'startedAt'>): string {
  return `detached:${proc.pid}:${proc.startedAt}`
}

export function parseMacProcessTable(text: string): MacProcessRow[] {
  const rows: MacProcessRow[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(\S.*?)\s*$/.exec(line)
    if (!match?.[1] || !match[2] || !match[3] || !match[4]) continue
    const pid = Number(match[1])
    const parentPid = Number(match[2])
    if (!Number.isInteger(pid) || pid <= 0 || !Number.isInteger(parentPid) || parentPid < 0) continue
    rows.push({ pid, parentPid, startedAt: match[3].trim(), command: match[4] })
  }
  return rows
}

export function parseMacArgsTable(text: string): Map<number, string> {
  const argsByPid = new Map<number, string>()
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!match?.[1] || match[2] === undefined) continue
    const pid = Number(match[1])
    if (Number.isInteger(pid) && pid > 0) argsByPid.set(pid, match[2].trim())
  }
  return argsByPid
}

// `ps -E -ww -x -o pid=,command=` prints argv followed by the process environment on the same line.
// Stripping the matching `args` prefix from `ps -ww -x -o pid=,args=` ensures command arguments
// mentioning `ANTUMI_OWNER=...` are never mistaken for an inherited environment variable.
// An app opened from a session (`open -a "Google Chrome"`) inherits ANTUMI_OWNER too, but macOS holds
// it, not Antumi, responsible for its folder access, and LaunchServices gives it and what it starts
// its own bundle id: those are not in an update's way, and never Antumi's to stop.
export function parseMacEnvOwners(envText: string, argsByPid: ReadonlyMap<number, string>): Map<number, string> {
  const owners = new Map<number, string>()
  const variable = new RegExp(`(?:^|\\s)${PROCESS_OWNER_ENV}=(\\S*)`, 'g')
  const bundleVariable = /(?:^|\s)__CFBundleIdentifier=(\S+)/g
  for (const line of envText.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (!match?.[1] || match[2] === undefined) continue
    const pid = Number(match[1])
    const args = argsByPid.get(pid)
    if (!args) continue
    const full = match[2].trim()
    if (!full.startsWith(args)) continue
    const envTail = full.slice(args.length)
    if (envTail.length === 0 || !/^\s/.test(envTail)) continue
    const bundleId = [...envTail.matchAll(bundleVariable)].at(-1)?.[1]
    if (bundleId && bundleId !== APP_BUNDLE_ID) continue
    const value = [...envTail.matchAll(variable)].at(-1)?.[1]
    if (value && parseProcessOwner(value)) owners.set(pid, value)
  }
  return owners
}

function startedAfter(parent: MacProcessRow, child: MacProcessRow): boolean {
  const parentMs = Date.parse(parent.startedAt)
  const childMs = Date.parse(child.startedAt)
  return !Number.isNaN(parentMs) && !Number.isNaN(childMs) && parentMs > childMs
}

function ancestorsOf(pid: number, byPid: ReadonlyMap<number, MacProcessRow>): Set<number> {
  const chain = new Set<number>()
  let current = byPid.get(pid)
  while (current && !chain.has(current.pid)) {
    chain.add(current.pid)
    const parent = byPid.get(current.parentPid)
    current = parent && !startedAfter(parent, current) ? parent : undefined
  }
  if (pid > 0) chain.add(pid)
  return chain
}

type Exclusion = { ancestors: Set<number>; subtrees: Set<number> }

// Exclude this process's own ancestors by PID (never signalling parents) without hiding sibling
// subtrees, while excluding the entire subtrees of selfPid, daemon, and core.
function buildExclusion(byPid: ReadonlyMap<number, MacProcessRow>, excludedRoots: readonly number[], selfPid: number): Exclusion {
  const ancestors = ancestorsOf(selfPid, byPid)
  const subtrees = new Set<number>()
  if (Number.isInteger(selfPid) && selfPid > 0) subtrees.add(selfPid)
  for (const pid of excludedRoots) {
    if (Number.isInteger(pid) && pid > 0) subtrees.add(pid)
  }
  return { ancestors, subtrees }
}

function hasAncestor(proc: MacProcessRow, targets: ReadonlySet<number>, byPid: ReadonlyMap<number, MacProcessRow>): boolean {
  let current: MacProcessRow | undefined = proc
  const visited = new Set<number>()
  while (current && !visited.has(current.pid)) {
    visited.add(current.pid)
    if (targets.has(current.pid)) return true
    const parent = byPid.get(current.parentPid)
    current = parent && !startedAfter(parent, current) ? parent : undefined
  }
  return false
}

function hasStrictAncestor(proc: MacProcessRow, targets: ReadonlySet<number>, byPid: ReadonlyMap<number, MacProcessRow>): boolean {
  const parent = byPid.get(proc.parentPid)
  if (!parent || startedAfter(parent, proc)) return false
  return hasAncestor(parent, targets, byPid)
}

function isExcluded(proc: MacProcessRow, exclusion: Exclusion, byPid: ReadonlyMap<number, MacProcessRow>): boolean {
  return exclusion.ancestors.has(proc.pid) || hasAncestor(proc, exclusion.subtrees, byPid)
}

function depthUnder(proc: MacProcessRow, roots: ReadonlySet<number>, byPid: ReadonlyMap<number, MacProcessRow>): number | null {
  let current: MacProcessRow | undefined = proc
  const visited = new Set<number>()
  let depth = 0
  while (current && !visited.has(current.pid)) {
    visited.add(current.pid)
    if (roots.has(current.pid)) return depth
    const parent = byPid.get(current.parentPid)
    current = parent && !startedAfter(parent, current) ? parent : undefined
    depth += 1
  }
  return null
}

function commandName(command: string): string {
  const trimmed = command.trim()
  return basename(trimmed) || trimmed
}

// Detached background processes owned by Antumi (`ANTUMI_OWNER`) that are no longer under the
// running daemon/core/self process trees. Returns only top-level roots of each detached subtree
// (even across SIP-protected intermediary shells whose env is hidden by macOS `ps -E`) so a single
// background worker with helper children appears once in the confirmation prompt.
export function selectDetachedOwnerRoots(
  table: readonly MacProcessRow[],
  owners: ReadonlyMap<number, string>,
  excludedRoots: readonly number[] = [],
  selfPid: number = process.pid
): DetachedOwnerProcess[] {
  const byPid = new Map(table.map((row) => [row.pid, row]))
  const exclusion = buildExclusion(byPid, excludedRoots, selfPid)
  const owned = new Set<number>()
  for (const row of table) {
    if (!owners.has(row.pid)) continue
    if (isExcluded(row, exclusion, byPid)) continue
    owned.add(row.pid)
  }
  const roots: DetachedOwnerProcess[] = []
  for (const pid of owned) {
    const row = byPid.get(pid)
    const owner = owners.get(pid)
    if (!row || !owner) continue
    if (hasStrictAncestor(row, owned, byPid)) continue
    roots.push({ pid: row.pid, startedAt: row.startedAt, command: commandName(row.command), owner })
  }
  return roots.sort((a, b) => a.pid - b.pid)
}

// Re-verifies confirmed detached roots by (pid, startedAt, owner) against the live process table
// so PID reuse can never be signalled, and includes owned descendants (deepest first) so stopping
// a detached parent does not leave orphaned children behind.
export function collectStopTargets(
  table: readonly MacProcessRow[],
  owners: ReadonlyMap<number, string>,
  confirmedRoots: readonly DetachedOwnerProcess[],
  excludedRoots: readonly number[] = [],
  selfPid: number = process.pid
): MacProcessRow[] {
  const byPid = new Map(table.map((row) => [row.pid, row]))
  const exclusion = buildExclusion(byPid, excludedRoots, selfPid)
  const verifiedRoots = new Set<number>()
  for (const confirmed of confirmedRoots) {
    const live = byPid.get(confirmed.pid)
    if (!live || live.startedAt !== confirmed.startedAt) continue
    if (owners.get(live.pid) !== confirmed.owner) continue
    if (isExcluded(live, exclusion, byPid)) continue
    verifiedRoots.add(live.pid)
  }
  if (verifiedRoots.size === 0) return []
  const targets: { row: MacProcessRow; depth: number }[] = []
  for (const row of table) {
    if (!owners.has(row.pid) || isExcluded(row, exclusion, byPid)) continue
    const depth = depthUnder(row, verifiedRoots, byPid)
    if (depth !== null) targets.push({ row, depth })
  }
  return targets.sort((a, b) => b.depth - a.depth || a.row.pid - b.row.pid).map(({ row }) => row)
}

async function runPs(args: string[]): Promise<string> {
  const result = await execute('/bin/ps', args, {
    encoding: 'utf8',
    timeout: 5000,
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, LC_ALL: 'C' }
  })
  return result.stdout
}

async function readMacSnapshot(): Promise<{ table: MacProcessRow[]; owners: Map<number, string> }> {
  const [tableOut, argsOut, envOut] = await Promise.all([
    runPs(['-x', '-o', 'pid=,ppid=,lstart=,comm=']),
    runPs(['-ww', '-x', '-o', 'pid=,args=']),
    runPs(['-E', '-ww', '-x', '-o', 'pid=,command='])
  ])
  const table = parseMacProcessTable(tableOut)
  const owners = parseMacEnvOwners(envOut, parseMacArgsTable(argsOut))
  return { table, owners }
}

function signalPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  } catch {
    // Process may have exited between scanning and signalling.
  }
}

function trackTargets(
  tracked: Map<string, DetachedOwnerProcess>,
  targets: readonly MacProcessRow[],
  owners: ReadonlyMap<number, string>
): void {
  for (const row of targets) {
    const owner = owners.get(row.pid)
    if (!owner) continue
    const entry: DetachedOwnerProcess = {
      pid: row.pid,
      startedAt: row.startedAt,
      command: commandName(row.command),
      owner
    }
    tracked.set(detachedProcessBlockerId(entry), entry)
  }
}

export function macDetachedOwnerController(selfPid: number = process.pid): DetachedOwnerController {
  return {
    async list(excludedRoots: readonly number[] = []): Promise<DetachedOwnerProcess[]> {
      if (process.platform !== 'darwin') return []
      const { table, owners } = await readMacSnapshot()
      return selectDetachedOwnerRoots(table, owners, excludedRoots, selfPid)
    },
    async stop(confirmed: readonly DetachedOwnerProcess[], excludedRoots: readonly number[] = []): Promise<DetachedOwnerProcess[]> {
      if (process.platform !== 'darwin' || confirmed.length === 0) return []
      // Track confirmed roots plus any verified ANTUMI_OWNER descendants discovered before their
      // parent exits, so a child reparented to PID 1 after the parent handles SIGTERM is still
      // waited on, escalated to SIGKILL if needed, or reported as a survivor.
      const tracked = new Map<string, DetachedOwnerProcess>(
        confirmed.map((proc) => [detachedProcessBlockerId(proc), proc])
      )
      for (const [signal, waitMs] of [['SIGTERM', 5_000], ['SIGKILL', 2_000]] as const) {
        const snapshot = await readMacSnapshot()
        const targets = collectStopTargets(snapshot.table, snapshot.owners, [...tracked.values()], excludedRoots, selfPid)
        trackTargets(tracked, targets, snapshot.owners)
        if (targets.length === 0) return []
        for (const target of targets) signalPid(target.pid, signal)
        const deadline = Date.now() + waitMs
        while (Date.now() < deadline) {
          await sleep(200)
          const current = await readMacSnapshot()
          const remaining = collectStopTargets(current.table, current.owners, [...tracked.values()], excludedRoots, selfPid)
          trackTargets(tracked, remaining, current.owners)
          if (remaining.length === 0) return []
        }
      }
      const remaining = await readMacSnapshot()
      const liveTargets = collectStopTargets(remaining.table, remaining.owners, [...tracked.values()], excludedRoots, selfPid)
      trackTargets(tracked, liveTargets, remaining.owners)
      return selectDetachedOwnerRoots(remaining.table, remaining.owners, excludedRoots, selfPid)
        .filter((proc) => tracked.has(detachedProcessBlockerId(proc)))
    }
  }
}
