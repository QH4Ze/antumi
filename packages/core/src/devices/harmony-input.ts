import type { DeviceButton } from '@antumi/protocol'
import type { UitestConnection } from './harmony-uitest'
import { deviceCommand } from './android-adb'
import type { HdcDevice } from './harmony-hdc'

// Fingers and keys for a HarmonyOS emulator: through the test service where it runs, a few
// milliseconds each, else by a command each, some ten times slower.

export type Pixel = { x: number; y: number }
export type Finger = 'down' | 'move' | 'up'

export type Hands = {
  touch(finger: Finger, at: Pixel, from: Pixel): Promise<void>
  key(code: number): Promise<void>
}

const GESTURES: Record<Finger, string> = { down: 'touchDown', move: 'touchMove', up: 'touchUp' }

export const serviceHands = (connection: UitestConnection): Hands => ({
  touch: async (finger, { x, y }) => void await connection.request('Gestures', { api: GESTURES[finger], args: { x, y } }),
  key: async (code) => void await connection.driver('triggerKey', [code])
})

export const commandHands = (device: HdcDevice): Hands => ({
  touch: async (finger, at, from) => {
    const points = (finger === 'move' ? [from.x, from.y, at.x, at.y, 0] : [at.x, at.y]).map(String)
    await device.shell(deviceCommand('uinput', '-T', { down: '-d', move: '-m', up: '-u' }[finger], ...points))
  },
  key: async (code) => void await device.shell(deviceCommand('uitest', 'uiInput', 'keyEvent', String(code)))
})

// Written where the cursor is, in any script.
export async function writeText(device: HdcDevice, text: string): Promise<void> {
  const output = await device.shell(deviceCommand('uitest', 'uiInput', 'text', text), { timeout: 60_000 })
  if (!/No Error/i.test(output)) throw new Error(output.trim().slice(0, 300) || '没有输入成功')
}

const KEYS: Record<string, number> = {
  Enter: 2054, NumpadEnter: 2054, Backspace: 2055, Delete: 2071, Tab: 2049, Escape: 2070, Space: 2050,
  ArrowUp: 2012, ArrowDown: 2013, ArrowLeft: 2014, ArrowRight: 2015, Home: 2081, End: 2082, PageUp: 2068, PageDown: 2069
}
export const keyCode = (code: string): number | null => (Object.hasOwn(KEYS, code) ? KEYS[code] ?? null : null)

// Recent apps have no key of their own but a keyboard's shortcut, Meta and Tab. The gesture for
// them ends at home as often as not.
export const RECENTS = 'uinput -K -d 2076 -d 2049 -u 2049 -u 2076'
export const BUTTON_KEYS: Record<Exclude<DeviceButton, 'recents'>, number> = { home: 1, back: 2, power: 18, 'volume-up': 16, 'volume-down': 17 }

type Step = { kind: 'move'; at: Pixel } | { kind: 'text'; text: string } | { kind: 'other' }
type Queued = { step: Step; run: (step: Step) => Promise<void>; done: (() => void)[]; failed: ((error: unknown) => void)[] }

// One thing at a time, in order. While one is under way, a finger's moves come down to the last of
// them, and text typed key by key to one text.
export class InputQueue {
  private readonly queue: Queued[] = []
  private running = false

  move(at: Pixel, run: (at: Pixel) => Promise<void>): Promise<void> {
    const last = this.queue.at(-1)
    if (last?.step.kind === 'move') {
      last.step.at = at
      return this.joining(last)
    }
    return this.add({ kind: 'move', at }, async (step) => { if (step.kind === 'move') await run(step.at) })
  }

  text(text: string, run: (text: string) => Promise<void>): Promise<void> {
    const last = this.queue.at(-1)
    if (last?.step.kind === 'text') {
      last.step.text += text
      return this.joining(last)
    }
    return this.add({ kind: 'text', text }, async (step) => { if (step.kind === 'text') await run(step.text) })
  }

  push(run: () => Promise<void>): Promise<void> {
    return this.add({ kind: 'other' }, run)
  }

  private joining(queued: Queued): Promise<void> {
    return new Promise((resolve, reject) => {
      queued.done.push(resolve)
      queued.failed.push(reject)
    })
  }

  private add(step: Step, run: Queued['run']): Promise<void> {
    const queued: Queued = { step, run, done: [], failed: [] }
    this.queue.push(queued)
    const ended = this.joining(queued)
    if (!this.running) void this.work()
    return ended
  }

  private async work(): Promise<void> {
    this.running = true
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      const { step, run, done, failed } = next
      try {
        await run(step)
        done.forEach((resolve) => resolve())
      } catch (error) {
        failed.forEach((reject) => reject(error))
      }
    }
    this.running = false
  }
}
