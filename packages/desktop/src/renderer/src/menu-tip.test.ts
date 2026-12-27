import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RpcClient } from '@antumi/protocol'
import { askMenuTip, useMenuTip } from './menu-tip'
import { setPreference, usePreferences } from './preferences'

function core(activeDays: number) {
  const call = vi.fn(async () => ({ startedAt: 0, activeDays, turns: activeDays, tasksDone: 0, latestNightTurnAt: null }))
  return { rpc: { call } as unknown as RpcClient, call }
}
const due = () => useMenuTip.getState().due
const askOn = () => usePreferences.getState().menuTipAskOn

beforeEach(() => {
  useMenuTip.setState({ due: false })
  setPreference('menuTipAskOn', '')
})

describe('askMenuTip', () => {
  it('waits for a third day of use, asking once a day', async () => {
    const early = core(2)
    await askMenuTip([early.rpc], '2026-12-01')
    await askMenuTip([early.rpc], '2026-12-01')
    expect(early.call).toHaveBeenCalledTimes(1)
    expect([due(), askOn()]).toEqual([false, '2026-12-02'])
    await askMenuTip([core(3).rpc], '2026-12-02')
    expect(due()).toBe(true)
  })

  it('goes by the computer used most', async () => {
    await askMenuTip([core(0).rpc, core(40).rpc], '2026-12-01')
    expect(due()).toBe(true)
  })

  it('keeps nothing from a failed call', async () => {
    const rpc = { call: vi.fn().mockRejectedValue(new Error('gone')) } as unknown as RpcClient
    await askMenuTip([rpc], '2026-12-01')
    expect([due(), askOn()]).toEqual([false, ''])
  })
})
