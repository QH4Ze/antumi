import type { PluginMethod } from '@antumi/protocol'
import { SourceError } from './source-error'

// Across all plugins. An idle plugin process takes about 50 to 60 MB, so 12 stay well under 1 GB;
// what a page (4), a message being sent (4) and the menus beside them ask for at once fits without waiting.
export const MAX_PLUGIN_PROCESSES = 12
// One more than events and schedules may take (MAX_EVENT_PROCESSES), so they never hold up every
// source but while plugins' quotas are read too (two at most, every 5 minutes or less often); the other 7 are
// always there for whoever is waiting.
export const MAX_BACKGROUND_PROCESSES = 5

type Kind = 'waited' | 'background' | 'none'

// waited: a person or an agent waits on the answer, so it goes first. background: nobody does; a
// source's writes and single items count as waited, as they mostly follow what a person did.
// none: a login is mostly the user reading its questions, for up to 15 minutes; a background stays
// for good, under a limit of its own (MAX_PLUGIN_BACKGROUNDS).
const KIND: Readonly<Record<PluginMethod, Kind>> = {
  page: 'waited', command: 'waited', view: 'waited', mention: 'waited', context: 'waited', memoryRecall: 'waited', tool: 'waited', beforeTool: 'waited', checkinInspect: 'waited', checkinClaim: 'waited',
  normalizeSettings: 'waited', normalizeKey: 'waited', fetch: 'waited', image: 'waited', transitions: 'waited', transition: 'waited', comment: 'waited',
  // Part of a load whose handshake already waited its turn, with only 10 seconds of its own.
  envCredential: 'waited',
  // Between a call that failed and its second try, which may be one someone waits on.
  renewCredential: 'waited',
  handshake: 'background', event: 'background', schedule: 'background', memoryRemember: 'background', quota: 'background', list: 'background', comments: 'background',
  login: 'none', background: 'none'
}

// The call ended for running out of time or being cancelled, not for what its plugin answered.
export class PluginCallEnded extends SourceError {
  constructor(readonly outcome: 'timeout' | 'cancelled', message: string) { super('request-failed', message) }
}

// It ended before its turn came: its plugin never ran, so it failed at nothing.
export class PluginNeverRan extends PluginCallEnded {}

type Waiting = { background: boolean; start(): void }

// How many plugin processes run at once. Those over it wait in order, waited ones first, for as
// long as their call's own signal lets them; so nothing here can wait for ever, even a call made
// from within another that holds a slot. Core makes none: a host call that leads to a plugin
// (a task it creates raising an event, say) queues it and answers without waiting (plugin-host.ts).
export class PluginProcessSlots {
  private running = 0
  private background = 0
  private readonly waiting: Waiting[] = []

  constructor(private readonly limit = MAX_PLUGIN_PROCESSES, private readonly backgroundLimit = MAX_BACKGROUND_PROCESSES) {}

  // Resolves with what gives the slot back, safe to call again.
  acquire(method: PluginMethod, signal: AbortSignal): Promise<() => void> {
    const kind = KIND[method]
    if (kind === 'none') return Promise.resolve(() => {})
    const background = kind === 'background'
    if (this.free(background)) return Promise.resolve(this.take(background))
    return new Promise((resolve, reject) => {
      const entry: Waiting = { background, start: () => { signal.removeEventListener('abort', ended); resolve(this.take(background)) } }
      const ended = () => {
        this.waiting.splice(this.waiting.indexOf(entry), 1)
        reject(timedOut(signal) ? new PluginNeverRan('timeout', '同时运行的插件太多，等到超时也没有轮到') : new PluginNeverRan('cancelled', '插件调用已取消'))
      }
      if (signal.aborted) { reject(new PluginNeverRan('cancelled', '插件调用已取消')); return }
      signal.addEventListener('abort', ended, { once: true })
      this.waiting.push(entry)
    })
  }

  private free(background: boolean): boolean {
    return this.running < this.limit && (!background || this.background < this.backgroundLimit)
  }

  private take(background: boolean): () => void {
    this.running += 1
    if (background) this.background += 1
    let held = true
    return () => {
      if (!held) return
      held = false
      this.running -= 1
      if (background) this.background -= 1
      const next = this.waiting.find((entry) => !entry.background) ?? this.waiting[0]
      if (!next || !this.free(next.background)) return
      this.waiting.splice(this.waiting.indexOf(next), 1)
      next.start()
    }
  }
}

// AbortSignal.any carries the reason of whichever signal fired, so a time limit reads as one.
export function timedOut(signal: AbortSignal): boolean {
  return signal.reason instanceof DOMException && signal.reason.name === 'TimeoutError'
}
