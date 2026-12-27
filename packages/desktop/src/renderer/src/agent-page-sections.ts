// The sections of a saved agent's page, in the order the page lists them (one being made has only
// its configuration). The list never grows or shrinks with what it has on: each ability
// has one section holding its settings and what it is doing, so nothing moves when it is turned on.
// Its permissions sit with what they govern: the mode beside the agent and model in config, saving
// to memory in memory, delegating unattended beside the agents it may call.
export const AGENT_PAGE_SECTIONS = ['work', 'home', 'routines', 'memory', 'config', 'channels'] as const
export type AgentPageSection = (typeof AGENT_PAGE_SECTIONS)[number]

// Whether this core and this agent can have the section at all (config always can): never whether
// it is empty, which the section says itself.
export type AgentPageSupport = Record<Exclude<AgentPageSection, 'config'>, boolean>

export function agentPageSections(support: AgentPageSupport): AgentPageSection[] {
  return AGENT_PAGE_SECTIONS.filter((section) => section === 'config' || support[section])
}

// A link to a specific section wins. Older hosts may not expose work.
export function agentPageSection(sections: readonly AgentPageSection[], picked: AgentPageSection | null): AgentPageSection {
  if (picked && sections.includes(picked)) return picked
  return sections.includes('work') ? 'work' : 'config'
}
