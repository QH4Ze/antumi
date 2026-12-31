import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_BACKGROUND_FAILURES, PluginBackgrounds, type PluginBackgroundTarget } from './plugin-backgrounds'
import { PluginCallEnded } from './plugin-process-slots'

type Run = { id: string; stopped: boolean; exit(error?: string): void }

// Processes that end only when told to, and then only once the test lets them go.
function harness(limit = 3) {
  const targets: PluginBackgroundTarget[] = []
  const runs: Run[] = []
  const backgrounds = new PluginBackgrounds({
    limit, targets: () => [...targets], changed: () => backgrounds.sync(),
    run: (id, signal) => new Promise((_resolve, reject) => {
      const run: Run = { id, stopped: false, exit: (error) => reject(error === undefined ? new PluginCallEnded('cancelled', 'cancelled') : new Error(error)) }
      signal.addEventListener('abort', () => { run.stopped = true })
      runs.push(run)
    })
  })
  const latest = (id: string) => {
    const run = runs.findLast((each) => each.id === id)
    if (!run) throw new Error(`${id} never ran`)
    return run
  }
  return { targets, runs, backgrounds, latest, count: (id: string) => runs.filter((run) => run.id === id).length }
}
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('plugin backgrounds', () => {
  it('starts none before core is up, then one for each plugin that is on', () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.sync()
    expect(h.runs).toHaveLength(0)
    h.backgrounds.start()
    h.backgrounds.sync()
    expect(h.count('a')).toBe(1)
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'running' })
  })

  it('starts a new version only once the old process is gone', async () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.start()
    h.targets[0] = { id: 'a', runtime: {} }
    h.backgrounds.sync()
    await settle()
    expect(h.latest('a').stopped).toBe(true)
    expect(h.count('a')).toBe(1)
    h.latest('a').exit()
    await settle()
    expect(h.count('a')).toBe(2)
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'running' })
  })

  it('stops one whose plugin was turned off and forgets it', async () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.start()
    h.targets.length = 0
    h.backgrounds.sync()
    h.latest('a').exit()
    await settle()
    expect(h.backgrounds.state('a')).toBeNull()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(h.count('a')).toBe(1)
  })

  it('starts one that ended again after longer and longer, then pauses it until asked', async () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.start()
    for (const [index, wait] of [1000, 5000, 30_000, 120_000].entries()) {
      h.latest('a').exit('port taken')
      await settle()
      expect(h.backgrounds.state('a')).toMatchObject({ state: 'restarting', error: 'port taken' })
      await vi.advanceTimersByTimeAsync(wait - 1)
      expect(h.count('a')).toBe(index + 1)
      await vi.advanceTimersByTimeAsync(1)
      expect(h.count('a')).toBe(index + 2)
    }
    h.latest('a').exit('port taken')
    await settle()
    expect(h.count('a')).toBe(MAX_BACKGROUND_FAILURES)
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'paused', error: 'port taken' })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(h.count('a')).toBe(MAX_BACKGROUND_FAILURES)
    h.backgrounds.restart('a')
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'running' })
  })

  it('counts afresh one that had run for a good while', async () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.start()
    for (let index = 0; index < MAX_BACKGROUND_FAILURES + 2; index++) {
      await vi.advanceTimersByTimeAsync(5 * 60_000)
      h.latest('a').exit('dropped')
      await settle()
      expect(h.backgrounds.state('a')).toMatchObject({ state: 'restarting' })
      await vi.advanceTimersByTimeAsync(1000)
    }
  })

  it('holds the rest back at the limit, and lets the next in when a place comes free', async () => {
    const h = harness(1)
    h.targets.push({ id: 'a', runtime: {} }, { id: 'b', runtime: {} })
    h.backgrounds.start()
    expect(h.backgrounds.state('b')).toMatchObject({ state: 'waiting' })
    h.targets.shift()
    h.backgrounds.sync()
    // Still on its way out, it keeps its place.
    expect(h.count('b')).toBe(0)
    h.latest('a').exit()
    await settle()
    expect(h.backgrounds.state('b')).toMatchObject({ state: 'running' })
  })

  it('keeps its place when restarted for new settings, before one that waits', async () => {
    const h = harness(1)
    h.targets.push({ id: 'b', runtime: {} })
    h.backgrounds.start()
    h.targets.unshift({ id: 'a', runtime: {} })
    h.backgrounds.sync()
    h.backgrounds.restart('b')
    h.latest('b').exit()
    await settle()
    expect(h.count('b')).toBe(2)
    expect(h.count('a')).toBe(0)
  })

  it('gives the place of a paused one to one that waits', async () => {
    const h = harness(1)
    h.targets.push({ id: 'a', runtime: {} }, { id: 'b', runtime: {} })
    h.backgrounds.start()
    for (let index = 0; index < MAX_BACKGROUND_FAILURES; index++) {
      h.latest('a').exit('no')
      await vi.advanceTimersByTimeAsync(index < MAX_BACKGROUND_FAILURES - 1 ? 120_000 : 0)
    }
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'paused' })
    expect(h.backgrounds.state('b')).toMatchObject({ state: 'running' })
    h.backgrounds.restart('a')
    expect(h.backgrounds.state('a')).toMatchObject({ state: 'waiting' })
  })

  it('waits for every process when it closes, and starts none again', async () => {
    const h = harness()
    h.targets.push({ id: 'a', runtime: {} })
    h.backgrounds.start()
    let closed = false
    const closing = h.backgrounds.close().then(() => { closed = true })
    await settle()
    expect(h.latest('a').stopped).toBe(true)
    expect(closed).toBe(false)
    h.latest('a').exit()
    await closing
    expect(h.count('a')).toBe(1)
  })
})
