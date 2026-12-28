import type { PluginAccessScope } from './plugin-access'
import type { UiLocale } from './localization'

// How the access list words each scope. Typed against the list, so a scope added there fails the
// build until it has wording; the desktop shows these, core names them in a refusal.
export const PLUGIN_ACCESS_SCOPE_TEXT = {
  'tasks:read': { zh: '读取任务', en: 'Read tasks' },
  'tasks:write': { zh: '创建和启动任务', en: 'Create and start tasks' },
  'conversations:read': { zh: '读取会话列表和状态', en: 'Read the conversation list and status' },
  'conversations:content': { zh: '读取会话内容', en: 'Read conversation content' },
  'conversations:send': { zh: '向智能体发消息，让它执行操作', en: 'Message agents, which can then act' },
  'tools:refuse': { zh: '拦下智能体的操作', en: 'Block what agents are about to do' },
  'workspace:read': { zh: '读取代码改动和 PR', en: 'Read code changes and pull requests' },
  'sources:read': { zh: '读取任务来源的事项', en: 'Read items from task sources' },
  'agents:read': { zh: '读取智能体配置', en: 'Read agent configuration' },
  'usage:read': { zh: '读取用量', en: 'Read usage' },
  'routines:run': { zh: '运行例程', en: 'Run routines' },
  'model:quick': { zh: '使用你的模型额度', en: 'Use your model quota' },
  'notify': { zh: '发送通知', en: 'Send notifications' },
  'conversations:manage': { zh: '归档、改名和中断会话', en: 'Archive, rename and interrupt conversations' },
  'tasks:edit': { zh: '修改还没开始的任务', en: 'Edit tasks that have not started' },
  'composer:draft': { zh: '读取和改写你还没发出的消息', en: 'Read and rewrite the message you have not sent' },
  'pullRequests:read': { zh: '读取你的代码平台账号能看到的任何 PR', en: 'Read any pull request your code host accounts can see' },
  'pullRequests:review': { zh: '以你的账号在 PR 上发表评论、提交评审（包括批准和要求修改）', en: 'Post comments and submit reviews (including approvals and change requests) on pull requests as your account' }
} as const satisfies Record<PluginAccessScope, { zh: string; en: string }>

export function pluginAccessScopeText(scope: PluginAccessScope, locale: UiLocale): string {
  return PLUGIN_ACCESS_SCOPE_TEXT[scope][locale === 'en' ? 'en' : 'zh']
}
