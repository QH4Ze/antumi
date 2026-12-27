import { checkRoutineProfile, PATROL_PROMPT, type AgentProfile, type Routine, type RoutineFields, type RoutineProfileBlocker, type RoutineProfileTarget } from '@antumi/protocol'
import { useCore } from './core-store'
import { t } from './i18n'
import { createRoutine, updateRoutine } from './routines'
import type { HostKey } from '../../shared/backend-location'

export function useAgentPatrolSupported(): boolean {
  return useCore((s) => s.rpc?.features.includes('agent-patrol') ?? false)
}

// The routine the agent's patrol switch turned on, the first made where there are several.
export function patrolRoutine(routines: readonly Routine[], profileId: string): Routine | null {
  return routines.filter((routine) => routine.patrol && routine.target.kind === 'profile' && routine.target.profileId === profileId)
    .sort((a, b) => a.createdAt - b.createdAt)[0] ?? null
}

// What turning patrol on makes: every weekday at 10:00, told to only look, a conversation of its own each run,
// in the agent's resident projects. Everything about it is the user's to change in the routine editor.
export function patrolFields(profile: Pick<AgentProfile, 'id' | 'name' | 'capability' | 'projectPaths'>): RoutineFields {
  const target: RoutineProfileTarget = {
    kind: 'profile', profileId: profile.id, into: 'new', projectPaths: profile.projectPaths ?? [], text: PATROL_PROMPT,
    ...(profile.capability === 'develop' ? { readOnly: true } : {})
  }
  return { title: t('AgentPatrol.routineTitle', { name: profile.name }), schedule: { kind: 'weekdays', time: '10:00' }, target, patrol: true }
}

// Why the switch cannot turn patrol on: its routine as it stands, or the preset, which only looks.
export function patrolBlocker(profile: Pick<AgentProfile, 'agent' | 'capability' | 'archivedAt' | 'audience'>, routine: Pick<Routine, 'target'> | null, home: boolean): RoutineProfileBlocker | null {
  const target = routine?.target.kind === 'profile' ? routine.target : { into: 'new' as const, readOnly: true }
  return checkRoutineProfile(profile, target, home)
}

export function patrolBlockerText(blocker: RoutineProfileBlocker, agent: string): string {
  switch (blocker) {
    case 'agent-unattended-unsupported': return t('AgentPatrol.unattendedUnsupported', { agent })
    case 'profile-for-channels': return t('AgentPatrol.forChannels')
    case 'profile-archived': return t('AgentPatrol.archived')
    case 'profile-not-found': return t('AgentPatrol.notSaved')
    case 'routine-home-unsupported': return t('AgentPatrol.homeUnsupported')
  }
}

// Turning it on makes the routine, or resumes the one it made before; off pauses it. Null where
// core refused, which says why.
export function setPatrol(host: HostKey, profile: Pick<AgentProfile, 'id' | 'name' | 'capability' | 'projectPaths'>, routine: Routine | null, on: boolean): Promise<Routine | null> {
  if (routine) return updateRoutine(host, routine.id, { enabled: on })
  return on ? createRoutine(host, patrolFields(profile)) : Promise.resolve(null)
}
