import { z } from 'zod'
import { PluginCredential, type PluginMethod, type PluginParams, type PluginRun, type PluginRunLog } from '@antumi/protocol'

// What is kept of each plugin's calls, whichever comes first.
export const MAX_KEPT_RUNS = 50
export const MAX_KEPT_BYTES = 256 * 1024
const MAX_ERROR = 2000
const MAX_NAME = 200
// Shorter waits are only the time it takes to ask.
const NOTABLE_WAIT_MS = 100
// A shorter value would mask pieces of ordinary words.
const MIN_SECRET = 4
const MASK = '•••'
// Of what a process that stays wrote, the latest lines.
const MAX_RUNNING_LINES = 100

const NAMES: { [M in PluginMethod]: (params: PluginParams<M>) => string | undefined } = {
  page: (params) => params.method, command: (params) => params.id, view: (params) => params.id, schedule: (params) => params.id, quota: (params) => params.id, checkinInspect: (params) => params.id, checkinClaim: (params) => params.id,
  event: (params) => [...new Set(params.events.map((event) => event.name))].join(', '), mention: (params) => params.source,
  background: () => undefined, tool: (params) => params.name, beforeTool: (params) => params.tool, context: () => undefined, memoryRecall: () => undefined, memoryRemember: () => undefined, handshake: () => undefined,
  envCredential: (params) => params.source, renewCredential: (params) => params.source, normalizeSettings: (params) => params.source, normalizeKey: (params) => params.source, login: (params) => params.source,
  list: (params) => params.source, fetch: (params) => params.source, comments: (params) => params.source, image: (params) => params.source,
  transitions: (params) => params.source, transition: (params) => params.source, comment: (params) => params.source
}

const Carrying = z.object({ credential: PluginCredential.optional(), expectedSubject: z.string().optional(), context: z.object({ secrets: z.record(z.string(), z.string()) }).optional() })

// The secret values in a call's params, or in what a login answered; a claim's account goes with them.
export function carriedSecrets(message: unknown): string[] {
  const read = Carrying.safeParse(message)
  return read.success ? [...Object.values(read.data.credential?.payload ?? {}), ...Object.values(read.data.context?.secrets ?? {}), ...(read.data.expectedSubject ? [read.data.expectedSubject] : [])] : []
}

// The text without those values: as they are, as JSON or a URL writes them, and line by line where
// they have several.
export function masked(text: string, secrets: readonly string[]): string {
  const forms = new Set(secrets.flatMap((secret) => [secret, ...secret.split(/\r?\n/)]).flatMap((secret) => {
    const value = secret.trim()
    return [value, JSON.stringify(value).slice(1, -1), encodeForUrl(value)]
  }))
  // Longest first, or one value inside another would leave the rest of it.
  return [...forms].filter((form) => form.length >= MIN_SECRET).sort((a, b) => b.length - a.length).reduce((rest, form) => rest.replaceAll(form, MASK), text)
}

function encodeForUrl(value: string): string {
  try { return encodeURIComponent(value) } catch { return value }
}

type Kept = { run: PluginRun; bytes: number }
type Log = { totals: PluginRunLog['totals']; kept: Kept[]; bytes: number; running?: { at: number; lines: readonly string[]; pid?: number } }

// One call as it goes on. Its lines come masked and cut already (stderrLines).
export type PluginRunRecording = {
  // Its turn came: from here on it runs.
  started(): void
  // The process that stays is up under this pid.
  running(pid: number): void
  line(text: string): void
  // mask: applied to the error, and to the lines once more, for a secret known only by now.
  ended(outcome: PluginRun['outcome'], error: string | undefined, mask: (text: string) => string): void
}

// Each plugin's latest calls and their totals since core started, for whoever asks (plugins.runs).
// In memory only; nobody is told of a new one.
export class PluginRuns {
  private readonly logs = new Map<string, Log>()

  constructor(private readonly now: () => number = Date.now) {}

  record<M extends PluginMethod>(id: string, method: M, params: PluginParams<M>): PluginRunRecording {
    let log = this.logs.get(id)
    if (!log) this.logs.set(id, log = { totals: { runs: 0, failures: 0, durationMs: 0 }, kept: [], bytes: 0 })
    const into = log
    const at = this.now()
    let started: number | undefined
    const lines: string[] = []
    const running: Log['running'] = { at, lines }
    return {
      started: () => { started = this.now() },
      running: (pid) => { into.running = Object.assign(running, { pid }) },
      line: (text) => {
        lines.push(text)
        if (method === 'background' && lines.length > MAX_RUNNING_LINES) lines.shift()
      },
      ended: (outcome, error, mask) => {
        if (into.running === running) into.running = undefined
        const end = this.now()
        const waited = (started ?? end) - at
        const name = NAMES[method](params)?.slice(0, MAX_NAME)
        const run: PluginRun = {
          kind: method, ...(name ? { name } : {}), at, ...(waited >= NOTABLE_WAIT_MS ? { waitedMs: waited } : {}), durationMs: end - (started ?? end), outcome,
          ...(error === undefined ? {} : { error: mask(error).slice(0, MAX_ERROR) }), ...(lines.length > 0 ? { output: lines.map(mask) } : {})
        }
        into.totals.runs += 1
        if (outcome === 'failed' || outcome === 'timeout') into.totals.failures += 1
        // How long it stayed is no cost to compare calls by.
        if (method !== 'background') into.totals.durationMs += run.durationMs
        const bytes = Buffer.byteLength(JSON.stringify(run))
        into.kept.push({ run, bytes })
        into.bytes += bytes
        while (into.kept.length > MAX_KEPT_RUNS || into.bytes > MAX_KEPT_BYTES) into.bytes -= into.kept.shift()?.bytes ?? into.bytes
      }
    }
  }

  // The process that stays, while it does.
  runningPid(id: string): number | undefined { return this.logs.get(id)?.running?.pid }

  read(id: string): PluginRunLog {
    const log = this.logs.get(id)
    return { ...(log?.running ? { running: { at: log.running.at, output: [...log.running.lines] } } : {}), totals: { ...(log?.totals ?? { runs: 0, failures: 0, durationMs: 0 }) }, runs: (log?.kept ?? []).map(({ run }) => run).reverse() }
  }

  forget(id: string): void { this.logs.delete(id) }
}
