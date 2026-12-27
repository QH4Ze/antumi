import type { RpcClient } from '@antumi/protocol'
import { create } from 'zustand'
import { addDays, dayKey } from './day-key'
import { setPreference, usePreferences } from './preferences'

// Days an agent finished a turn on, before the note: someone just starting has enough to take in.
const MIN_ACTIVE_DAYS = 3

// Whether that much use has been seen, on this run of the window.
export const useMenuTip = create<{ due: boolean }>()(() => ({ due: false }))

export function finishMenuTip(): void {
  if (!usePreferences.getState().menuTipDone) setPreference('menuTipDone', true)
}

// Of several computers goes by the one used most. Until the days are there, asks once a day.
export async function askMenuTip(rpcs: readonly RpcClient[], today = dayKey(new Date())): Promise<void> {
  if (rpcs.length === 0 || usePreferences.getState().menuTipAskOn > today) return
  const replies = await Promise.allSettled(rpcs.map((rpc) => rpc.call('milestones.get', {})))
  const days = replies.flatMap((reply) => reply.status === 'fulfilled' ? [reply.value.activeDays] : [])
  if (days.length === 0) return
  if (Math.max(...days) >= MIN_ACTIVE_DAYS) useMenuTip.setState({ due: true })
  else setPreference('menuTipAskOn', addDays(today, 1))
}
