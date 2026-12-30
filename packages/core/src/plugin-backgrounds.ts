import { MAX_PLUGIN_BACKGROUNDS, type PluginBackgroundState } from '@antumi/protocol'
import { PluginCallEnded } from './plugin-process-slots'

// How long after it ended by itself it starts again, by how many times in a row it has.
const RESTART_MS = [1000, 5000, 30_000, 120_000]
export const MAX_BACKGROUND_FAILURES = 5
// One that stayed up this long had started well: what ends it then is a first failure again.
const SETTLED_MS = 5 * 60_000
const MAX_ERROR = 500

// runtime: what tells one loaded version of the plugin from the next (its PluginProcess).
export type PluginBackgroundTarget = { id: string; runtime: object }
export type PluginBackgroundsDeps = {
  // The plugins that are to have one now, in the order they were installed.
  targets(): PluginBackgroundTarget[]
  // Runs it. Settles once its process is gone; rejects with PluginCallEnded cancelled when that was
  // asked for, by signal or by the plugin being stopped.
  run(id: string, signal: AbortSignal): Promise<unknown>
  // What a client is told of one changed.
  changed(): void
  limit?: number
  restartMs?: readonly number[]
  now?: () => number
}

type Entry = {
  runtime: object
  shown: PluginBackgroundState
  // The process now running, or on its way out.
  live?: { stop: AbortController; ended: Promise<void> }
  failures: number
  timer?: ReturnType<typeof setTimeout>
}

// Keeps the processes of plugins that declare contributes.background: one for each while the plugin
// is on, up to a limit over all of them, started again when it ends by itself. What it listens to
// is the plugin's own; nothing here knows of ports or files.
export class PluginBackgrounds {
  private readonly entries = new Map<string, Entry>()
  private readonly limit: number
  private readonly restartMs: readonly number[]
  private readonly now: () => number
  private on = false

  constructor(private readonly deps: PluginBackgroundsDeps) {
    this.limit = deps.limit ?? MAX_PLUGIN_BACKGROUNDS
    this.restartMs = deps.restartMs ?? RESTART_MS
    this.now = deps.now ?? Date.now
  }

  // Not while core still loads: these cost it a process each.
  start(): void {
    this.on = true
    this.sync()
  }

  state(id: string): PluginBackgroundState | null { return this.entries.get(id)?.shown ?? null }

  // The plugins, their versions or their settings changed: ends what is no longer to run, starts what is.
  sync(): void {
    if (!this.on) return
    const targets = this.deps.targets()
    let changed = false
    for (const [id, entry] of this.entries) {
      const target = targets.find((each) => each.id === id)
      if (target?.runtime === entry.runtime) continue
      clearTimeout(entry.timer)
      entry.timer = undefined
      // Its place is kept until the process is gone, so the next never meets it on its port.
      if (entry.live) entry.live.stop.abort()
      else {
        if (target && entry.shown.state === 'restarting') this.renew(entry, target)
        else this.entries.delete(id)
        changed = true
      }
    }
    for (const { id, runtime } of targets) {
      const known = this.entries.get(id)
      if (known && known.shown.state !== 'waiting') continue
      const entry = known ?? { runtime, failures: 0, shown: { state: 'waiting', at: this.now() } }
      this.entries.set(id, entry)
      if (this.taken() < this.limit) this.launch(id, entry)
      else if (known) continue
      changed = true
    }
    if (changed) this.deps.changed()
  }

  // Forgives what failed and starts it afresh: the user asked, or changed its settings.
  restart(id: string): void {
    const entry = this.entries.get(id)
    if (!entry) { this.sync(); return }
    clearTimeout(entry.timer)
    entry.timer = undefined
    entry.failures = 0
    if (entry.live) entry.live.stop.abort()
    else this.release(id, entry)
  }

  async close(): Promise<void> {
    this.on = false
    const live = [...this.entries.values()].flatMap((entry) => {
      clearTimeout(entry.timer)
      entry.live?.stop.abort()
      return entry.live ? [entry.live.ended] : []
    })
    await Promise.all(live)
  }

  // A paused one gives its place to one that waits.
  private taken(): number {
    return [...this.entries.values()].filter(({ shown }) => shown.state === 'running' || shown.state === 'restarting').length
  }

  // Its process is gone, or it had none. One still to run goes on in its own place; without one
  // (paused) it waits its turn like any other.
  private release(id: string, entry: Entry): void {
    const target = this.deps.targets().find((each) => each.id === id)
    if (target && entry.shown.state !== 'paused' && entry.shown.state !== 'waiting') this.renew(entry, target)
    else this.entries.delete(id)
    this.deps.changed()
    this.sync()
  }

  // From the start again, on the version that is loaded now.
  private renew(entry: Entry, { id, runtime }: PluginBackgroundTarget): void {
    entry.runtime = runtime
    entry.failures = 0
    this.launch(id, entry)
  }

  private launch(id: string, entry: Entry): void {
    const stop = new AbortController()
    const at = this.now()
    entry.timer = undefined
    entry.shown = { state: 'running', at }
    const ended = this.deps.run(id, stop.signal).then(
      () => '后台进程自己结束了',
      (error: unknown) => stop.signal.aborted || (error instanceof PluginCallEnded && error.outcome === 'cancelled') ? null : error instanceof Error ? error.message : String(error)
    ).then((error) => this.ended(id, entry, stop.signal.aborted ? null : error, at))
    entry.live = { stop, ended }
  }

  // error: null when it was told to stop.
  private ended(id: string, entry: Entry, error: string | null, startedAt: number): void {
    entry.live = undefined
    if (!this.on || this.entries.get(id) !== entry) return
    if (error === null) { this.release(id, entry); return }
    const at = this.now()
    entry.failures = at - startedAt >= SETTLED_MS ? 1 : entry.failures + 1
    const told = error.slice(0, MAX_ERROR)
    if (entry.failures >= MAX_BACKGROUND_FAILURES) entry.shown = { state: 'paused', error: told, at }
    else {
      entry.shown = { state: 'restarting', error: told, at }
      entry.timer = setTimeout(() => {
        this.launch(id, entry)
        this.deps.changed()
      }, this.restartMs[entry.failures - 1] ?? this.restartMs.at(-1) ?? 0)
    }
    this.deps.changed()
    // Its place may have come free.
    if (entry.shown.state === 'paused') this.sync()
  }
}
