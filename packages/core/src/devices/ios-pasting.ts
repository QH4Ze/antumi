import { homedir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import type { Simctl } from './ios-xcode'

// Since iOS 16 an app gets what another copied only if the user said so, by tapping Paste or in a
// prompt. Keys sent from outside are neither, and a simulator cannot show the prompt for them: the
// app is told no. So the one pasted into is allowed for that moment, and then has back what it had,
// for the developer to see their own app ask.
//
// The system then tells of the paste in a banner, which has the keyboard while it shows: whatever is
// typed is lost. Opening the app that is open already gives it the keyboard back.

const RESTORE_MS = 1_000
const BANNER_SHOWS_MS = 400
const KEYBOARD_BACK_MS = 300
const BANNER_MS = 5_000
// In front, but not to be opened as apps are.
const NO_APPS: ReadonlySet<string> = new Set(['com.apple.Spotlight', 'com.apple.springboard'])

type Permission = 'allowed' | 'denied' | 'ask'

// Read only, from the simulator's own record; should that change, the app asks as a new one does.
export function pastePermission(file: string, app: string): Permission {
  try {
    const database = new DatabaseSync(file, { readOnly: true })
    try {
      const value = database.prepare("SELECT auth_value AS value FROM access WHERE service = 'kTCCServicePasteboard' AND client = ?").get(app)?.value
      return value === 2 ? 'allowed' : value === 0 ? 'denied' : 'ask'
    } finally {
      database.close()
    }
  } catch {
    return 'ask'
  }
}

const recordOf = (udid: string) => path.join(homedir(), 'Library/Developer/CoreSimulator/Devices', udid, 'data/Library/TCC/TCC.db')

export class Pasting {
  private readonly lent = new Map<string, { before: Permission; timer: NodeJS.Timeout | null }>()
  private restoring: Promise<unknown> = Promise.resolve()

  constructor(private readonly udid: string, private readonly simctl: Pick<Simctl, 'run'>, private readonly file = recordOf(udid), private readonly wait: (ms: number) => Promise<unknown> = delay) {}

  // Ends once the app takes keys again.
  async into(app: string | null, paste: () => Promise<void>): Promise<void> {
    if (!app) return paste()
    await this.allow(app)
    try {
      await paste()
      if (NO_APPS.has(app)) await this.wait(BANNER_MS)
      else {
        await this.wait(BANNER_SHOWS_MS)
        await this.simctl.run(['launch', this.udid, app]).catch(() => {})
        await this.wait(KEYBOARD_BACK_MS)
      }
    } finally {
      const lent = this.lent.get(app)
      if (lent) lent.timer = setTimeout(() => void this.restore(app), RESTORE_MS)
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.lent.keys()].map((app) => this.restore(app)))
  }

  private async allow(app: string): Promise<void> {
    const lent = this.lent.get(app)
    if (lent) {
      if (lent.timer) clearTimeout(lent.timer)
      return
    }
    await this.restoring
    const before = pastePermission(this.file, app)
    if (before === 'allowed') return
    this.lent.set(app, { before, timer: null })
    // Older systems know no such permission, and need none.
    await this.simctl.run(['privacy', this.udid, 'grant', 'pasteboard', app]).catch(() => {})
  }

  private async restore(app: string): Promise<void> {
    const lent = this.lent.get(app)
    if (!lent) return
    if (lent.timer) clearTimeout(lent.timer)
    this.lent.delete(app)
    this.restoring = this.simctl.run(['privacy', this.udid, lent.before === 'denied' ? 'revoke' : 'reset', 'pasteboard', app]).catch(() => {})
    await this.restoring
  }
}
