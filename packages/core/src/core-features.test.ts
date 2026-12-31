import { describe, expect, it } from 'vitest'
import { enabledCoreFeatures, type CoreFeatureGates } from './core-features'

const NONE: CoreFeatureGates = {
  agentProxy: false,
  web: false,
  devices: false,
  milestones: false,
  analytics: false,
  profiles: false,
  memories: false,
  projectStar: false,
  bookmarks: false,
  browserHistory: false,
  browserSites: false,
  pets: false,
  squads: false,
  squadCalls: false,
  taskCalls: false,
  skills: false,
  mcpServers: false,
  smallModels: false,
  modelProviders: false,
  accounts: false,
  pullRequests: false,
  mobile: false,
  mobilePushHarmony: false,
  webhooks: false,
  wechat: false,
  channels: false,
  attachmentSweeper: false,
  discussionPresets: false,
  codingRules: false,
  configTransfer: false,
  writeback: false,
  danmaku: false
}

describe('enabledCoreFeatures', () => {
  it('hides danmaku and channel follow-up/owner/open flags when their services are absent', () => {
    const features = enabledCoreFeatures(NONE)
    for (const hidden of ['danmaku', 'channels', 'channel-follow-ups', 'channel-group-members', 'channel-owner', 'channel-open', 'channel-connection-open', 'channel-task-profile', 'mobile', 'web-access'] as const) {
      expect(features).not.toContain(hidden)
    }
  })

  it('requires both profiles and channels/wechat/taskCalls for compound features', () => {
    expect(enabledCoreFeatures({ ...NONE, channels: true })).not.toContain('channel-task-profile')
    expect(enabledCoreFeatures({ ...NONE, channels: true, profiles: true })).toContain('channel-task-profile')
    expect(enabledCoreFeatures({ ...NONE, channels: true })).toContain('channel-group-members')
    expect(enabledCoreFeatures({ ...NONE, wechat: true })).not.toContain('wechat-agents')
    expect(enabledCoreFeatures({ ...NONE, wechat: true, profiles: true })).toContain('wechat-agents')
    expect(enabledCoreFeatures({ ...NONE, taskCalls: true })).not.toContain('task-calls')
    expect(enabledCoreFeatures({ ...NONE, taskCalls: true, profiles: true })).toContain('task-calls')
    expect(enabledCoreFeatures({ ...NONE, danmaku: true })).toContain('danmaku')
    expect(enabledCoreFeatures(NONE)).not.toContain('execution-environment')
    expect(enabledCoreFeatures({ ...NONE, executionEnvironments: true })).toContain('execution-environment')
  })
})
