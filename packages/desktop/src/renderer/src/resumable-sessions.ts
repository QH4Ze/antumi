import { agentReadiness, type AgentKind, type Environment, type ExternalSession, type ModelProvider, type ProviderReadiness } from '@antumi/protocol'

const RESUMABLE_SHOWN = 3

export const sessionProjectPath = (session: ExternalSession): string => session.projectGroupPath ?? session.cwd
export const newestFirst = (sessions: readonly ExternalSession[]): ExternalSession[] => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)

// An agent that can take a session up again: installed, on, and not known to be signed out.
export function canResume(agent: AgentKind, environment: Environment | null, disabled: readonly AgentKind[], providers: readonly ModelProvider[], probes?: ProviderReadiness): boolean {
  const { state } = agentReadiness(agent, environment, disabled, providers, probes)
  return state === 'ready' || state === 'unknown-auth' || state === 'authorize-on-use'
}

// The newest few to go on with, one per project: a dozen sessions in one project must not crowd out
// the others.
export function sessionsToResume(sessions: readonly ExternalSession[]): ExternalSession[] {
  const projects = new Set<string>()
  return newestFirst(sessions).filter((session) => {
    const project = sessionProjectPath(session)
    if (projects.has(project)) return false
    projects.add(project)
    return true
  }).slice(0, RESUMABLE_SHOWN)
}
