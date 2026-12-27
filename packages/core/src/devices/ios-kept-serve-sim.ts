import type { ServeSim } from './ios-serve-sim'

// serve-sim takes seconds to start and nearly nothing to leave running, so one nobody uses any more
// waits a while for the panel to be opened again.

const KEEP_MS = 2 * 60_000

export class KeptServeSims {
  private readonly idle = new Map<string, { serveSim: ServeSim; timer: NodeJS.Timeout }>()

  constructor(private readonly keepMs = KEEP_MS) {}

  keep(udid: string, serveSim: ServeSim): void {
    const timer = setTimeout(() => void this.end(udid), this.keepMs)
    // Ended by itself: it is closed already.
    serveSim.onEnd = () => {
      clearTimeout(timer)
      this.idle.delete(udid)
    }
    serveSim.onConfig = null
    this.idle.set(udid, { serveSim, timer })
  }

  take(udid: string): ServeSim | null {
    const kept = this.idle.get(udid)
    if (!kept) return null
    clearTimeout(kept.timer)
    this.idle.delete(udid)
    kept.serveSim.onEnd = null
    return kept.serveSim
  }

  async end(udid: string): Promise<void> {
    await this.take(udid)?.close()
  }
}
