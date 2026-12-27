import { agentDescriptor, AgentKind, checkRoutineProfile, PRECHECK_TIMEOUT_SECONDS, takesWork, type ChatImage, type UnattendedMode, type Routine, type RoutineAgent, type RoutineConversationMode, type RoutineFields, type RoutineSchedule } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { counterpart, moveChatImages, moveProjects, routeThere } from './host-change'
import { useHostPreferences } from './host-preferences'
import { hostsReady } from './host-ready'
import { coreOf } from './hosts'
import { currentInstalledAgents } from './installed-agents'
import { agentLabel } from './labels'
import type { RoutineTemplate } from './routine-templates'

// What the routine form holds, and the same form set to another host.

// A saved agent among the picker's values, which are otherwise the bare agents' own names.
export const PROFILE = 'profile:'
// A team among the handoff picker's values, named as a saved agent is: `${SQUAD}<id>`.
export const SQUAD = 'squad:'
// A handoff's target as the picker names it, null for none (feature routine-handoff).
export function handoffValueOf(handoff: Routine['handoff']): string | null {
  if (!handoff) return null
  if (handoff.kind === 'agent') return handoff.agent
  if (handoff.kind === 'profile') return `${PROFILE}${handoff.profileId}`
  return `${SQUAD}${handoff.squadId}`
}

export type RoutineDraft = {
  title: string
  text: string
  images: readonly ChatImage[]
  conversationMode: RoutineConversationMode
  profileId: string | null
  readOnly: boolean
  into: 'new' | 'home'
  // Whether its runs are noted in the agent's home; null, not touched on a new routine: where there is one.
  noteHome: boolean | null
  agent: RoutineAgent
  projectPaths: readonly string[]
  modelProvider: string | null
  model: string | null
  effort: string | null
  // Every kind's own fields, so going back to a kind finds what was set for it.
  kind: RoutineSchedule['kind']
  time: string
  days: readonly number[]
  every: number
  minute: number
  expression: string
  handoffOn: boolean
  handoffTarget: string | null
  handoffAutoStart: boolean
  handoffInstruction: string
  // Empty for none; the timeout in seconds, NaN while its box is empty.
  precheckCommand: string
  precheckTimeout: number
}

// The form as it opens. A new routine starts on this host's default provider. A saved one, or a copy
// of it, keeps what it was saved with, where none means the agent's own configuration.
export function routineDraft(host: HostKey, baseline: Routine | RoutineFields | null, template: RoutineTemplate | null, first: RoutineAgent): RoutineDraft {
  const target = baseline?.target
  const bare = target?.kind === 'new' ? target : null
  const saved = target?.kind === 'profile' ? target : null
  const agent = bare?.agent ?? first
  const given = baseline?.schedule ?? template?.schedule
  const handoff = baseline?.handoff
  return {
    title: baseline?.title ?? template?.title ?? '',
    text: target?.text ?? template?.text ?? '',
    // Sizes are not kept with the routine; the strip shows them by their ids alone.
    images: (target?.images ?? []).map((id) => ({ id, width: 0, height: 0 })),
    conversationMode: baseline?.conversationMode ?? 'new',
    profileId: saved?.profileId ?? null,
    readOnly: saved?.readOnly === true,
    into: saved?.into ?? 'new',
    noteHome: baseline === null ? null : saved?.noteHome === true,
    agent,
    projectPaths: target?.projectPaths ?? [],
    modelProvider: baseline === null && agent !== 'auto' ? useHostPreferences.of(host).getState().defaultProviders[agent] ?? null : bare?.modelProvider ?? null,
    model: bare?.model ?? null,
    effort: bare?.effort ?? null,
    kind: given?.kind ?? 'daily',
    time: given && 'time' in given ? given.time : '09:00',
    days: given?.kind === 'weekly' ? given.days : [1],
    every: given?.kind === 'hourly' ? given.every : 1,
    minute: given?.kind === 'hourly' ? given.minute ?? 0 : 0,
    expression: given?.kind === 'cron' ? given.expression : '',
    handoffOn: handoff != null,
    handoffTarget: handoffValueOf(handoff),
    handoffAutoStart: handoff?.kind !== 'squad' && handoff?.autoStart !== false,
    handoffInstruction: handoff?.instruction ?? '',
    precheckCommand: baseline?.precheck?.command ?? '',
    precheckTimeout: baseline?.precheck?.timeoutSeconds ?? PRECHECK_TIMEOUT_SECONDS
  }
}

// What the change of host is told of: each what the other host had, null where this one has it too.
export type MovedRoutine = {
  draft: RoutineDraft
  projects: string | null
  // changed: whether who runs it is another already; the model and effort wait for the models here.
  runner: { was: string; changed: boolean }
  handoff: string | null
  // What unattended runs may do there, a setting of each host.
  mode: UnattendedMode | null
}

const has = (host: HostKey, feature: string) => coreOf(host).getState().rpc?.features.includes(feature) ?? false
const modeOf = (host: HostKey) => coreOf(host).getState().chatSettings?.unattendedMode ?? 'acceptEdits'

// Who the result goes on to, by the same name there; null where there is none.
function handoffThere(from: HostKey, to: HostKey, value: string): { target: string | null; was: string } {
  const here = coreOf(from).getState()
  const there = coreOf(to).getState()
  if (value.startsWith(PROFILE)) {
    const profile = here.agentProfiles[value.slice(PROFILE.length)]
    const same = has(to, 'routine-profiles') ? counterpart(profile, Object.values(there.agentProfiles).filter((each) => each.archivedAt == null && takesWork(each))) : null
    return { target: same && `${PROFILE}${same.id}`, was: profile?.name ?? '' }
  }
  if (value.startsWith(SQUAD)) {
    const squad = here.squads[value.slice(SQUAD.length)]
    const same = counterpart(squad, Object.values(there.squads).filter((each) => each.archivedAt == null))
    return { target: same && `${SQUAD}${same.id}`, was: squad?.name ?? '' }
  }
  const agent = AgentKind.safeParse(value)
  return { target: agent.success && currentInstalledAgents(to).includes(agent.data) ? value : null, was: agent.success ? agentLabel(agent.data) : value }
}

// The form set to another host: what is chosen looked up there, the images put there. Null where an
// image did not get there; the form left is as it was. `runner`: who runs it, as the form
// shows it; `names`: projects, as it names them.
export async function moveRoutine(from: HostKey, to: HostKey, draft: RoutineDraft, runner: string, names: (missing: readonly string[]) => string): Promise<MovedRoutine | null> {
  await hostsReady(to)
  const [projects, images] = await Promise.all([moveProjects(from, to, draft.projectPaths), moveChatImages(from, to, draft.images)])
  if (!images) return null
  const profile = draft.profileId ? coreOf(from).getState().agentProfiles[draft.profileId] ?? null : null
  const unattended = currentInstalledAgents(to).filter((agent) => agentDescriptor(agent).capabilities.unattended)
  const wanted = profile?.agent ?? (draft.agent === 'auto' ? null : draft.agent)
  const route = routeThere(from, to, { agent: wanted, profile, provider: profile ? null : draft.modelProvider },
    (each) => has(to, 'routine-profiles') && checkRoutineProfile(each, { into: 'new' }) === null, unattended[0] ?? null)
  const agent = route.agent && unattended.includes(route.agent) ? route.agent : 'auto'
  // Who runs it is whichever agent has quota, on any host.
  const auto = draft.agent === 'auto' && !draft.profileId
  const kept = !route.profile && !profile && !route.changed
  const handoff = draft.handoffOn && draft.handoffTarget !== null ? handoffThere(from, to, draft.handoffTarget) : null
  const hands = has(to, 'routine-handoff')
  return {
    draft: {
      ...draft, images, projectPaths: projects.paths,
      profileId: route.profile?.id ?? null,
      agent: auto ? 'auto' : agent,
      modelProvider: auto || route.profile || agent === 'auto' ? null : route.provider,
      model: kept ? draft.model : null,
      effort: kept ? draft.effort : null,
      handoffOn: draft.handoffOn && hands,
      handoffTarget: hands ? handoff?.target ?? null : null
    },
    projects: projects.missing.length > 0 ? names(projects.missing) : null,
    runner: {
      was: runner,
      changed: !auto && (route.changed || draft.profileId !== null && !route.profile)
    },
    handoff: handoff && !(hands && handoff.target) ? handoff.was : null,
    mode: modeOf(from) === modeOf(to) ? null : modeOf(from)
  }
}
