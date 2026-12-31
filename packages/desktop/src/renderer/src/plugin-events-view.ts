import type { BeforeToolKind, PluginEventName, PluginInfo, PluginSchedule } from '@antumi/protocol'
import { type MessageKey, t, translation } from './i18n'

const EVENT_TEXT = {
  'task.created': 'PluginEvents.taskCreated',
  'task.deleted': 'PluginEvents.taskDeleted',
  'task.statusChanged': 'PluginEvents.taskStatusChanged',
  'conversation.created': 'PluginEvents.conversationCreated',
  'conversation.archived': 'PluginEvents.conversationArchived',
  'turn.ended': 'PluginEvents.turnEnded',
  'request.waiting': 'PluginEvents.requestWaiting',
  'pullRequest.changed': 'PluginEvents.pullRequestChanged',
  'source.itemArrived': 'PluginEvents.sourceItemArrived',
  'source.commentArrived': 'PluginEvents.sourceCommentArrived',
  'quota.alert': 'PluginEvents.quotaAlert',
  'plugin.installed': 'PluginEvents.installed',
  'plugin.updated': 'PluginEvents.updated',
  'plugin.uninstalling': 'PluginEvents.uninstalling'
} as const satisfies Record<PluginEventName, MessageKey>

export const eventText = (name: PluginEventName): string => t(EVENT_TEXT[name])

export function scheduleText(schedule: PluginSchedule): string {
  if ('cron' in schedule) return t('PluginEvents.cron', { expression: schedule.cron })
  const { every } = schedule
  if (every % 1440 === 0) return every === 1440 ? t('PluginEvents.everyDay') : t('PluginEvents.everyDays', { count: every / 1440 })
  if (every === 60) return t('PluginEvents.everyHour')
  if (every % 60 === 0) return t('PluginEvents.everyHours', { count: every / 60 })
  return t('PluginEvents.everyMinutes', { count: every })
}

const MAX_SHOWN_KEYWORDS = 4
const MAX_SHOWN_PATTERN = 40

// What a text has to contain or match, in words; empty where anything will do.
function matchText({ keywords = [], pattern }: { keywords?: readonly string[]; pattern?: string }): string {
  const shown = keywords.slice(0, MAX_SHOWN_KEYWORDS).map((keyword) => t('PluginPromptContext.quoted', { text: keyword })).join('')
  return [
    keywords.length > 0 ? t('PluginPromptContext.keywords', { keywords: keywords.length > MAX_SHOWN_KEYWORDS ? `${shown}${t('PluginPromptContext.more')}` : shown }) : null,
    pattern !== undefined ? t('PluginPromptContext.pattern', { pattern: pattern.length > MAX_SHOWN_PATTERN ? `${pattern.slice(0, MAX_SHOWN_PATTERN)}…` : pattern }) : null
  ].filter((part) => part !== null).join(t('PluginPromptContext.or'))
}

// The messages a plugin adds context to, in words.
export function promptContextText(declaration: NonNullable<PluginInfo['promptContext']>): string {
  const label = translation(declaration.translations)?.label ?? declaration.label
  return t('PluginPromptContext.when', { condition: matchText(declaration.match), label })
}

// What the memory store is asked and handed, in words.
export function memoryText(declaration: NonNullable<PluginInfo['memory']>): string {
  const label = translation(declaration.translations)?.label ?? declaration.label
  return t(declaration.remember ? 'PluginMemory.whenRemembering' : 'PluginMemory.when', { label })
}

const TOOL_KIND_TEXT = { command: 'PluginBeforeTool.command', edit: 'PluginBeforeTool.edit', other: 'PluginBeforeTool.other' } as const satisfies Record<BeforeToolKind, MessageKey>

// What a plugin is asked about before an agent does it, in words.
export function beforeToolText(declaration: NonNullable<PluginInfo['beforeTool']>): string {
  const label = translation(declaration.translations)?.label ?? declaration.label
  const actions = declaration.match.kinds.map((kind) => t(TOOL_KIND_TEXT[kind])).join(t('PluginBeforeTool.or'))
  const condition = matchText(declaration.match)
  const text = condition ? t('PluginBeforeTool.whenMatching', { actions, condition, label }) : t('PluginBeforeTool.when', { actions, label })
  return declaration.members ? `${text}${t('PluginBeforeTool.members')}` : text
}

// The process a plugin keeps running, in words.
export function backgroundText(declaration: NonNullable<PluginInfo['background']>): string {
  return t('PluginBackground.stays', { label: translation(declaration.translations)?.label ?? declaration.label })
}

// Which of a plugin's declarations the core in use understands: one it does not is not listed.
export type RunsFeatures = { events: boolean; promptContext: boolean; memory: boolean; beforeTool: boolean; background: boolean; mentions: boolean; quotas: boolean; checkins: boolean }
const ALL_FEATURES: RunsFeatures = { events: true, promptContext: true, memory: true, beforeTool: true, background: true, mentions: true, quotas: true, checkins: true }

type Runs = Pick<PluginInfo, 'events' | 'schedules' | 'promptContext' | 'memory' | 'beforeTool' | 'background' | 'mentions' | 'quotas' | 'checkins'>
// When the plugin runs on its own, or does something to a message, in plain words, one line each;
// none when it never does.
export function pluginRunsLines(plugin: Runs, features: RunsFeatures = ALL_FEATURES): string[] {
  const mentions = features.mentions ? plugin.mentions ?? [] : []
  const quotas = features.quotas ? plugin.quotas ?? [] : []
  const checkins = features.checkins ? quotas.filter((quota) => plugin.checkins?.some((checkin) => checkin.target.quota === quota.id)) : []
  const titles = (named: typeof quotas) => named.map((quota) => translation(quota.translations)?.title ?? quota.title).join(t('labels.listSeparator'))
  return [
    ...(features.background && plugin.background ? [backgroundText(plugin.background)] : []),
    ...(features.events ? [...(plugin.events ?? []).map(eventText), ...(plugin.schedules ?? []).map(scheduleText)] : []),
    ...(quotas.length > 0 ? [t('PluginEvents.quotas', { titles: titles(quotas) })] : []),
    ...(checkins.length > 0 ? [t('PluginEvents.checkins', { titles: titles(checkins) })] : []),
    ...(features.promptContext && plugin.promptContext ? [promptContextText(plugin.promptContext)] : []),
    ...(features.memory && plugin.memory ? [memoryText(plugin.memory)] : []),
    ...(features.beforeTool && plugin.beforeTool ? [beforeToolText(plugin.beforeTool)] : []),
    ...(mentions.length > 0 ? [t('PluginMention.sources', { labels: mentions.map((source) => translation(source.translations)?.label ?? source.label).join(t('labels.listSeparator')) })] : [])
  ]
}

export function pluginRunsWhen(plugin: Runs): string | null {
  const lines = pluginRunsLines(plugin)
  return lines.length > 0 ? lines.join(t('labels.listSeparator')) : null
}
