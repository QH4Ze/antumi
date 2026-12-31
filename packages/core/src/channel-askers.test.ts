import { describe, expect, it } from 'vitest'
import { mayAsk } from './channel-askers'
import type { StoredChannel } from './channel-store'

// Only the fields mayAsk reads; the rest of a stored channel is not its business.
const channel = (over: Partial<StoredChannel> = {}): StoredChannel => ({
  allowedUsers: ['U1'], allowedPlaces: ['C1'], allowDirect: false, ...over
} as StoredChannel)

describe('mayAsk', () => {
  it('asks named members in allowed groups and the owner in direct messages', () => {
    const named = channel()
    expect(mayAsk(named, 'U1', false, 'C1')).toBe(true)
    expect(mayAsk(named, 'U9', false, 'C1')).toBe(false)
    expect(mayAsk(named, 'U1', true, 'D1')).toBe(false)
    expect(mayAsk(channel({ allowDirect: true }), 'U1', true, 'D1')).toBe(true)
    expect(mayAsk(named, 'U1', false, 'C9')).toBe(false)
  })

  it('lets anyone in an allowed group ask when allowGroupMembers is on, never in direct messages', () => {
    const group = channel({ allowGroupMembers: true, allowDirect: true })
    expect(mayAsk(group, 'U9', false, 'C1')).toBe(true)
    expect(mayAsk(group, 'U9', false, 'C9')).toBe(false)
    expect(mayAsk(group, 'U9', true, 'D1')).toBe(false)
    expect(mayAsk(group, 'U1', true, 'D1')).toBe(true)
  })

  it('keeps the paired owner able to ask in groups only where the group is listed', () => {
    const owner = channel({ owner: { user: 'U0', tenant: 'T1', botUserId: 'B1', pairedAt: 1 }, tenant: 'T1', botUserId: 'B1' })
    expect(mayAsk(owner, 'U0', true, 'D1')).toBe(true)
    expect(mayAsk(owner, 'U0', false, 'C1')).toBe(true)
    expect(mayAsk(owner, 'U0', false, 'C9')).toBe(false)
  })
})
