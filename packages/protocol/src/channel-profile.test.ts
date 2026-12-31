import { describe, expect, it } from 'vitest'
import { channelOpenings, checkChannelConnections, checkChannelProfile } from './channel-profile'

describe('checkChannelProfile', () => {
  it.each([
    // A locked connection: only an agent kind that can be locked down, whatever the agent allows.
    ['claude', 'readOnly', false, null],
    ['codex', 'develop', false, null],
    ['pi', 'readOnly', false, null],
    ['cursor', 'readOnly', false, 'agent-no-lockdown'],
    ['opencode', 'develop', false, 'agent-no-lockdown'],
    // An open one: any kind that works with nobody watching, one that only reads told so.
    ['opencode', 'develop', true, null],
    ['hermes', 'develop', true, null],
    ['claude', 'readOnly', true, null],
    ['cursor', 'develop', true, 'agent-unattended-unsupported'],
    ['mcode', 'develop', true, 'agent-unattended-unsupported'],
    ['hermes', 'readOnly', true, null]
  ] as const)('%s, %s, open %s: %s', (agent, capability, open, blocker) => {
    expect(checkChannelProfile({ agent, capability }, open)).toBe(blocker)
  })
})

describe('checkChannelConnections', () => {
  it.each([
    // None yet: either way will do.
    ['claude', 'develop', [], null],
    ['opencode', 'develop', [], null],
    ['cursor', 'develop', [], 'agent-no-lockdown'],
    // Each as it is set: one open and one locked on an agent kind that cannot be locked down.
    ['claude', 'develop', [false, true], null],
    ['opencode', 'develop', [true, true], null],
    ['opencode', 'develop', [true, false], 'agent-no-lockdown'],
    ['hermes', 'readOnly', [true], null]
  ] as const)('%s, %s, %o: %s', (agent, capability, opens, blocker) => {
    expect(checkChannelConnections({ agent, capability }, opens)).toBe(blocker)
  })
})

describe('channelOpenings', () => {
  it('is everyone\'s one setting until the owner has one of their own', () => {
    expect(channelOpenings({ open: true })).toEqual([true])
    expect(channelOpenings({ allowedUsers: ['U1'] })).toEqual([false])
  })

  it('counts everyone else\'s only once someone else is named', () => {
    expect(channelOpenings({ open: false, ownerOpen: true, allowedUsers: [] })).toEqual([true])
    expect(channelOpenings({ open: false, ownerOpen: true, allowedUsers: ['U1'] })).toEqual([true, false])
    expect(channelOpenings({ open: false, ownerOpen: true, allowedUsers: [], allowedPlaces: ['C1'] })).toEqual([true])
    expect(channelOpenings({ open: false, ownerOpen: true, allowedUsers: [], allowedPlaces: ['C1'], allowGroupMembers: true })).toEqual([true, false])
  })
})
