import { accountsSupported, activeAccount, agentDescriptor, agentMode, forChannels, needsCatalogForMode, type AgentProfile, type ChatCatalog, type ChatPermissionMode, type RpcConnection } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { agentDefaultModelChoice } from './agent-models'
import { confirmQuota, modelText } from './components/AgentQuota'
import { deferredStartSupported, openWithFirstMessage, startOptions } from './components/ConversationActions'
import { perform, readsByInstruction, retryChatSettings, retryEnvironment, startupDeadline } from './core-store'
import { draftModes, modeNeedsBackend, resolveDraftModel, resolveDraftPermissionMode } from './draft-start'
import type { CoreState } from './host-store'
import { coreOf } from './hosts'
import { t } from './i18n'
import { createdOn } from './new-work-host'
import { pinnedAgents } from './pinned-agents'
import { showError } from './window-store'

// The user's own agents to start with, as pinnedAgents tells which are theirs to talk to: the pinned
// ones as pinned, then the rest as the agents page lists them.
export function startableAgents(profiles: Readonly<Record<string, AgentProfile>>, pinnedIds: readonly string[]): AgentProfile[] {
  const pinned = pinnedAgents(pinnedIds, profiles)
  const rest = Object.values(profiles)
    .filter((profile) => profile.archivedAt === null && !forChannels(profile) && !pinned.includes(profile))
    .sort((a, b) => b.updatedAt - a.updatedAt)
  return [...pinned, ...rest]
}

// The one last started from here while it is still offered, else the first.
export function defaultStartAgent(offered: readonly AgentProfile[], last: string | null): AgentProfile | null {
  return offered.find((profile) => profile.id === last) ?? offered[0] ?? null
}

// Whether the start has to say which mode the agent works in. Core starts one the user holds to a
// mode in it, and one that only reads in its agent's reading mode; the user's default for new
// conversations is for a client to apply.
export function startNamesMode(profile: AgentProfile, features: readonly string[]): boolean {
  if (!features.includes('chat-options')) return false
  if (profile.capability === 'readOnly') return !readsByInstruction(features)
  return agentMode(profile) === null || !features.includes('agent-permissions')
}

const WAIT_MS = 30_000

// Resolves once the host has read what the start goes by; false where it could not, or went away.
function settled(host: HostKey, rpc: RpcConnection, read: (state: CoreState) => boolean | null): Promise<boolean> {
  const store = coreOf(host)
  return new Promise((resolve) => {
    let off = () => {}
    const end = (done: boolean) => {
      clearTimeout(timer)
      off()
      resolve(done)
    }
    const timer = setTimeout(() => end(false), WAIT_MS)
    const look = (state: CoreState) => {
      const done = state.rpc === rpc ? read(state) : false
      if (done !== null) end(done)
    }
    off = store.subscribe(look)
    look(store.getState())
  })
}

async function startMode(host: HostKey, rpc: RpcConnection, profile: AgentProfile): Promise<{ mode?: ChatPermissionMode; model?: string | null } | null> {
  const { agent } = profile
  const { features } = rpc
  if (!startNamesMode(profile, features)) return {}
  if (profile.capability === 'readOnly') return { mode: agentDescriptor(agent).readOnlyMode }
  const unread = () => {
    showError(t('OverviewStream.defaultModeUnread'))
    return null
  }
  const store = coreOf(host)
  retryChatSettings(host)
  if (!await settled(host, rpc, ({ chatSettingsStatus }) => chatSettingsStatus === 'loading' ? null : chatSettingsStatus !== 'failed')) return unread()
  const globalDefault = store.getState().chatSettings?.defaultPermissionMode
  const onProvider = Boolean(profile.modelProvider && features.includes('model-providers'))
  const wanted = agentMode(profile) ?? globalDefault
  if (wanted && !onProvider && features.includes('environment') && modeNeedsBackend(agent, wanted)) {
    retryEnvironment(host)
    if (!await settled(host, rpc, ({ environment, environmentLoadFailed }) => environment ? true : environmentLoadFailed ? false : null)) return unread()
  }
  const { environment, accounts, chatSettings } = store.getState()
  const backend = (onProvider ? agentDescriptor(agent).providerBackend : undefined) ?? environment?.checks.find((check) => check.tool === agent)?.runtime?.active ?? null
  let catalog: ChatCatalog | null = null
  if (needsCatalogForMode(agent, wanted, backend, onProvider)) {
    const account = !profile.modelProvider && accounts && accountsSupported(agent) ? activeAccount(accounts, agent) : null
    catalog = await startupDeadline(rpc.call('conversations.chatCatalog', { agent, ...(profile.modelProvider ? { modelProvider: profile.modelProvider } : account ? { account } : {}) }), 'chat catalog timed out', WAIT_MS).catch(() => null)
    if (!catalog) return unread()
  }
  const { modelId } = resolveDraftModel({}, agent, profile.modelProvider, profile, undefined, catalog, agentDefaultModelChoice(agent, profile.modelProvider, chatSettings?.agentDefaultModels))
  const model = catalog?.models.find((each) => each.id === modelId)
  const { mode } = resolveDraftPermissionMode({
    agent, offeredModes: draftModes(agent, model, backend, onProvider, features), profile, issue: false, reused: false, explicitMode: undefined,
    rememberedMode: undefined, investigationMode: null, globalDefault, catalogLoading: false, backend, onProvider
  })
  return { ...(mode ? { mode } : {}), model: modelText(model) }
}

// Starts a conversation with a saved agent as the new-conversation page does with nothing else
// picked, in no project, its first message on the way. Resolves whether the message is in its hands.
export async function startWithAgent(host: HostKey, id: string, text: string, show: (id: string) => void): Promise<boolean> {
  const { rpc, agentProfiles } = coreOf(host).getState()
  const profile = agentProfiles[id]
  if (!rpc || !profile) return false
  const named = await startMode(host, rpc, profile)
  if (!named) return false
  // A start on a provider spends its plan, not the agent's own quota.
  if (!profile.modelProvider && !await confirmQuota(host, profile.agent, named.model ?? profile.model)) return false
  const deferred = deferredStartSupported(host)
  const created = await perform(host, async (connection) => {
    // What was asked or waited for can outlive the connection, or the agent as it was.
    if (connection !== rpc || coreOf(host).getState().agentProfiles[id] !== profile) return null
    return connection.call('conversations.create', {
      agent: profile.agent, profileId: id, projectPaths: [], ...startOptions(host),
      ...(deferred ? { deferStart: true, ...(connection.features.includes('deferred-workspace') ? { deferWorkspace: true } : {}) } : {}),
      ...(named.mode ? { permissionMode: named.mode } : {})
    })
  })
  if (!created) return false
  createdOn(host)
  return openWithFirstMessage(host, created, text, [], deferred, undefined, show)
}
