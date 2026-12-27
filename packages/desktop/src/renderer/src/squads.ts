import { useEffect } from 'react'
import { agentDescriptor, agentSupportsReadOnly, agentModeText, DelegationMode, restorePermissionMode, squadMemberMode, squadMemberOwnMode, squadReadOnlyIssues, startModes, type AgentKind, type ChatPermissionMode, type AgentProfile, type Squad, type SquadFields, type SquadMember, type SquadReadOnlyIssue, type SquadRun } from '@antumi/protocol'
import { perform, useCore, useHostKey } from './core-store'
import { selectSquad, useWindow } from './window-store'
import { isPluginPanel } from './utility-panel-order'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { replaySummaryChanges } from './attention-summaries'
import { getLocale, t } from './i18n'
import { agentLabel } from './labels'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

// Mirrors SquadService.resolve: linked roles supply the engine, provider and model while each squad slot keeps its name and capability.
export function resolveSquadMembers(members: readonly SquadMember[], profiles: Readonly<Record<string, AgentProfile>>): SquadMember[] {
  return members.map((member) => {
    const profile = member.profileId ? profiles[member.profileId] : undefined
    if (!profile) return member
    return { ...member, agent: profile.agent, model: profile.model, effort: profile.effort, modelProvider: profile.modelProvider }
  })
}

export function resolveSquadRoster(squad: Pick<Squad, 'members' | 'leaderId'>, profiles: Readonly<Record<string, AgentProfile>>): SquadMember[] {
  return resolveSquadMembers(squad.members, profiles)
}

// The members with one non-leader seat moved onto another's place: the leader keeps its slot in the
// list, the rest take the row's new order. Null when either id is not a member or both are one.
export function reorderSquadMembers(members: readonly SquadMember[], leaderId: string, fromId: string, toId: string): SquadMember[] | null {
  const others = members.filter((member) => member.id !== leaderId)
  const from = others.findIndex((member) => member.id === fromId)
  const to = others.findIndex((member) => member.id === toId)
  if (from < 0 || to < 0 || from === to) return null
  const next = [...others]
  const [moved] = next.splice(from, 1)
  if (!moved) return null
  next.splice(to, 0, moved)
  // The leader keeps its slot; every other slot takes the next seat of the row's new order.
  const queue = [...next]
  return members.map((member) => (member.id === leaderId ? member : queue.shift() ?? member))
}

export function defaultSquadMembers(installed: readonly AgentKind[], providerFor: (agent: AgentKind) => string | null, labels: {
  leader: string; leaderRole: string; developer: string; developerRole: string; reviewer: string; reviewerRole: string
}, createId: () => string = () => crypto.randomUUID()): SquadMember[] {
  const [leader = 'claude', reviewer = leader] = installed.filter(agentSupportsReadOnly)
  const developer = installed[0] ?? 'claude'
  return [
    { id: createId(), name: labels.leader, agent: leader, modelProvider: providerFor(leader), model: null, effort: null, role: labels.leaderRole, capability: 'readOnly' },
    { id: createId(), name: labels.developer, agent: developer, modelProvider: providerFor(developer), model: null, effort: null, role: labels.developerRole, capability: 'develop' },
    { id: createId(), name: labels.reviewer, agent: reviewer, modelProvider: providerFor(reviewer), model: null, effort: null, role: labels.reviewerRole, capability: 'readOnly' }
  ]
}

export function defaultAddedMember(installed: readonly AgentKind[], providerFor: (agent: AgentKind) => string | null, name: string, createId: () => string = () => crypto.randomUUID()): SquadMember {
  const reader = installed.find(agentSupportsReadOnly)
  const agent = reader ?? installed[0] ?? 'claude'
  return { id: createId(), name, agent, modelProvider: providerFor(agent), model: null, effort: null, role: '', capability: reader ? 'readOnly' : 'develop' }
}

// Each developer of a team with the mode it works in, as core settles it when the team starts with
// leave to bypass, which a launch gives (squadMemberMode). runtimeOf: the backend an agent runs on
// here; onProvider: whether a member runs on a model provider. Whether its model takes auto is not
// known without its catalog, so a pick of auto, which core checked on save, counts as offered.
export function squadMemberModes(squad: Pick<Squad, 'members' | 'leaderId'>, profiles: Readonly<Record<string, AgentProfile>>,
  runtimeOf: (agent: AgentKind) => string | null, onProvider: (member: SquadMember) => boolean): { member: SquadMember; mode: ChatPermissionMode }[] {
  return squad.members.filter((member) => member.id !== squad.leaderId && member.capability === 'develop').map((each) => {
    const profile = each.profileId ? profiles[each.profileId] : undefined
    const member = profile ? { ...resolveSquadMembers([each], profiles)[0]!, profile } : each
    const provider = onProvider(member)
    const offered = startModes(member.agent, undefined, (provider ? agentDescriptor(member.agent).providerBackend : undefined) ?? runtimeOf(member.agent), provider)
    const own = squadMemberOwnMode(member)
    return { member, mode: squadMemberMode(member, own === 'auto' && agentDescriptor(member.agent).capabilities.autoMode && !offered.includes('auto') ? [...offered, own] : offered) }
  })
}

// What a developer's pick settles to in the team's form: kept while its agent offers it, a common
// name read as the agent's own (a team saved before it had one), else the agent's default.
export function squadFormMode(member: Pick<SquadMember, 'agent' | 'permissionMode' | 'profile'>, offered: readonly ChatPermissionMode[]): ChatPermissionMode {
  const picked = member.permissionMode ? restorePermissionMode(member.agent, member.permissionMode) : null
  return squadMemberMode({ ...member, permissionMode: picked && offered.includes(picked) ? picked : null }, offered)
}

// A developer's mode in the words teams use, or its agent's own for one only that agent has.
export function squadMemberModeLabel(agent: AgentKind, mode: ChatPermissionMode): string {
  return DelegationMode.safeParse(mode).success ? squadModeLabel(mode) : agentModeText(agent, mode, getLocale())?.label ?? mode
}

export function squadModeLabel(mode: ChatPermissionMode): string {
  return mode === 'ask' ? t('ChatPlan.askEachTime') : mode === 'acceptEdits' ? t('ChatPlan.acceptEditsAutomatically') : mode === 'bypass' ? t('ChatPlan.allowEverything') : t('SquadLaunchDialog.automatic')
}

// Tracks explicit per-squad permission writes (including same-value writes) so a slow launch
// response cannot overwrite a newer choice switched from the live run panel during setup.
const squadModeWrites = new Map<string, number>()

export function squadModeVersion(squadId: string): number {
  return squadModeWrites.get(squadId) ?? 0
}

export function rememberSquadMode(host: HostKey | null, squadId: string, mode: ChatPermissionMode): void {
  squadModeWrites.set(squadId, squadModeVersion(squadId) + 1)
  setHostPreference(host, 'squadModes', { ...useHostPreferences.of(host).getState().squadModes, [squadId]: mode })
}

// A squad that started shows its run beside the task's chat, if the user is still there; an open
// tool panel (terminal, browser…) is left in place, as the user may be watching setup in it.
export function showSquadRun(taskId: string): void {
  const state = useWindow.getState()
  if (state.section !== 'tasks' || state.selectedId !== taskId || state.view !== 'chat') return
  const toolOpen = state.browserPanelOpen || state.terminalPanelOpen || state.portsPanelOpen || state.filesPanelOpen || state.gitPanelOpen || state.devicesPanelOpen || state.utilityPanelOrder.some(isPluginPanel)
  useWindow.setState({ taskInspectorTab: 'squad', ...(toolOpen ? {} : { inspectorOpen: true }) })
}

export function squadReadOnlyIssueText(issue: SquadReadOnlyIssue): string {
  return t('SquadLaunchDialog.memberReadOnlyUnsupported', {
    name: issue.memberName, agent: agentLabel(issue.agent)
  })
}

export async function saveSquad(host: HostKey, fields: SquadFields, id?: string, shouldOpen: () => boolean = () => true, onError?: (message: string) => void): Promise<Squad | null> {
  const squad = await perform(host, (rpc) => id ? rpc.call('squads.update', { id, ...fields }) : rpc.call('squads.create', fields), onError)
  if (squad) {
    coreOf(host).setState((state) => ({ squads: { ...state.squads, [squad.id]: squad } }))
    if (shouldOpen()) selectSquad(squad.id)
  }
  return squad
}

export function useSquadRuns(taskId: string): SquadRun[] {
  const host = useHostKey()
  const rpc = useCore((state) => state.rpc)
  const runs = useCore((state) => state.squadRuns)
  useEffect(() => {
    if (!rpc?.features.includes('squads')) return
    let current = true
    const changes = new Map<string, SquadRun | null>()
    const off = rpc.on('squads.runChanged', ({ run }) => { if (run.taskId === taskId) changes.set(run.id, run) })
    void rpc.call('squads.runs', { id: taskId }).then((list) => {
      if (!current) return
      coreOf(host).setState((state) => ({ squadRuns: { ...state.squadRuns, ...replaySummaryChanges(list, changes) } }))
    }, (error: unknown) => {
      if (current) useWindow.setState({ error: error instanceof Error ? error.message : String(error) })
    }).finally(off)
    return () => { current = false; off() }
  }, [rpc, taskId, host])
  return Object.values(runs).filter((run) => run.taskId === taskId).sort((a, b) => b.createdAt - a.createdAt)
}

// What keeps a team's read-only member off its agent kind: nothing on a core that holds them
// to their role by their instructions (feature read-only-by-instruction); else a kind with no read-only mode.
export function squadSeatIssues(squad: Pick<Squad, 'members' | 'leaderId'>, byInstruction: boolean): SquadReadOnlyIssue[] {
  return byInstruction ? [] : squadReadOnlyIssues(squad)
}
export function readOnlySeat(agent: AgentKind, byInstruction: boolean): boolean {
  return byInstruction || agentSupportsReadOnly(agent)
}
