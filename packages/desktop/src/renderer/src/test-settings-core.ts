import type { HostKey } from '../../shared/backend-location'
import { connected, fakeCore } from './test-two-hosts'

// A core with everything the settings page has something to show for, so no section and no row is left
// out of a test for want of what it goes by.
const FEATURES = [
  'agent-accounts', 'agent-proxy', 'attachment-sweep', 'browser', 'browser-sites', 'chat-commands', 'coding-rules', 'config-transfer', 'conversation-archive',
  'danmaku', 'keep-awake', 'knowledge-base', 'mcp-servers', 'mobile', 'model-providers', 'plugins', 'project-config-edit', 'project-worktree-roots', 'prompt-enhance', 'pull-requests',
  'session-import', 'skills-library', 'translate', 'usage-analytics', 'web-access', 'webhook-notices', 'wechat-remote', 'wire-log', 'workbench-import', 'worktree-root'
]

export function connectedWithSettings(host: HostKey) {
  const core = fakeCore({ 'projects.recent': () => ['/code/app'], 'browser.sites': () => [] }, FEATURES)
  connected(host, {
    rpc: core.rpc,
    browser: { state: 'ready', running: false },
    awake: { mode: 'auto', active: false, workingAgents: 0, supported: true, problem: null },
    environment: { checks: [{ tool: 'git', status: 'ok', path: '/usr/bin/git', version: '2.50.0', signedIn: null }], searchPath: [], checkedAt: 0 },
    sources: [{
      provider: 'jira', name: 'Jira', settings: [],
      instances: [{ instance: 'default', enabled: true, settings: {}, credential: { configured: false, source: null, account: null } }]
    }],
    chatSettings: {
      promptSuggestions: true, titleNaming: 'first', unattendedMode: 'acceptEdits', defaultPermissionMode: null, maxConcurrentAgents: 20, agentConcurrency: {},
      wireLog: false, userTodos: true, readHistory: true, allowAgentFast: false, antumiTools: {}, isolatedHistoryByAgent: {}, autoArchiveDays: 30, worktreeCleanDays: 7,
      worktreeRoot: null, projectWorktreeRoots: {}, resetAnnouncements: true, pullRequestAutoAccept: false, knowledgeBase: null
    }
  })
  return core
}
