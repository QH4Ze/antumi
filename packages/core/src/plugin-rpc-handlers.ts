import { PLUGIN_SCOPES_READ, withFirstScopes, type PluginInfo } from '@antumi/protocol'
import type { PluginBadges, PluginPageBadges } from './plugin-badges'
import type { PluginEvents } from './plugin-events'
import type { PluginOrigins } from './plugin-origins'
import { pluginPageEventMethods } from './plugin-page-events'
import type { PluginCheckins } from './plugin-checkins'
import type { PluginBeforeTool } from './plugin-before-tool'
import type { MessageAdditions } from './message-additions'
import type { PluginMemory } from './plugin-memory'
import type { PluginPromptContext } from './plugin-prompt-context'
import type { PluginQuotas } from './plugin-quotas'
import type { PluginService } from './plugin-service'
import type { PluginTools } from './plugin-tools'
import { Rejection } from './rejection'
import type { Connection, RpcHandlers } from './rpc-server'

const OK = { ok: true } as const

// What core's RPC layer reads of a running plugin system, each absent where core runs without it.
export type PluginRpcParts = {
  // Marks the messages plugins sent (Task/Conversation/ChatItem plugin).
  origins?: Pick<PluginOrigins, 'decorate'>
  // The badges plugins put on tasks and conversations (feature plugin-badges).
  badges?: Pick<PluginBadges, 'list'>
  // The counts and errors plugins put on their own sidebar pages (feature plugin-page-badges).
  pageBadges?: Pick<PluginPageBadges, 'list'>
  // The quotas plugins read (feature plugin-quotas).
  quotas?: Pick<PluginQuotas, 'list'>
  // The daily check-ins plugins offer (feature plugin-checkins).
  checkins?: Pick<PluginCheckins, 'list' | 'set' | 'inspect' | 'claim'>
  // Live events for a visible plugin page (feature plugin-page-events).
  pages?: Pick<PluginEvents, 'subscribePage' | 'unsubscribePage' | 'dropClient'>
  // Context plugins add to a message a person sends (feature plugin-prompt-context).
  promptContext?: Pick<PluginPromptContext, 'prepare'>
  // The plugin that is the memory store (feature plugin-memory).
  memory?: Pick<PluginMemory, 'recall' | 'said' | 'active' | 'servesOthers'>
  // What both put after a message, in one line per conversation with what services send agents.
  additions?: MessageAdditions
  // Plugins asked before an agent acts (feature plugin-before-tool), which ConversationService does.
  beforeTool?: PluginBeforeTool
  // The tools plugins give agents (feature plugin-tools).
  tools?: Pick<PluginTools, 'list' | 'call' | 'probe'>
}

export type PluginRpcMethod = Extract<keyof RpcHandlers, `plugins.${string}` | `pluginTools.${string}`>

// Whether hello offers a plugin feature; true for every feature that is not one.
export function pluginFeatureReady(feature: string, plugins: PluginService | undefined, parts: PluginRpcParts | undefined): boolean {
  return (!['plugins', 'plugin-recommendations', 'plugin-packages', 'plugin-pages', 'plugin-packs', 'plugin-file-viewers', 'plugin-access', 'plugin-market', 'plugin-author-avatars', 'plugin-dev', 'plugin-version-inspect', 'plugin-state', 'plugin-all-off', 'plugin-runs'].includes(feature) || Boolean(plugins)) &&
    (!['plugin-host', 'plugin-settings', 'plugin-events', 'plugin-commands', 'plugin-views', 'plugin-chat-cards', 'plugin-background'].includes(feature) || Boolean(plugins?.hostReady())) &&
    (feature !== 'plugin-page-events' || Boolean(plugins?.hostReady() && parts?.pages)) &&
    (feature !== 'plugin-badges' || Boolean(plugins?.hostReady() && parts?.badges)) &&
    (feature !== 'plugin-page-badges' || Boolean(plugins?.hostReady() && parts?.pageBadges)) &&
    (feature !== 'plugin-quotas' || Boolean(plugins?.hostReady() && parts?.quotas)) &&
    (feature !== 'plugin-checkins' || Boolean(plugins?.hostReady() && parts?.checkins)) &&
    (feature !== 'plugin-mentions' || Boolean(plugins?.hostReady())) &&
    (feature !== 'plugin-tools' || Boolean(plugins?.hostReady() && parts?.tools)) &&
    (feature !== 'plugin-before-tool' || Boolean(plugins?.hostReady() && parts?.beforeTool)) &&
    (feature !== 'plugin-memory' || Boolean(plugins?.hostReady() && parts?.memory)) &&
    (feature !== 'plugin-prompt-context' || Boolean(plugins?.hostReady() && parts?.promptContext))
}

// A plugin as this client can read it: one from before the later access scopes gets it without them.
export function pluginInfoFor(client: Pick<Connection, 'reads'>, info: PluginInfo): PluginInfo {
  return client.reads?.has(PLUGIN_SCOPES_READ) ? info : withFirstScopes(info)
}

// The plugins.* and pluginTools.* methods, merged into core's handler table.
export function pluginRpcHandlers(plugins: PluginService | undefined, parts: PluginRpcParts | undefined): Pick<RpcHandlers, PluginRpcMethod> {
  const pageEvents = parts?.pages && pluginPageEventMethods(parts.pages)
  const badges = parts?.badges
  const pluginService = () => {
    if (!plugins) throw new Rejection('plugins-unavailable', '当前 core 不支持插件')
    return plugins
  }
  const pluginTools = () => {
    if (!parts?.tools) throw new Rejection('plugins-unavailable')
    return parts.tools
  }
  const checkins = () => {
    if (!parts?.checkins) throw new Rejection('plugins-unavailable')
    return parts.checkins
  }
  return {
    'plugins.recommended': () => pluginService().recommended(),
    'plugins.installRecommended': ({ id }) => pluginService().installRecommended(id),
    'plugins.market': ({ refresh }) => pluginService().market(refresh),
    'plugins.authorAvatar': async ({ author }) => ({ image: await pluginService().authorAvatar(author) }),
    'plugins.installMarket': ({ id, acceptAccess, approval, keptData }) => pluginService().installMarket(id, acceptAccess, approval, keptData),
    'plugins.list': ({ language }, connection) => {
      const listed = pluginService().list()
      pluginService().rememberLanguage(language)
      return listed.map((info) => pluginInfoFor(connection, info))
    },
    'plugins.state': () => pluginService().state(),
    'plugins.runs': ({ id }) => pluginService().runsNow(id),
    'plugins.setAllOff': ({ off }) => pluginService().setAllOff(off),
    'plugins.checkUpdates': async ({ refresh }, connection) => (await pluginService().checkUpdates(refresh)).map((info) => pluginInfoFor(connection, info)),
    'plugins.install': ({ source, acceptAccess, approval, keptData }) => pluginService().install(source, acceptAccess, approval, keptData),
    'plugins.inspect': ({ source }) => pluginService().inspect(source),
    'plugins.githubPackages': ({ repository }) => pluginService().githubPackages(repository),
    'plugins.update': ({ id, acceptAccess, approval }) => pluginService().update(id, acceptAccess, approval),
    'plugins.setEnabled': async ({ id, enabled }, connection) => {
      const { turnedOff, ...info } = await pluginService().setEnabled(id, enabled)
      return { ...pluginInfoFor(connection, info), ...(turnedOff ? { turnedOff } : {}) }
    },
    'plugins.installDev': ({ path, keptData }) => pluginService().installDev(path, keptData),
    'plugins.inspectDev': ({ path }) => pluginService().inspectDev(path),
    'plugins.resumeEvents': async ({ id }, connection) => pluginInfoFor(connection, await pluginService().resumeEvents(id)),
    'plugins.resumePromptContext': async ({ id }, connection) => pluginInfoFor(connection, await pluginService().resumePromptContext(id)),
    'plugins.resumeMemory': async ({ id }, connection) => pluginInfoFor(connection, await pluginService().resumeMemory(id)),
    'plugins.resumeBeforeTool': async ({ id }, connection) => pluginInfoFor(connection, await pluginService().resumeBeforeTool(id)),
    'plugins.resumeBackground': async ({ id }, connection) => pluginInfoFor(connection, await pluginService().resumeBackground(id)),
    'plugins.reloadDev': ({ id }) => pluginService().reloadDev(id),
    'plugins.inspectVersion': ({ id, version }) => pluginService().inspectVersion(id, version),
    'plugins.rollback': ({ id, version, acceptAccess, approval }) => pluginService().rollback(id, version, acceptAccess, approval),
    'plugins.uninstall': async ({ id, deleteData }) => { await pluginService().uninstall(id, deleteData); return OK },
    'plugins.pageFiles': ({ id, page }) => pluginService().pageFiles(id, page),
    'plugins.styleFiles': ({ id }) => pluginService().styleFiles(id),
    'plugins.pageCall': ({ id, page, method, params, locale, language }, connection) => pluginService().pageCall(id, page, method, params, (tabId) => connection.notify('browser.showTab', { tabId }), language ?? locale),
    'plugins.subscribe': ({ id, page, events }, connection) => {
      if (!pageEvents) throw new Rejection('plugins-unavailable')
      return pageEvents.subscribe(connection, id, page, events)
    },
    'plugins.unsubscribe': ({ id, page }, connection) => { pageEvents?.unsubscribe(connection, id, page); return OK },
    'plugins.settings': ({ id }) => pluginService().settings(id),
    'plugins.command': ({ id, command, args, locale, language }) => pluginService().command(id, command, args, language ?? locale),
    'plugins.saveSettings': ({ id, values }) => pluginService().saveSettings(id, values),
    'plugins.view': ({ id, view, target, locale, language }) => pluginService().view(id, view, target, language ?? locale),
    'plugins.mention': ({ id, locale, language, ...request }) => pluginService().mention(id, request, language ?? locale),
    // Asked by the MCP server a conversation's agent runs. The answer is worked out from the
    // conversation alone, and a call ends with the connection that made it.
    'pluginTools.list': ({ id }) => pluginTools().list(id),
    'pluginTools.call': async ({ id, tool, arguments: args }, connection) => {
      const ended = new AbortController()
      const off = connection.onClose(() => ended.abort())
      try { return await pluginTools().call(id, tool, args, ended.signal) } finally { off() }
    },
    'plugins.badges': () => {
      if (!badges) throw new Rejection('plugins-unavailable')
      return { badges: badges.list() }
    },
    'plugins.pageBadges': () => {
      if (!parts?.pageBadges) throw new Rejection('plugins-unavailable')
      return { badges: parts.pageBadges.list() }
    },
    'plugins.quotas': () => {
      if (!parts?.quotas) throw new Rejection('plugins-unavailable')
      return { quotas: parts.quotas.list() }
    },
    'plugins.checkins': () => ({ checkins: checkins().list() }),
    'plugins.setCheckin': ({ plugin, id, mode, revision }) => checkins().set(plugin, id, mode, revision),
    'plugins.inspectCheckin': ({ plugin, id, force }) => checkins().inspect(plugin, id, force),
    'plugins.claimCheckin': ({ plugin, id, revision, operation }) => checkins().claim(plugin, id, revision, operation)
  }
}
