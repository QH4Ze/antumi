import { CORE_FEATURES } from '@antumi/protocol'
import { pluginFeatureReady, type PluginRpcParts } from './plugin-rpc-handlers'
import type { PluginService } from './plugin-service'

export type CoreFeature = (typeof CORE_FEATURES)[number]

export type CoreFeatureGates = {
  agentProxy: boolean
  web: boolean
  devices: boolean
  milestones: boolean
  analytics: boolean
  profiles: boolean
  memories: boolean
  projectStar: boolean
  bookmarks: boolean
  browserHistory: boolean
  browserSites: boolean
  pets: boolean
  squads: boolean
  squadCalls: boolean
  taskCalls: boolean
  plugins?: PluginService
  pluginParts?: PluginRpcParts
  skills: boolean
  mcpServers: boolean
  smallModels: boolean
  modelProviders: boolean
  accounts: boolean
  pullRequests: boolean
  mobile: boolean
  mobilePushHarmony: boolean
  webhooks: boolean
  wechat: boolean
  channels: boolean
  attachmentSweeper: boolean
  discussionPresets: boolean
  codingRules: boolean
  configTransfer: boolean
  writeback: boolean
  danmaku: boolean
  executionEnvironments?: boolean
}

// What system.hello announces: a feature is left out while any service it needs is missing,
// and one listed under no gate is always announced.
export function enabledCoreFeatures(gates: CoreFeatureGates): CoreFeature[] {
  const gated = new Map<CoreFeature, boolean>()
  const requireAll = (ready: boolean, features: readonly CoreFeature[]) => {
    for (const feature of features) gated.set(feature, (gated.get(feature) ?? true) && ready)
  }

  requireAll(gates.agentProxy, ['agent-proxy'])
  requireAll(gates.web, ['web-access', 'web-scan-sign-in', 'web-lan-http'])
  requireAll(gates.devices, ['devices'])
  requireAll(gates.milestones, ['milestones'])
  requireAll(gates.analytics, ['annual-review'])
  requireAll(gates.profiles, [
    'agent-profiles', 'agent-delegation-fast', 'mobile-agent-calls', 'agent-call-pages', 'agent-groups',
    'agent-profile-deletion', 'agent-profile-active-deletion', 'agent-permissions',
    'routine-profiles', 'agent-home', 'task-profiles', 'agent-work', 'source-profiles',
    'agent-call-questions', 'agent-work-tools', 'agent-coordinator', 'agent-mobile',
    'caller-permission-mode', 'read-only-by-instruction', 'agent-avatar', 'agent-profile-draft',
    'agent-profile-markdown-url', 'agent-profile-markdown-folder', 'task-calls',
    'wechat-agents', 'channel-task-profile'
  ])
  requireAll(gates.memories, ['agent-memory', 'agent-memory-review', 'agent-memory-history', 'agent-memory-pending'])
  requireAll(gates.projectStar, ['project-star'])
  requireAll(gates.bookmarks, ['bookmarks'])
  requireAll(gates.browserHistory, ['browser-history'])
  requireAll(gates.browserSites, ['browser-sites'])
  requireAll(gates.pets, ['pets', 'pets-ecosystem', 'pets-community-thumbnails'])
  requireAll(gates.squads, [
    'squads', 'source-squads', 'squad-permission-mode', 'squad-crests',
    'squad-member-modes', 'squad-member-mode-switch', 'squad-member-model-switch', 'squad-coordinator-lead'
  ])
  requireAll(gates.squadCalls, ['squad-calls', 'squad-call-projects'])
  requireAll(gates.taskCalls, ['task-calls'])
  requireAll(gates.skills, ['skills-library', 'skills-search', 'skills-activation', 'skills-import-folder', 'skills-learned'])
  requireAll(gates.mcpServers, ['mcp-servers'])
  requireAll(gates.smallModels, ['small-model-stats'])
  requireAll(gates.modelProviders, [
    'model-providers', 'model-provider-models', 'model-provider-gemini',
    'new-api-quota-refresh', 'cc-switch-import'
  ])
  requireAll(gates.accounts, ['agent-accounts'])
  requireAll(gates.pullRequests, [
    'pull-requests', 'pull-requests-gitlab', 'pull-requests-cnb',
    'pull-request-conversations', 'pull-request-watch'
  ])
  requireAll(gates.mobile, ['mobile', 'mobile-project-folders', 'mobile-draft-completions'])
  requireAll(gates.mobilePushHarmony, ['mobile-push-harmony'])
  requireAll(gates.webhooks, ['webhook-notices'])
  requireAll(gates.wechat, ['wechat-remote', 'wechat-agents'])
  requireAll(gates.channels, [
    'channels', 'channel-readiness', 'channel-tasks', 'channel-task-reports',
    'channel-task-cards', 'channel-platform-tools', 'channel-follow-ups', 'channel-group-members',
    'channel-owner', 'channel-open', 'channel-connection-open', 'channel-task-profile'
  ])
  requireAll(gates.attachmentSweeper, ['attachment-sweep'])
  requireAll(gates.discussionPresets, ['discussion-presets'])
  requireAll(gates.codingRules, ['coding-rules'])
  requireAll(gates.configTransfer, ['config-transfer'])
  requireAll(gates.writeback, ['source-writeback', 'source-writeback-lanes', 'source-writeback-per-type'])
  requireAll(gates.danmaku, ['danmaku'])
  requireAll(Boolean(gates.executionEnvironments), ['execution-environment'])

  return CORE_FEATURES.filter((feature) =>
    (gated.get(feature) ?? true) && pluginFeatureReady(feature, gates.plugins, gates.pluginParts)
  )
}
