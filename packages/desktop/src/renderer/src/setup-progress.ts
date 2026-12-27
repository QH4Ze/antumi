import { z } from 'zod'
import { AgentKind, agentReadiness, agentSetupIdentity, AGENT_KINDS, type Environment, type ModelProvider, type ProviderReadiness, type SourceDescriptor } from '@antumi/protocol'

export const SetupProgress = z.object({
  status: z.enum(['new', 'active', 'paused', 'complete', 'dismissed']).catch('new'),
  agent: AgentKind.nullable().catch(null),
  confirmed: z.string().nullable().catch(null),
  sourceChoice: z.enum(['pending', 'configure', 'skip']).catch('pending'),
  sessionChoice: z.enum(['pending', 'resumed', 'skip']).catch('pending')
}).catch({ status: 'new', agent: null, confirmed: null, sourceChoice: 'pending', sessionChoice: 'pending' })
export type SetupProgress = z.infer<typeof SetupProgress>

export type SetupSituation = {
  environment: Environment | null
  disabled: readonly AgentKind[]
  providers: readonly ModelProvider[]
  sources: readonly SourceDescriptor[] | null
  probes?: ProviderReadiness
  // Where bringing earlier work over stands: what there is to bring, or what just came in.
  bring: 'finding' | 'none' | 'offered' | 'brought'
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

export function configuredSources(sources: readonly SourceDescriptor[]): SourceDescriptor[] {
  return sources.filter((source) => source.instances.some((instance) => instance.credential.configured
    && source.settings.every((field) => !field.required || Boolean(instance.settings[field.key]?.trim()))))
}

export type SetupStep = 'waiting' | 'agent' | 'bring' | 'result' | 'sources' | 'done'

// Going on with work already under way comes before anything new: right after an agent can run it.
export function setupStep(progress: SetupProgress, situation: SetupSituation): SetupStep {
  if (!situation.environment || situation.sources === null) return 'waiting'
  const agent = progress.agent ?? preferredSetupAgent(situation)
  if (!agent) return 'agent'
  const readiness = agentReadiness(agent, situation.environment, situation.disabled, situation.providers, situation.probes)
  const confirmed = (readiness.state === 'unknown-auth' || readiness.state === 'authorize-on-use')
    && progress.confirmed !== null && progress.confirmed === agentSetupIdentity(agent, situation.environment)
  if (readiness.state !== 'ready' && !confirmed) return 'agent'
  if (situation.bring === 'brought') return 'result'
  if (progress.sessionChoice === 'pending' && situation.bring !== 'none') return 'bring'
  return progress.sourceChoice === 'skip' || configuredSources(situation.sources).length > 0 ? 'done' : 'sources'
}

// Which of how many the step is, by the steps this visit has shown; the last asks about task sources.
export function setupPosition(step: SetupStep, shown: ReadonlySet<SetupStep>): { current: number; total: number } | null {
  const steps: SetupStep[] = [...(shown.has('agent') ? ['agent' as const] : []), ...(shown.has('bring') || shown.has('result') ? ['bring' as const, 'result' as const] : []), 'sources']
  const at = steps.indexOf(step)
  return at < 0 || steps.length === 1 ? null : { current: at + 1, total: steps.length }
}
