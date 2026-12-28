import { PluginHostError } from './plugin-host'

const HOUR = 60 * 60_000

// How often each plugin may do what reaches the user's agents, quota or attention, or rewrites a
// file on each call, per hour (docs/PLUGIN-SYSTEM-PLAN.md, 写操作的约束). Everything else a plugin
// does is free.
export const PLUGIN_RATE_LIMITS = {
  message: 30,
  // Context added to messages people send: ordinary use matches many an hour, and it costs no one's quota.
  promptContext: 120,
  // The memory store asked about, and handed, each message the user sends: more than anyone types,
  // so it only stops a client gone wrong.
  memoryRecall: 600,
  memoryRemember: 600,
  // Asked before agents act: one every two seconds, hour round, holds several agents hard at work.
  // Past it calls go on unasked, so it only stops a match so broad it would keep the machine busy.
  beforeTool: 1800,
  conversation: 10,
  task: 60,
  // An edit of a task (tasks.update), or a conversation renamed or put away.
  taskEdit: 60,
  conversationEdit: 60,
  // A turn stopped, which throws away work under way.
  interrupt: 30,
  // The models of an agent (agents.models): kept once heard, but one that will not say is started
  // anew on every ask.
  agentModels: 120,
  model: 60,
  notification: 10,
  // A pull request read from its host (pullRequests.*), which spends the user's API quota there.
  pullRequestRead: 120,
  routine: 10,
  // Views a plugin says changed (ui.refresh): each one sends every client showing it back for it.
  refresh: 30,
  // Badges set (ui.setBadge): each one tells every desktop and rewrites the badges file.
  badge: 600,
  // Its own data written (storage.set, storage.delete): each one rewrites the plugin's data file.
  storage: 1200
} as const
export type PluginRateBucket = keyof typeof PLUGIN_RATE_LIMITS

// A sliding window: the times still inside it, and whether one more fits.
export function admit(times: readonly number[], now: number, limit: number, windowMs = HOUR): { admitted: boolean; times: number[] } {
  const kept = times.filter((at) => at > now - windowMs)
  return kept.length < limit ? { admitted: true, times: [...kept, now] } : { admitted: false, times: kept }
}

// In memory: a restart of core starts every plugin's hour afresh, which is no worse than the limit.
export class PluginRateLimits {
  private readonly taken = new Map<string, number[]>()

  constructor(private readonly now: () => number = Date.now, private readonly limits: Record<PluginRateBucket, number> = PLUGIN_RATE_LIMITS) {}

  // Counts the attempt, refused or not, and throws rate-limited past the limit.
  take(plugin: string, bucket: PluginRateBucket): void {
    const key = `${plugin}\n${bucket}`
    const { admitted, times } = admit(this.taken.get(key) ?? [], this.now(), this.limits[bucket])
    if (times.length) this.taken.set(key, times)
    else this.taken.delete(key)
    if (!admitted) throw new PluginHostError('rate-limited', `插件每小时最多 ${this.limits[bucket]} 次（${bucket}）`)
  }
}
