import { describe, expect, it } from 'vitest'
import { CHANNEL_LIMITS, ChannelFields } from '@antumi/protocol'
import { refusedLimit } from './channel-limits'

const PROFILE = '11111111-1111-4111-8111-111111111111'

// The problems ChannelFields has with a channel, as a refused save gets them, first one first.
function problems(bad: Record<string, unknown>) {
  const parsed = ChannelFields.safeParse({ profileId: PROFILE, platform: 'feishu', ...bad })
  return parsed.success ? [] : parsed.error.issues
}
const first = (bad: Record<string, unknown>) => refusedLimit(problems(bad)[0]?.path ?? [])

describe('refusedLimit', () => {
  it('names the limit a number outside what it takes was refused under', () => {
    expect(first({ turnTimeoutSec: 2000 })).toBe('turnTimeoutSec')
    expect(first({ turnTimeoutSec: 10 })).toBe('turnTimeoutSec')
    expect(first({ maxConcurrent: 1.5 })).toBe('maxConcurrent')
    expect(first({ dailyPerUser: 0 })).toBe('dailyPerUser')
    expect(first({ dailyTotal: 10_001 })).toBe('dailyTotal')
  })

  it('leaves any other problem to its field', () => {
    expect(first({ projectPaths: [''] })).toBeUndefined()
    expect(refusedLimit([])).toBeUndefined()
    expect(refusedLimit(['credentials', 'appSecret'])).toBeUndefined()
  })

  it('keeps to what the schema takes, at both ends of every limit', () => {
    for (const [field, { min, max }] of Object.entries(CHANNEL_LIMITS)) {
      expect(problems({ [field]: min }), field).toEqual([])
      expect(problems({ [field]: max }), field).toEqual([])
      expect(first({ [field]: min - 1 }), field).toBe(field)
      expect(first({ [field]: max + 1 }), field).toBe(field)
    }
  })
})
