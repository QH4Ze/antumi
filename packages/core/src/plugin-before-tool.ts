import { beforeToolText, promptMatcher, promptMatches, type BeforeToolKind, type PluginBeforeToolAnswer, type PluginRemark, type PluginToolCall, type PromptMatcher } from '@antumi/protocol'
import { EventBreaker } from './plugin-event-queue'
import { PluginNeverRan } from './plugin-process-slots'
import type { PluginRateLimits } from './plugin-rate-limits'
import type { PluginBeforeToolTarget } from './plugin-service'
import type { PluginBeforeToolScope } from './plugin-targets'

export const BEFORE_TOOL_MS = 3000
export const MAX_BEFORE_TOOL_PLUGINS = 3

export type BeforeToolDeps = {
  targets(): PluginBeforeToolTarget[]
  ask(id: string, call: PluginToolCall, signal: AbortSignal): Promise<PluginBeforeToolAnswer>
  // Whether plugins may know of the conversation, a team or delegated member guard may opt in to,
  // or neither (pluginBeforeToolScope).
  scope(conversationId: string): PluginBeforeToolScope
  limits: Pick<PluginRateLimits, 'take'>
  // Who is paused changed: the plugin listing carries it.
  changed(): void
  now?: () => number
  log?: (line: string) => void
}
// What the plugins asked said. There is no yes among it: without a refusal, whoever asks goes on
// as if nobody had been asked.
export type ToolVerdict = { refusedBy: PluginRemark | null; notes: PluginRemark[] }
type Entry = PluginBeforeToolTarget & { matcher: PromptMatcher | null }
type WatchedScope = Exclude<PluginBeforeToolScope, 'hidden'>
const watches = (entry: Entry, scope: WatchedScope): boolean => scope === 'visible' || entry.declaration.members === true

// Plugins asked before an agent acts (docs/PLUGIN-SYSTEM-PLAN.md, 钩子). With none declaring
// beforeTool that is one length check; otherwise a pass of the matchers compiled up front, and only
// a match goes further: at most three plugins, together, for at most BEFORE_TOOL_MS.
export class PluginBeforeTool {
  private entries: Entry[] = []
  private readonly breakers = new Map<string, EventBreaker>()
  private readonly now: () => number
  private readonly log: (line: string) => void

  constructor(private readonly deps: BeforeToolDeps) {
    this.now = deps.now ?? Date.now
    this.log = deps.log ?? ((line) => console.error(`[antumi-core] ${line}`))
  }

  // For when the plugins change, not on each call. In a stable order: by plugin id.
  rebuild(): void {
    const entries: Entry[] = []
    for (const target of this.deps.targets()) {
      const { keywords, pattern } = target.declaration.match
      try { entries.push({ ...target, matcher: keywords || pattern !== undefined ? promptMatcher({ keywords, pattern }) : null }) }
      catch (error) { this.log(`plugin ${target.id}: its beforeTool match is refused: ${error instanceof Error ? error.message : String(error)}`) }
    }
    this.entries = entries.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  }

  get size(): number { return this.entries.length }

  kinds(scope: WatchedScope): BeforeToolKind[] {
    return [...new Set(this.entries.filter((entry) => watches(entry, scope)).flatMap((entry) => entry.declaration.match.kinds))]
  }

  paused(id: string): { error: string; at: number } | null { return this.breakers.get(id)?.paused ?? null }

  // Turned on again, updated, or resumed by the user: asked again from a clean slate.
  reset(id: string): void { this.breakers.get(id)?.reset() }

  // Null at once where no plugin is to be asked. Otherwise what they said, never later than
  // BEFORE_TOOL_MS and never a rejection; the first refusal settles it.
  ask(call: PluginToolCall): Promise<ToolVerdict> | null {
    if (this.entries.length === 0) return null
    let text: string | undefined
    let lowered: string | undefined
    const full = () => (text ??= beforeToolText(call))
    const lower = () => (lowered ??= full().toLowerCase())
    const matching = this.entries.filter((entry) => entry.declaration.match.kinds.includes(call.kind) && !this.breakers.get(entry.id)?.paused
      && (entry.matcher === null || promptMatches(entry.matcher, full(), lower)))
    if (matching.length === 0) return null
    // Read from the database, so only for a call that matches.
    const scope = this.deps.scope(call.conversationId)
    const matched = scope === 'hidden' ? [] : matching.filter((entry) => watches(entry, scope))
    if (matched.length === 0) return null
    const asked = matched.slice(0, MAX_BEFORE_TOOL_PLUGINS)
    if (matched.length > asked.length) this.log(`before tool: ${matched.length} plugins matched, ${matched.slice(asked.length).map((entry) => entry.id).join(', ')} not asked`)
    const answers = asked.map(async (entry) => ({ entry, answer: await this.askOne(entry, call) }))
    return new Promise((resolve) => {
      const remark = (entry: Entry, said: string): PluginRemark => ({ plugin: entry.id, name: entry.name, text: said.trim() })
      for (const pending of answers) void pending.then(({ entry, answer }) => { if (answer && 'deny' in answer) resolve({ refusedBy: remark(entry, answer.deny), notes: [] }) })
      void Promise.all(answers).then((all) => resolve({ refusedBy: null, notes: all.flatMap(({ entry, answer }) => answer && 'note' in answer ? [remark(entry, answer.note)] : []) }))
    })
  }

  // Running out of time, an error and an answer that is none all count as nothing said, and toward
  // pausing it.
  private async askOne(entry: Entry, call: PluginToolCall): Promise<PluginBeforeToolAnswer> {
    try { this.deps.limits.take(entry.id, 'beforeTool') }
    catch (error) { this.log(`plugin ${entry.id}: not asked before a tool: ${error instanceof Error ? error.message : String(error)}`); return null }
    let breaker = this.breakers.get(entry.id)
    if (!breaker) this.breakers.set(entry.id, breaker = new EventBreaker())
    // A call still waiting for its turn may take a moment longer than its signal to say so.
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`没有在 ${BEFORE_TOOL_MS / 1000} 秒内回答`)), BEFORE_TOOL_MS + 20) })
    try {
      const answer = await Promise.race([this.deps.ask(entry.id, call, AbortSignal.timeout(BEFORE_TOOL_MS)), late])
      breaker.success()
      return answer
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.log(`plugin ${entry.id} failed before a tool: ${message}`)
      if (!(error instanceof PluginNeverRan) && breaker.failure(message, this.now())) {
        this.log(`plugin ${entry.id}: no longer asked before tools after repeated failures`)
        this.deps.changed()
      }
      return null
    } finally { clearTimeout(timer) }
  }
}
