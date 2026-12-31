import path from 'node:path'
import { PLUGIN_BADGES_READ, PLUGIN_CHECKINS_READ, PLUGIN_PAGE_BADGES_READ, PLUGIN_QUOTAS_READ, agentReadiness, quotaTarget, type AgentKind, type AgentUsage, type ChatItem, type Conversation, type PluginInfo, type PullRequestLink, type QuotaAlert, type Task } from '@antumi/protocol'
import type { AgentAccountStore } from './agent-accounts'
import type { AgentProfileService } from './agent-profile-service'
import type { AttachmentStore } from './attachment-store'
import type { BrowserService } from './browser-service'
import type { ChatSettingsStore } from './chat-settings'
import { ConversationProjects } from './conversation-projects'
import type { ConversationService } from './conversation-service'
import type { AgentMemoryService } from './agent-memory-service'
import type { CredentialStore } from './credential-store'
import type { EnvironmentService } from './environment-check'
import type { ModelProviderStore } from './model-providers'
import { pluginAgentMethods } from './plugin-agents'
import { PluginBackgrounds } from './plugin-backgrounds'
import { PluginBadges, PluginPageBadges, pluginBadgeMethods, pluginPageBadgeMethods } from './plugin-badges'
import { PluginCheckinRecords } from './plugin-checkin-records'
import { PluginCheckins } from './plugin-checkins'
import { pluginCardMethods } from './plugin-chat-cards'
import { archiveQuestion, pluginChatItem, pluginConversationMethods } from './plugin-conversations'
import { readyTaskChat } from './plugin-task-chat'
import { PluginData } from './plugin-data'
import { PluginEvents } from './plugin-events'
import { PluginHost } from './plugin-host'
import { pluginModelMethods } from './plugin-model'
import { pluginNotifyMethods, pluginReaders } from './plugin-notify'
import type { PluginOrigins } from './plugin-origins'
import { PluginBeforeTool } from './plugin-before-tool'
import { MessageAdditions } from './message-additions'
import { PluginMemory, type MemoryRoots } from './plugin-memory'
import { PluginPromptContext } from './plugin-prompt-context'
import { pluginPullRequestMethods } from './plugin-pull-requests'
import { PluginQuotas } from './plugin-quotas'
import { PluginRateLimits } from './plugin-rate-limits'
import { pluginRoutineMethods } from './plugin-routines'
import type { PluginRpcParts } from './plugin-rpc-handlers'
import { PluginService } from './plugin-service'
import { PluginSettingsStore } from './plugin-settings'
import { pluginSourceMethods } from './plugin-sources'
import { pluginStorageMethods } from './plugin-storage'
import { pluginBeforeToolScope, pluginTargetRefusal, pluginVisible } from './plugin-targets'
import { pluginTaskMethods } from './plugin-tasks'
import { pluginUsageMethods } from './plugin-usage'
import { pluginRefreshMethods } from './plugin-view-refresh'
import { pluginWorkspaceMethods } from './plugin-workspace'
import type { ProjectRegistry } from './project-registry'
import type { PullRequestService } from './pull-request-service'
import type { PullRequestStore } from './pull-request-store'
import { accountQuickDeps, QuickRequests } from './quick-request'
import type { RoutineService } from './routine-service'
import type { Connection } from './rpc-server'
import type { SmallModelStore } from './small-model-store'
import type { SourceConfigStore } from './source-config'
import type { SourceService } from './source-service'
import type { SourceUpdates } from './source-updates'
import type { SquadService } from './squad-service'
import { taskUserActs, type TaskUserActDeps } from './task-user-acts'
import type { TaskService } from './task-service'
import type { TerminalService } from './terminal-service'
import { stopTurn } from './turn-stop'
import type { UsageAnalytics } from './usage-analytics'
import type { WorktreeService } from './worktree-service'

// What the plugin system reads of core when it starts. Main's own stores, passed narrow.
export type PluginStartDeps = {
  home: string
  // PLUGIN_INTERFACE_VERSION, which engines.antumi is matched against; never the app's version.
  interfaceVersion: string
  credentials: Pick<CredentialStore, 'get' | 'set' | 'delete'>
  sources: SourceService
  sourceConfig: SourceConfigStore
  sourceUpdates: Pick<SourceUpdates, 'setArrivals'>
  browser: Pick<BrowserService, 'pluginSession'>
  tasks: Pick<TaskService, 'find' | 'setCreatedListener'>
  conversations: Pick<ConversationService, 'get' | 'chatPage' | 'setLifecycleListener'>
  // A conversation as stored, null once deleted: what an event about it carries.
  storedConversation(id: string): Conversation | null
  origins: PluginOrigins
  clients(): Iterable<Connection>
  // The plugin listing changed, for clients to hear.
  listChanged(plugins: PluginInfo[]): void
}

// What the host's later method groups read, once the services they call exist.
export type PluginHostDeps = {
  tasks: Pick<TaskService, 'list' | 'find' | 'create' | 'update' | 'changes' | 'diff' | 'checkResumeChat' | 'checkChatSend' | 'resumeChat'> & TaskUserActDeps['tasks']
  automatic(): { takeover(id: string): void; cancelRepairReply(id: string): void } | null | undefined
  squads: Pick<SquadService, 'complete' | 'list' | 'busy' | 'roster' | 'control' | 'runOf'>
  // Where a task's work comes from, for the memory store (memoryApplies).
  taskOrigins: Pick<MemoryRoots, 'outsideTask' | 'taskCaller'>
  memories: Pick<AgentMemoryService, 'projectOf'>
  profiles: Pick<AgentProfileService, 'saved' | 'heldMode' | 'list' | 'cancel' | 'cancelForParent'>
  projects: Pick<ProjectRegistry, 'recent'>
  chatSettings: Pick<ChatSettingsStore, 'current'>
  conversations: Pick<ConversationService, 'setBeforeTool' | 'list' | 'get' | 'chatPage' | 'attend' | 'continue' | 'leaveStaleLaunch' | 'send' | 'create' | 'discardFailed' | 'startModesFor' | 'rename' | 'setArchived' | 'setOption' | 'handoff' | 'interrupt' | 'delegatesOf' | 'addPluginCard' | 'changes' | 'diff' | 'chatCatalog' | 'quickProviderFor'>
  terminals: Pick<TerminalService, 'list'>
  worktrees: Pick<WorktreeService, 'list'>
  sources: Pick<SourceService, 'list' | 'inbox'>
  pullRequests: Pick<PullRequestStore, 'list'>
  // Made with the RPC handlers, after this; null until then.
  pullRequestService(): Pick<PullRequestService, 'locate'> | null
  environment: Pick<EnvironmentService, 'current'>
  modelProviders: Pick<ModelProviderStore, 'list'>
  standingUsage: { list(): readonly AgentUsage[] }
  routines: Pick<RoutineService, 'get' | 'runNow'>
  smallModels: SmallModelStore
  accounts: Pick<AgentAccountStore, 'launch' | 'home' | 'list'>
  analytics: Pick<UsageAnalytics, 'quick'>
  defaultAgent(): AgentKind | null
  attachments: Pick<AttachmentStore, 'putText'>
}

export type PluginSystem = {
  readonly service: PluginService
  // Read from start on, which main calls once core listens.
  readonly quotas: Pick<PluginQuotas, 'start' | 'refresh'>
  // The processes plugins keep, started likewise.
  readonly backgrounds: Pick<PluginBackgrounds, 'start'>
  readonly checkins: Pick<PluginCheckins, 'list' | 'set' | 'inspect' | 'claim'>
  // Second phase: the host's method groups that call services made after the plugins load, and
  // prompt context. Returns what the RPC layer reads.
  attachHost(deps: PluginHostDeps): PluginRpcParts
  // Core's own events, as plugins hear of them.
  chatItems(conversationId: string, items: readonly ChatItem[]): void
  conversationDeleted(id: string): void
  taskDeleted(id: string): void
  taskMoved(before: Task, after: Task): void
  quotaAlert(alert: QuotaAlert): void
  pullRequestsChanged(taskId: string, links: readonly PullRequestLink[]): void
  close(): Promise<void>
}

// Builds the plugin system: stores, host, service, events and schedules. Loads the installed
// plugins, then starts the events they listen to. Contributors join with service.addContributor
// once their store exists.
export async function startPlugins(deps: PluginStartDeps): Promise<PluginSystem> {
  const { home, sources, tasks, conversations, origins } = deps
  // Events and schedules on their way to plugins (plugin-events.ts); made once the plugin service is.
  let events: PluginEvents | undefined
  let promptContext: PluginPromptContext | undefined
  let memory: PluginMemory | undefined
  let beforeTool: PluginBeforeTool | undefined
  let quotas: PluginQuotas | undefined
  let checkins: PluginCheckins | undefined
  let backgrounds: PluginBackgrounds | undefined
  const data = new PluginData(path.join(home, 'plugin-data'))
  const settings = new PluginSettingsStore(path.join(home, 'plugin-settings.json'), deps.credentials)
  await settings.load()
  const badges = new PluginBadges(path.join(home, 'plugin-badges.json'), (change) => {
    for (const client of pluginReaders(deps.clients(), PLUGIN_BADGES_READ)) client.notify('plugins.badgesChanged', change)
  })
  await badges.load()
  const pageBadges = new PluginPageBadges(path.join(home, 'plugin-page-badges.json'), (change) => {
    for (const client of pluginReaders(deps.clients(), PLUGIN_PAGE_BADGES_READ)) client.notify('plugins.pageBadgesChanged', change)
  })
  await pageBadges.load()
  const checkinRecords = new PluginCheckinRecords(path.join(home, 'plugin-checkins.json'))
  await checkinRecords.load()
  // What a plugin's backend may call back into (plugin-host.ts): each group of methods registers here.
  const host = new PluginHost()
  // Each plugin's hourly limits on what it writes (plugin-rate-limits.ts), shared by every group.
  const limits = new PluginRateLimits()
  host.register(pluginStorageMethods(data, limits))
  // What a view, a badge or a view call is about, as a plugin may read it.
  const targets = { task: (id: string) => tasks.find(id), conversation: (id: string) => conversations.get(id) }
  const plugins = new PluginService(path.join(home, 'plugins'), deps.interfaceVersion, sources, deps.sourceConfig, [],
    (list) => {
      deps.listChanged(list)
      events?.rebuild()
      promptContext?.rebuild()
      memory?.rebuild()
      beforeTool?.rebuild()
      quotas?.sync()
      checkins?.sync()
      backgrounds?.sync()
      // Uninstalled, a plugin is no longer allowed to check in; what it claimed is remembered.
      void checkinRecords.retain(new Set(list.map((plugin) => plugin.id))).catch((error: unknown) => console.error(`[plugins] could not forget an uninstalled plugin's check-ins: ${error instanceof Error ? error.message : String(error)}`))
      // A plugin turned off or removed takes its badges with it; all of them turned off together only
      // hides them, as clients show those of plugins that are on.
      badges.retain(new Set(list.filter((plugin) => plugin.ownEnabled ?? plugin.enabled).map((plugin) => plugin.id)))
      const pages = new Map<string, Set<string>>()
      for (const plugin of list) {
        if (!(plugin.ownEnabled ?? plugin.enabled)) continue
        pages.set(plugin.id, new Set(plugin.pages.filter((page) => page.placement !== 'settings').map((page) => page.id)))
      }
      pageBadges.retain(pages)
    }, deps.browser, {
      host, data, settings,
      targets: (manifest, target) => pluginTargetRefusal(targets, manifest, target),
      events: {
        installed: (id) => events?.lifecycle(id, 'plugin.installed', {}),
        updated: (id, previousVersion) => events?.lifecycle(id, 'plugin.updated', { previousVersion }),
        uninstalling: (id) => events?.uninstalling(id) ?? Promise.resolve(),
        reset: (id) => events?.reset(id),
        paused: (id) => events?.paused(id) ?? null,
        learned: () => {
          events?.rebuild()
          promptContext?.rebuild()
          // One that turned out to answer no recall is the store no longer.
          memory?.rebuild()
          beforeTool?.rebuild()
          quotas?.sync()
          checkins?.sync()
        }
      },
      promptContext: { paused: (id) => promptContext?.paused(id) ?? null, reset: (id) => promptContext?.reset(id) },
      memory: { paused: (id) => memory?.paused(id) ?? null, reset: (id) => memory?.reset(id) },
      beforeTool: { paused: (id) => beforeTool?.paused(id) ?? null, reset: (id) => beforeTool?.reset(id) },
      background: { state: (id) => backgrounds?.state(id) ?? null, restart: (id) => backgrounds?.restart(id) }
    })
  await plugins.load()
  const started = new PluginEvents({
    targets: () => plugins.eventTargets(), manifestOf: (id) => plugins.enabledManifest(id), deliverEvents: (id, batch, signal) => plugins.deliverEvents(id, batch, signal),
    deliverSchedule: (id, schedule) => plugins.deliverSchedule(id, schedule), changed: () => plugins.refresh()
  })
  events = started
  started.rebuild()
  const quotaReads = new PluginQuotas({
    targets: () => plugins.quotaTargets(), read: (id, quota, signal) => plugins.readQuota(id, quota, signal),
    // First, so no client is shown a new account's numbers beside the old one's check-in.
    identified: () => checkins?.publish(),
    changed: (list) => { for (const client of pluginReaders(deps.clients(), PLUGIN_QUOTAS_READ)) client.notify('plugins.quotasChanged', { quotas: list }) }
  })
  quotas = quotaReads
  const dailyCheckins = new PluginCheckins({
    targets: () => plugins.checkinTargets(), inspect: (id, checkin, signal) => plugins.inspectCheckin(id, checkin, signal),
    claim: (id, checkin, claim, gate, signal) => plugins.claimCheckin(id, checkin, claim, gate, signal),
    quotas: quotaReads, records: checkinRecords,
    changed: (list) => { for (const client of pluginReaders(deps.clients(), PLUGIN_CHECKINS_READ)) client.notify('plugins.checkinsChanged', { checkins: list }) }
  })
  checkins = dailyCheckins
  dailyCheckins.sync()
  const kept = new PluginBackgrounds({ targets: () => plugins.backgroundTargets(), run: (id, signal) => plugins.runBackground(id, signal), changed: () => plugins.refresh() })
  backgrounds = kept
  // Listeners that raise nothing until the events exist, so they are set only now.
  sources.setArrivals({
    listening: () => started.listening('source.itemArrived'),
    arrived: (provider, instance, keys) => { for (const key of keys) started.emit('source.itemArrived', () => ({ key: `${provider}/${instance}/${key}`, data: { provider, instance, key } })) }
  })
  deps.sourceUpdates.setArrivals({
    listening: () => started.listening('source.commentArrived'),
    arrived: ({ provider, instance, key }) => started.emit('source.commentArrived', () => ({ key: `${provider}/${instance}/${key}`, data: { provider, instance, key } }))
  })
  // A conversation is held to what a plugin may read (pluginVisible); one a plugin itself
  // sent into raises no turn.ended or request.waiting for it, the others hear of it.
  conversations.setLifecycleListener({
    created: (conversation) => started.emit('conversation.created', () => ({ key: conversation.id, data: { conversationId: conversation.id, taskId: conversation.taskId ?? null }, conversation })),
    archived: (conversation) => started.emit('conversation.archived', () => ({ key: conversation.id, data: { conversationId: conversation.id, taskId: conversation.taskId ?? null }, conversation }))
  })
  tasks.setCreatedListener((task) => started.emit('task.created', () => ({ key: task.id, data: { taskId: task.id } })))

  return {
    service: plugins,
    quotas: quotaReads,
    checkins: dailyCheckins,
    backgrounds: kept,
    attachHost(core: PluginHostDeps): PluginRpcParts {
      const { chatSettings, profiles } = core
      // A plugin's reads and writes of Antumi's own data (plugin-host-records.ts), each group under its
      // scopes; writes are held to the user's own rules and to each plugin's hourly limits.
      // A plugin's start and accept are the user's own (rpc-handlers' tasks.start and tasks.move to done).
      const taskActs = taskUserActs({ tasks: core.tasks, automatic: core.automatic, squads: core.squads })
      host.register(pluginTaskMethods({
        list: () => core.tasks.list(), find: (id) => core.tasks.find(id), profileName: (id) => profiles.saved(id)?.name ?? null, recentProjects: () => core.projects.recent(), pickedFolders: (id) => plugins.folders(id),
        profileAgent: (id) => profiles.saved(id)?.agent ?? null, disabledAgents: () => chatSettings.current().disabledAgents ?? [],
        create: (fields, plugin) => core.tasks.create(fields, undefined, undefined, plugin),
        start: (id) => taskActs.start(id, false),
        complete: (id) => taskActs.move(id, 'done'),
        update: async (id, fields) => taskActs.takeover(id, () => core.tasks.update({ id, ...fields })),
        started: (task) => core.tasks.isLaunching(task.id) || core.squads.busy(task.id),
        limits
      }))
      host.register(pluginConversationMethods({
        chats: core.conversations, origins, profiles, settings: () => chatSettings.current(), recentProjects: () => core.projects.recent(), pickedFolders: (id) => plugins.folders(id), limits,
        readyTask: (taskId, id) => readyTaskChat({ tasks: core.tasks, chats: core.conversations, takeover: taskActs.takeover }, taskId, id),
        // As rpc-handlers' conversations.interrupt.
        interrupt: async (id) => {
          core.automatic()?.cancelRepairReply(id)
          await stopTurn({ conversations: core.conversations, profiles, squads: core.squads }, id)
        },
        archiveQuestion: (id) => archiveQuestion({ delegatesOf: (ids) => core.conversations.delegatesOf(ids), terminals: () => core.terminals.list(), worktrees: (ids) => core.worktrees.list(ids) }, id)
      }))
      host.register(pluginWorkspaceMethods({
        task: (id) => core.tasks.find(id), conversation: (id) => core.conversations.get(id),
        taskChanges: (id) => core.tasks.changes(id), taskDiff: (id, project, file) => core.tasks.diff(id, project, file),
        conversationChanges: (id) => core.conversations.changes(id), conversationDiff: (id, project, file) => core.conversations.diff(id, project, file),
        pullRequests: (taskId) => core.pullRequests.list(taskId)
      }))
      host.register(pluginPullRequestMethods({ locate: async (url) => await core.pullRequestService()?.locate(url) ?? null, limits }))
      host.register(pluginSourceMethods({ list: () => core.sources.list(), inbox: (provider, instance) => core.sources.inbox(provider, instance), tasks: () => core.tasks.list() }))
      host.register(pluginAgentMethods({ readiness: (agent) => agentReadiness(agent, core.environment.current(), chatSettings.current().disabledAgents ?? [], core.modelProviders.list()), profiles: () => profiles.list(), squads: () => core.squads.list(), catalog: (agent, provider) => core.conversations.chatCatalog(agent, provider), defaultModel: (agent) => chatSettings.current().agentDefaultModels?.[agent]?.model ?? null, limits }))
      host.register(pluginUsageMethods({ standing: () => core.standingUsage.list() }))
      host.register(pluginRoutineMethods({ exists: (id) => core.routines.get(id) !== null, runNow: (id) => core.routines.runNow(id), limits }))
      host.register(pluginModelMethods({
        quick: new QuickRequests(accountQuickDeps((agent) => core.conversations.chatCatalog(agent), core.smallModels, core.accounts, (facts) => core.analytics.quick(facts))),
        smallJobModel: (agent) => chatSettings.current().titleModels?.[agent], defaultAgent: core.defaultAgent,
        quickProvider: (id, agent) => core.conversations.quickProviderFor(id, agent),
        disabledAgents: () => chatSettings.current().disabledAgents ?? [], limits
      }))
      host.register(pluginNotifyMethods({ clients: deps.clients, task: (id) => core.tasks.find(id), conversation: (id) => core.conversations.get(id), limits }))
      // What plugins show of their own: views changing, badges and chat cards (plugin-views.ts).
      host.register(pluginRefreshMethods({ clients: deps.clients, limits }))
      host.register(pluginBadgeMethods({ ...targets, badges, limits }))
      host.register(pluginPageBadgeMethods({ badges: pageBadges, limits }))
      host.register(pluginCardMethods({ chats: core.conversations, limits }))
      // Context plugins add to what the user sends, counted against the same hourly message limit.
      const context = new PluginPromptContext({
        targets: () => plugins.promptContextTargets(),
        ask: (id, conversationId, text, signal) => plugins.askPromptContext(id, conversationId, text, signal),
        conversation: (id) => core.conversations.get(id), limits,
        putText: (conversationId, text) => core.attachments.putText(conversationId, text),
        changed: () => plugins.refresh()
      })
      promptContext = context
      context.rebuild()
      const projectsOf = new ConversationProjects({ get: (id) => core.conversations.get(id), resolve: (conversation) => core.memories.projectOf(conversation) })
      const store = new PluginMemory({
        store: () => plugins.memoryStore(),
        recall: (id, ask, signal) => plugins.recallMemory(id, ask, signal),
        remember: (id, ask, signal) => plugins.rememberMessage(id, ask, signal),
        project: (id) => projectsOf.of(id),
        roots: { conversation: (id) => core.conversations.get(id), squadRun: (id) => core.squads.runOf(id), ...core.taskOrigins }, limits,
        putText: (conversationId, text) => core.attachments.putText(conversationId, text),
        changed: () => plugins.refresh()
      })
      memory = store
      store.rebuild()
      // Plugins asked before an agent acts, in the conversations they may know of.
      const hook = new PluginBeforeTool({
        targets: () => plugins.beforeToolTargets(),
        ask: (id, call, signal) => plugins.askBeforeTool(id, call, signal),
        scope: (id) => { const conversation = deps.storedConversation(id); return conversation === null ? 'hidden' : pluginBeforeToolScope(conversation) },
        limits, changed: () => plugins.refresh()
      })
      beforeTool = hook
      hook.rebuild()
      core.conversations.setBeforeTool({
        get size() { return hook.size },
        kinds: (conversation) => { const scope = pluginBeforeToolScope(conversation); return scope === 'hidden' ? [] : hook.kinds(scope) },
        ask: (call) => hook.ask(call),
        sending: (plugin, conversationId, ref) => origins.recordMessage(plugin, conversationId, ref)
      })
      return { origins, badges, pageBadges, quotas: quotaReads, checkins: dailyCheckins, pages: started, promptContext: context, memory: store, additions: new MessageAdditions(context, store), beforeTool: hook }
    },
    // A turn that ended and a request that waits, as plugins hear of them. Neither reaches the plugin
    // whose own message started the turn. Looked at only where some plugin listens.
    chatItems(conversationId, items) {
      if (!started.listening('turn.ended') && !started.listening('request.waiting')) return
      for (const item of items) {
        if (item.kind === 'turn') {
          started.emit('turn.ended', () => {
            const conversation = deps.storedConversation(conversationId)
            const turn = pluginChatItem(item, () => null)
            if (!conversation || turn?.kind !== 'turn') return null
            return {
              key: conversationId, conversation, skip: origins.turnPlugin(conversationId, item.id),
              data: { conversationId, taskId: conversation.taskId ?? null, outcome: turn.state, failure: turn.failure, durationMs: turn.durationMs, usage: turn.usage }
            }
          })
        } else if ((item.kind === 'approval' || item.kind === 'question') && item.resolution === null && !(item.kind === 'question' && item.async)) {
          started.emit('request.waiting', () => {
            const conversation = deps.storedConversation(conversationId)
            if (!conversation) return null
            // The turn it is raised in is the one the newest user message began.
            const sent = origins.involves(conversationId) ? conversations.chatPage(conversationId).items.findLast((each) => each.kind === 'user' && each.id.startsWith('u:')) : undefined
            return {
              key: `${conversationId}|${item.requestId}`, conversation, skip: sent ? origins.messagePlugin(conversationId, sent.id.slice(2)) : null,
              data: { conversationId, taskId: conversation.taskId ?? null, kind: item.kind }
            }
          })
        }
      }
    },
    conversationDeleted(id) { badges.forget({ kind: 'conversation', id }) },
    taskDeleted(id) {
      started.emit('task.deleted', () => ({ key: id, data: { taskId: id } }))
      badges.forget({ kind: 'task', id })
    },
    taskMoved(before, after) {
      started.emit('task.statusChanged', () => ({ key: after.id, data: { taskId: after.id, before: before.status, after: after.status } }))
    },
    quotaAlert(alert) {
      started.emit('quota.alert', () => ({
        key: `${quotaTarget(alert)}|${alert.window}|${alert.model ?? ''}`,
        data: { agent: alert.target.kind === 'agent' ? alert.target.agent : null, window: alert.window, model: alert.model, level: alert.level, resetsAt: alert.resetsAt }
      }))
    },
    pullRequestsChanged(taskId, links) {
      started.emit('pullRequest.changed', () => {
        const pullRequests = links.map((link) => ({ number: link.number, state: link.status?.state ?? null, draft: link.status?.draft ?? null }))
        return { key: taskId, data: { taskId, pullRequests }, same: JSON.stringify(pullRequests) }
      })
    },
    async close() {
      started.close()
      await kept.close()
      await dailyCheckins.stop()
      await quotaReads.stop()
      await plugins.close()
      await badges.close()
      await pageBadges.close()
    }
  }
}
