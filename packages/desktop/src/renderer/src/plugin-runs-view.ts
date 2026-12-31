import { PluginEventName, type PluginInfo, type PluginMethod, type PluginRun } from '@antumi/protocol'
import { type MessageKey, t, translation } from './i18n'
import { eventText } from './plugin-events-view'

const SOURCE_KINDS = {
  login: 'PluginRuns.login', list: 'PluginRuns.list', fetch: 'PluginRuns.fetch', comments: 'PluginRuns.comments', image: 'PluginRuns.image',
  transitions: 'PluginRuns.transitions', transition: 'PluginRuns.transition', comment: 'PluginRuns.comment',
  normalizeSettings: 'PluginRuns.normalizeSettings', normalizeKey: 'PluginRuns.normalizeKey', envCredential: 'PluginRuns.envCredential', renewCredential: 'PluginRuns.renewCredential'
} as const satisfies Record<string, MessageKey>
const KINDS = {
  ...SOURCE_KINDS, page: 'PluginRuns.page', event: 'PluginRuns.event', schedule: 'PluginRuns.schedule', command: 'PluginRuns.command',
  view: 'PluginRuns.view', mention: 'PluginRuns.mention', tool: 'PluginRuns.tool', beforeTool: 'PluginRuns.beforeTool', background: 'PluginRuns.background', context: 'PluginRuns.context', memoryRecall: 'PluginRuns.memoryRecall', memoryRemember: 'PluginRuns.memoryRemember', quota: 'PluginRuns.quota', checkinInspect: 'PluginRuns.checkinInspect', checkinClaim: 'PluginRuns.checkinClaim', handshake: 'PluginRuns.handshake'
} as const satisfies Record<PluginMethod, MessageKey>
const known = new Map<string, (typeof KINDS)[PluginMethod]>(Object.entries(KINDS))

type Named = Pick<PluginInfo, 'sources' | 'commands' | 'views' | 'mentions' | 'quotas' | 'checkins' | 'tools'>

// What a run was of, in words: a kind this version does not know shows as core names it.
export function runKind(run: Pick<PluginRun, 'kind'>): string {
  const key = known.get(run.kind)
  return key ? t(key) : run.kind
}

// Which one, by the name the interface gives it where the plugin still declares it.
export function runName(run: Pick<PluginRun, 'kind' | 'name'>, plugin: Named): string | null {
  const { kind, name } = run
  if (name === undefined) return null
  if (kind === 'event') return name.split(', ').map((each) => { const event = PluginEventName.safeParse(each); return event.success ? eventText(event.data) : each }).join(t('labels.listSeparator'))
  if (kind === 'mention') { const source = plugin.mentions?.find(({ id }) => id === name); return translation(source?.translations)?.label ?? source?.label ?? name }
  if (Object.hasOwn(SOURCE_KINDS, kind)) return plugin.sources.find(({ id }) => id === name)?.name ?? name
  // A check-in has no name of its own: it goes by its quota's.
  const quotaOf = kind === 'checkinInspect' || kind === 'checkinClaim' ? plugin.checkins?.find(({ id }) => id === name)?.target.quota : kind === 'quota' ? name : undefined
  const titled = quotaOf !== undefined ? plugin.quotas?.find(({ id }) => id === quotaOf) : kind === 'command' ? plugin.commands?.find(({ id }) => id === name) : kind === 'view' ? plugin.views?.find(({ id }) => id === name) : kind === 'tool' ? plugin.tools?.find((tool) => tool.name === name) : undefined
  return translation(titled?.translations)?.title ?? titled?.title ?? name
}
