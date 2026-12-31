import { agentDescriptor, type AgentKind, type ConnectorInfo, type Conversation, type Environment, type Task } from '@antumi/protocol'
import { useCore } from './core-store'
import { coreOf, hostOf } from './hosts'
import { getLocale } from './i18n'
import { agentLabel } from './labels'

// What the user sees an agent as: its own name and mark, or those of the connector standing for it.
// Everything that shows who ran, or would run, takes them from here.
export type AgentIdentity = { label: string; icon?: string }

// A conversation, a stage or a turn: the agent, and the backend it recorded.
type Ran = { agent: AgentKind; backend?: string | null }

export function connectorLabel(info: ConnectorInfo): string {
  return getLocale() === 'en' ? info.labelEn ?? info.label : info.label
}

const connectorOf = ({ agent, backend }: Ran, environment: Environment | null): ConnectorInfo | null =>
  backend && agentDescriptor(agent).dynamicBackends ? environment?.connectors?.find((each) => each.id === backend) ?? null : null

const identityOf = (agent: AgentKind, connector: ConnectorInfo | null): AgentIdentity =>
  connector ? { label: connectorLabel(connector), icon: connector.icon } : { label: agentLabel(agent) }

// Who ran it. One whose connector was removed goes by the kind's name.
export function useAgentIdentity(ran: Ran): AgentIdentity {
  return identityOf(ran.agent, useCore((s) => connectorOf(ran, s.environment)))
}

// The same outside a component, on the conversation's own host.
export function conversationAgentLabel(conversation: Pick<Conversation, 'id' | 'agent' | 'backend'>): string {
  return identityOf(conversation.agent, connectorOf(conversation, coreOf(hostOf(conversation.id)).getState().environment)).label
}

const activeBackend = (agent: AgentKind, environment: Environment | null): string | null =>
  environment?.checks.find((check) => check.tool === agent)?.runtime?.active ?? null

// The agent new work would run on: for a kind the user adds to, the one it would start.
export function newAgentIdentity(agent: AgentKind, environment: Environment | null): AgentIdentity {
  return identityOf(agent, connectorOf({ agent, backend: activeBackend(agent, environment) }, environment))
}

// Who works on a task, or would once it starts; null while it is given to no one agent.
export function useTaskAgentIdentity({ agent, conversationId }: Pick<Task, 'agent' | 'conversationId'>): AgentIdentity | null {
  const connector = useCore((s) => {
    if (!agent) return null
    const ran = conversationId ? s.conversations[conversationId] : undefined
    return connectorOf(ran?.agent === agent ? ran : { agent, backend: activeBackend(agent, s.environment) }, s.environment)
  })
  return agent && identityOf(agent, connector)
}

export type AgentNames = { label: (agent: AgentKind) => string; icon: (agent: AgentKind) => string | undefined }

export function useNewAgentNames(): AgentNames {
  const environment = useCore((s) => s.environment)
  return { label: (agent) => newAgentIdentity(agent, environment).label, icon: (agent) => newAgentIdentity(agent, environment).icon }
}
