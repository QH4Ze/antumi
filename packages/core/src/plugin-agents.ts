import { AGENT_KINDS, agentDescriptor, PLUGIN_MODELS_LIMIT, type AgentKind, type AgentProfile, type AgentReadiness, type ChatCatalog, type PluginAgentModels, type PluginAgents, type Squad } from '@antumi/protocol'
import type { PluginHostHandlers } from './plugin-host'
import type { PluginRateLimits } from './plugin-rate-limits'
import { Rejection } from './rejection'

// Agents not on this machine are left out: a plugin is told of what the user could start.
const ABSENT = new Set<AgentReadiness['state']>(['checking', 'unsupported', 'missing', 'cli-missing'])

// The one place agents, saved agents and teams become what a plugin reads: names and kinds, never
// instructions, accounts, providers or keys.
export function pluginAgents(readiness: (agent: AgentKind) => AgentReadiness, profiles: readonly AgentProfile[], squads: readonly Squad[]): PluginAgents {
  return {
    agents: AGENT_KINDS.flatMap((kind) => {
      const { state } = readiness(kind)
      return ABSENT.has(state) ? [] : [{ kind, label: agentDescriptor(kind).label, ready: state === 'ready', disabled: state === 'disabled' }]
    }),
    saved: profiles.filter((profile) => profile.archivedAt === null).map((profile) => ({ id: profile.id, name: profile.name, agent: profile.agent, model: profile.model, capability: profile.capability })),
    teams: squads.filter((squad) => squad.archivedAt === null).map((squad) => ({ id: squad.id, name: squad.name }))
  }
}

// kept: the model the user set for it, which a new conversation starts on ahead of the agent's own
// default. Left out of the answer where the list no longer has it.
export function pluginAgentModels(catalog: ChatCatalog | null, kept: string | null): PluginAgentModels {
  const models = catalog?.models ?? []
  const starts = models.find((model) => model.id === kept) ?? models.find((model) => model.isDefault)
  return {
    models: models.slice(0, PLUGIN_MODELS_LIMIT).map(({ id, label, description }) => ({ id, label: label.slice(0, 200), description: description?.slice(0, 500) ?? null })),
    default: starts?.id ?? null
  }
}

export type PluginAgentDeps = {
  readiness(agent: AgentKind): AgentReadiness
  profiles(): readonly AgentProfile[]
  squads(): readonly Squad[]
  catalog(agent: AgentKind, providerId?: string): Promise<ChatCatalog | null>
  // The model the user set for new conversations of an agent.
  defaultModel(agent: AgentKind): string | null
  limits: Pick<PluginRateLimits, 'take'>
}

export function pluginAgentMethods(deps: PluginAgentDeps): PluginHostHandlers {
  return {
    'agents.list': async () => pluginAgents((agent) => deps.readiness(agent), deps.profiles(), deps.squads()),
    'agents.models': async (params, { manifest }) => {
      const profile = 'profileId' in params ? deps.profiles().find((each) => each.id === params.profileId && each.archivedAt === null) : null
      if (profile === undefined) throw new Rejection('profile-not-found', '没有这个已保存的智能体')
      const agent = 'agent' in params ? params.agent : profile?.agent
      if (!agent) throw new Rejection('invalid-params')
      // Hearing the models may start the agent, which is not to happen for one that is off or away.
      const { state } = deps.readiness(agent)
      if (state === 'disabled') throw new Rejection('agent-disabled', '这个智能体已被停用')
      if (ABSENT.has(state)) throw new Rejection('agent-unavailable', '这台电脑上用不了这个智能体')
      deps.limits.take(manifest.id, 'agentModels')
      const provider = profile?.modelProvider ?? undefined
      return pluginAgentModels(await deps.catalog(agent, provider), profile?.model ?? (provider ? null : deps.defaultModel(agent)))
    }
  }
}
