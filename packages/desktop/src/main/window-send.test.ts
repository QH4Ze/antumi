import { describe, expect, it, vi } from 'vitest'
import { sendIfAlive } from './window-send'

describe('sendIfAlive', () => {
  it('delivers messages only when both window and webContents are alive', () => {
    const send = vi.fn()
    const alive = { isDestroyed: () => false, webContents: { isDestroyed: () => false, send } }
    expect(sendIfAlive(alive, 'antumi:update', { status: 'idle' })).toBe(true)
    expect(send).toHaveBeenCalledExactlyOnceWith('antumi:update', { status: 'idle' })

    const deadWin = { isDestroyed: () => true, webContents: { isDestroyed: () => false, send } }
    const deadContents = { isDestroyed: () => false, webContents: { isDestroyed: () => true, send } }
    expect(sendIfAlive(null, 'antumi:update')).toBe(false)
    expect(sendIfAlive(deadWin, 'antumi:update')).toBe(false)
    expect(sendIfAlive(deadContents, 'antumi:update')).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
