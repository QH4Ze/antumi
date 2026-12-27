import { afterEach, expect, it, vi } from 'vitest'
import { MASCOTS, PALETTE } from '@antumi/protocol'
import { avatarStyle, avatarStyles, randomAvatar, rememberAvatarStyle } from './avatar-style'

afterEach(() => { vi.unstubAllGlobals() })

it('starts with bots and remembers the saved series, never the exact avatar', () => {
  let stored = ''
  vi.stubGlobal('localStorage', { getItem: () => stored, setItem: (_: string, value: string) => { stored = value } })
  expect(avatarStyle(randomAvatar())).toBe('bot')
  rememberAvatarStyle({ mascot: 'engineer', color: 'mint' })
  expect(stored).toBe('people')
  expect(avatarStyle(randomAvatar())).toBe('people')
  randomAvatar({ mascot: 'cloud', color: 'rose' })
  expect(stored).toBe('people')
  rememberAvatarStyle({ mascot: 'cloud', color: 'rose' })
  expect(avatarStyle(randomAvatar())).toBe('bot')
})

it('always shuffles to another design in the same series', () => {
  expect(avatarStyles.bot).toHaveLength(18)
  expect(avatarStyles.people).toHaveLength(24)
  for (const item of MASCOTS) {
    const current = { mascot: item.id, color: 'sky' }
    const next = randomAvatar(current)
    expect(avatarStyle(next)).toBe(avatarStyle(current))
    expect(next.mascot).not.toBe(item.id)
    expect(PALETTE.some((entry) => entry.id === next.color)).toBe(true)
  }
})

it('still offers bots when storage is unavailable', () => {
  vi.stubGlobal('localStorage', undefined)
  rememberAvatarStyle({ mascot: 'engineer', color: 'rose' })
  expect(avatarStyle(randomAvatar())).toBe('bot')
})
