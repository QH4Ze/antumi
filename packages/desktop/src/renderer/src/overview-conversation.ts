import type { Task } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import { agentHome } from './agent-home'
import { selectTask, type CoreState } from './core-store'
import { coreOf } from './hosts'
import { openConversation } from './linked-conversation'
import type { OverviewRow } from './overview'

type State = Pick<CoreState, 'tasks' | 'conversations' | 'schedules' | 'routines' | 'agentProfiles'>

function rowTask(row: OverviewRow, { tasks, schedules }: State): Task | undefined {
  if (row.kind === 'task' || row.kind === 'squad') return tasks[row.key.slice('task:'.length)]
  const target = row.scheduleId ? schedules.find((run) => run.id === row.scheduleId)?.target : undefined
  return target?.kind === 'task' ? tasks[target.taskId] : undefined
}

// The conversation something coming up goes on in, or last ran in; null where it has none yet.
export function rowConversation(row: OverviewRow, state: State): string | null {
  const { conversations } = state
  const task = rowTask(row, state)
  if (task) {
    if (task.conversationId) return task.conversationId
    const origin = task.sourceInvestigationConversationId
    return origin && conversations[origin] && !conversations[origin].taskId ? origin : null
  }
  const routine = row.routineId ? state.routines.find((each) => each.id === row.routineId) : undefined
  const profile = routine?.target.kind === 'profile' && routine.target.into === 'home' ? state.agentProfiles[routine.target.profileId] : undefined
  const home = profile && agentHome(profile, conversations)
  return [routine?.conversationId, home?.id, row.conversationId].find((id) => id && conversations[id]) ?? null
}

export function openRowConversation(host: HostKey, row: OverviewRow): void {
  const state = coreOf(host).getState()
  const task = rowTask(row, state)
  // Known by its task even where an older core does not list its conversation.
  if (task?.conversationId) return selectTask(task.id, 'chat')
  const id = rowConversation(row, state)
  if (id) openConversation(id)
}
