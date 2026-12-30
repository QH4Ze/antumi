import { z } from 'zod'
import { AgentKind, agentReadiness, agentSetupIdentity, AGENT_KINDS, type Environment, type ModelProvider, type ProviderReadiness } from '@antumi/protocol'

export const SetupProgress = z.object({
  status: z.enum(['new', 'active', 'paused', 'complete', 'dismissed']).catch('new'),
  agent: AgentKind.nullable().catch(null),
  confirmed: z.string().nullable().catch(null),
  sessionChoice: z.enum(['pending', 'resumed', 'skip']).catch('pending')
}).catch({ status: 'new', agent: null, confirmed: null, sessionChoice: 'pending' })
export type SetupProgress = z.infer<typeof SetupProgress>

export type SetupSituation = {
  environment: Environment | null
  disabled: readonly AgentKind[]
  providers: readonly ModelProvider[]
  probes?: ProviderReadiness
  // Whether there is earlier work to bring over.
  bring: 'finding' | 'none' | 'offered'
}

export function initialSetupStatus(guideSeen: boolean, hasWork: boolean): SetupProgress['status'] {
  return guideSeen || hasWork ? 'dismissed' : 'active'
}

export function preferredSetupAgent({ environment, disabled, providers, probes }: SetupSituation): AgentKind | null {
  const known = AGENT_KINDS.filter((agent) => environment?.checks.some((entry) => entry.tool === agent))
  return known.find((agent) => agentReadiness(agent, environment, disabled, providers, probes).state === 'ready')
    ?? known.find((agent) => !disabled.includes(agent) && environment?.checks.some((entry) => entry.tool === agent && entry.status !== 'missing'))
    ?? known[0] ?? null
}

export type SetupStep = 'waiting' | 'agent' | 'bring' | 'done'

// Those a start can be made with: ready as far as can be told, or said to work by the user where it
// cannot be.
export function usableAgents(progress: SetupProgress, { environment, disabled, providers, probes }: Omit<SetupSituation, 'bring'>): AgentKind[] {
  return AGENT_KINDS.filter((agent) => {
    const { state } = agentReadiness(agent, environment, disabled, providers, probes)
    return state === 'ready' || (state === 'unknown-auth' || state === 'authorize-on-use') && progress.confirmed !== null && progress.confirmed === agentSetupIdentity(agent, environment)
  })
}

// Going on with work already under way comes before anything new: right after an agent can run it.
export function setupStep(progress: SetupProgress, situation: SetupSituation): SetupStep {
  if (!situation.environment) return 'waiting'
  if (usableAgents(progress, situation).length === 0) return 'agent'
  if (progress.sessionChoice === 'pending' && situation.bring !== 'none') return 'bring'
  return 'done'
}
