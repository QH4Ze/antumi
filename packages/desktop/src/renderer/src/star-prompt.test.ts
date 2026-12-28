import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectStarStatus, RpcClient } from '@antumi/protocol'
import { markLetterRead } from './due-letter'
import { setPreference, usePreferences } from './preferences'
import { askForStar, finishStarPrompt } from './star-prompt'

const identity = { source: 'gh', instance: null, account: 'someone' } as const
const fresh = { done: false, since: '', askOn: '' }
const noon = (day: number) => new Date(2026, 11, day, 12).getTime()

function core(status: ProjectStarStatus = { state: 'ready', identity, starred: false }, activeDays = 5, turns = 30) {
  const call = vi.fn(async (method: string) => method === 'milestones.get'
    ? { startedAt: 0, activeDays, turns, tasksDone: 0, latestNightTurnAt: null }
    : status)
  const rpc = { call } as unknown as RpcClient
  return { rpc, called: () => call.mock.calls.map(([method]) => method) }
}
const state = () => usePreferences.getState().starPrompt

beforeEach(() => {
  vi.useRealTimers()
  setPreference('starPrompt', fresh)
})

describe('askForStar', () => {
  it('asks an account that has not starred, once use has built up', async () => {
    const h = core()
    expect(await askForStar(h.rpc, noon(1))).toEqual(identity)
    expect(state()).toEqual({ done: false, since: '2026-12-01', askOn: '' })
  })

  it('looks no star up before then, and not again that day', async () => {
    for (const h of [core(undefined, 4, 300), core(undefined, 50, 29)]) {
      setPreference('starPrompt', fresh)
      expect(await askForStar(h.rpc, noon(1))).toBeNull()
      expect(await askForStar(h.rpc, noon(1))).toBeNull()
      expect(h.called()).toEqual(['milestones.get'])
      expect(state().askOn).toBe('2026-12-02')
    }
  })

  it('never asks an account found starred, and looks no further', async () => {
    const h = core({ state: 'ready', identity, starred: true })
    expect(await askForStar(h.rpc, noon(1))).toBeNull()
    expect(state().done).toBe(true)
    expect(await askForStar(core().rpc, noon(9))).toBeNull()
  })

  it('sends whoever has no account to look up to the web page', async () => {
    expect(await askForStar(core({ state: 'unavailable', noAccount: true }).rpc, noon(1))).toBe('web')
    expect(state()).toEqual({ done: false, since: '2026-12-01', askOn: '' })
  })

  it('does not ask via the website when the check was inconclusive', async () => {
    expect(await askForStar(core({ state: 'unavailable' }).rpc, noon(1))).toBeNull()
    expect(state()).toEqual(fresh)
  })

  it('stays a week from the day it first showed', async () => {
    await askForStar(core().rpc, noon(1))
    const later = core()
    expect(await askForStar(later.rpc, noon(7))).toEqual(identity)
    expect(later.called()).toEqual(['support.starStatus'])
    expect(await askForStar(core().rpc, noon(8))).toBeNull()
    expect(state().done).toBe(true)
  })

  it('reuses an answer for an hour', async () => {
    const h = core()
    await askForStar(h.rpc, noon(1))
    await askForStar(h.rpc, noon(1) + 1000)
    expect(h.called()).toEqual(['milestones.get', 'support.starStatus'])
  })

  it('keeps nothing from a failed call', async () => {
    const rpc = { call: vi.fn().mockRejectedValue(new Error('gone')) } as unknown as RpcClient
    expect(await askForStar(rpc, noon(1))).toBeNull()
    expect(state()).toEqual(fresh)
  })

  it('asks nothing once answered, or on the day a letter is opened', async () => {
    finishStarPrompt()
    const h = core()
    expect(await askForStar(h.rpc, noon(1))).toBeNull()
    setPreference('starPrompt', fresh)
    vi.useFakeTimers({ now: noon(1) })
    markLetterRead(7)
    expect(await askForStar(h.rpc, noon(1))).toBeNull()
    expect(h.called()).toEqual([])
  })
})
