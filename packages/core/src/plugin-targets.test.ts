import { describe, expect, it } from 'vitest'
import { pluginBeforeToolScope, pluginVisible } from './plugin-targets'

describe('pluginBeforeToolScope', () => {
  it('keeps ordinary conversations visible and team or delegated members in their own scope', () => {
    expect(pluginVisible({ channel: null, helperOf: null, discussionId: null, squadRunId: null, parentConversationId: null })).toBe(true)
    expect(pluginBeforeToolScope({ channel: null, helperOf: null, discussionId: null, squadRunId: null, parentConversationId: null })).toBe('visible')
    expect(pluginBeforeToolScope({ channel: null, helperOf: null, discussionId: null, squadRunId: 'run', parentConversationId: null })).toBe('member')
    expect(pluginBeforeToolScope({ channel: null, helperOf: null, discussionId: null, squadRunId: null, parentConversationId: 'parent' })).toBe('member')
  })

  it('leaves locked, helper, discussion and other unlisted conversations out', () => {
    const locked = { channel: { channelId: 'c', platform: 'feishu' as const, asker: 'u', place: 'p' }, helperOf: null, discussionId: null, squadRunId: 'run', parentConversationId: null }
    expect(pluginBeforeToolScope(locked)).toBe('hidden')
    expect(pluginBeforeToolScope({ channel: null, helperOf: 'parent', discussionId: null, squadRunId: null, parentConversationId: null })).toBe('hidden')
    expect(pluginBeforeToolScope({ channel: null, helperOf: null, discussionId: 'd', squadRunId: null, parentConversationId: null })).toBe('hidden')
  })
})
