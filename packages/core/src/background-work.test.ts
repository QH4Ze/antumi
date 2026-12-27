import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatItem } from '@antumi/protocol'
import { BackgroundWaits } from './background-work'

const tool = (id: string, status: 'running' | 'done' | 'interrupted', stopReason?: 'user'): ChatItem => ({
  id, stageId: 's', revision: 1, at: 0, kind: 'tool', name: 'Bash', title: `${id} cmd`, status, input: null, output: null, diffs: [], background: true, ...(stopReason ? { stopReason } : {})
})
const claude = { id: 'c', agent: 'claude' as const, sessionId: 'pipe-1' }

describe('BackgroundWaits', () => {
  afterEach(() => vi.useRealTimers())

  it('waits through the work and the turn it wakes, then reads that turn', () => {
    const waits = new BackgroundWaits(() => {}, 1000)
    expect(waits.judge(claude, [tool('t:a', 'running')], 'turn:1', 0)).toEqual({ wait: true })
    // Reported, its turn not begun yet.
    expect(waits.judge(claude, [tool('t:a', 'done')], 'turn:1', 10)).toEqual({ wait: true })
    expect(waits.judge(claude, [tool('t:a', 'done')], 'turn:2', 20)).toEqual({ wait: false, left: [], timedOut: false, userStopped: [] })
    waits.close()
  })

  it('stops waiting at the cap, and wakes its caller then', () => {
    vi.useFakeTimers()
    const wake = vi.fn()
    const waits = new BackgroundWaits(wake, 1000)
    expect(waits.judge(claude, [tool('t:a', 'running')], 'turn:1', Date.now())).toEqual({ wait: true })
    // A turn it wakes that leaves more running keeps the first deadline.
    expect(waits.judge(claude, [tool('t:a', 'done'), tool('t:b', 'running')], 'turn:2', Date.now() + 500)).toEqual({ wait: true })
    vi.advanceTimersByTime(1000)
    expect(wake).toHaveBeenCalledTimes(1)
    expect(waits.judge(claude, [tool('t:a', 'done'), tool('t:b', 'running')], 'turn:2', Date.now())).toEqual({ wait: false, left: ['t:b cmd'], timedOut: true, userStopped: [] })
  })

  it('waits for nothing the user stopped, and says what that was', () => {
    const waits = new BackgroundWaits(() => {}, 1000)
    expect(waits.judge(claude, [tool('t:a', 'running')], 'turn:1', 0)).toEqual({ wait: true })
    expect(waits.judge(claude, [tool('t:a', 'interrupted', 'user')], 'turn:1', 10)).toEqual({ wait: false, left: [], timedOut: false, userStopped: ['t:a cmd'] })
  })

  it('reads the turn at once for an agent that does not wake itself, or one that is gone', () => {
    const waits = new BackgroundWaits(() => {}, 1000)
    expect(waits.judge({ ...claude, agent: 'gemini' }, [tool('t:a', 'running')], 'turn:1', 0)).toEqual({ wait: false, left: ['t:a cmd'], timedOut: false, userStopped: [] })
    expect(waits.judge({ ...claude, sessionId: null }, [tool('t:a', 'running')], 'turn:1', 0)).toEqual({ wait: false, left: ['t:a cmd'], timedOut: false, userStopped: [] })
  })
})
