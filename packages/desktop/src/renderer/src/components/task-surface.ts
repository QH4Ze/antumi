import { checkChatResume, type AgentKind, type Conversation, type Squad, type Task } from '@antumi/protocol'
import type { PlanItem } from '../chat-state'
import { coreOf, hostOf } from '../hosts'
import { t } from '../i18n'
import { insideProjects, locateInspectorFile, type ChatEdit } from '../inspector-file'
import { reasonText } from '../labels'
import { conversationFailureKeys, dismissPetFailures } from '../pet-dismissed-failures'
import { showSquadRun } from '../squads'
import { performStart } from '../start-report'
import { showBrowserPanel, showInspectorFile, showTaskChanges, showTaskPlan, useWindow } from '../window-store'
import { confirmQuota } from './AgentQuota'
import type { ChatSurface } from './chat-surface'
import { taskPlanActions } from './task-plan-actions'

// What the task kept of a plan in its chat: saved for when it can run. An approved one reads as its
// answer already does, so it needs no word.
export function planNote(task: Task, item: PlanItem): string | null {
  const { plan } = task
  const kept = plan && plan.stageId === item.stageId && plan.requestId === item.requestId
  if (!kept) return null
  if (!plan.approved) return t('TaskChat.savedExecuteAfterDependenciesFinish')
  if (!task.squadId) return null
  return task.status === 'pending' ? t('TaskChat.teamPlanReady') : t('TaskChat.assignedToDevelopmentSquad')
}

// A file's diff in the task's inspector, looked for in the worktrees its chat works in.
export function showTaskFileChange(task: Task, path: string, edit: ChatEdit): void {
  const conversation = task.conversationId ? coreOf(hostOf(task.id)).getState().conversations[task.conversationId] : undefined
  if (!conversation) return
  const projects = task.repos.flatMap((repo) => repo.worktreePath ? [{ project: repo.path, folder: repo.worktreePath }] : [])
  const found = locateInspectorFile(path, conversation.workspacePath, projects)
  if (found) showInspectorFile('task', task.id, found.project, found.file, edit)
}

// A message to a task's chat goes through the task first unless its agent is at work: the task checks
// what it may do, lays its worktrees out and goes back to running. A planning agent is checked every
// time, as the task's projects may change while it plans and it should follow them.
export function taskSurface(task: Task, tasks: Record<string, Task>, planOnly: boolean, bypassable: boolean, handoff: ((agent?: AgentKind) => void) | null, squad: Squad | null): ChatSurface {
  const host = hostOf(task.id)
  const dependencies = task.dependsOn.map((id) => tasks[id]).filter((dependency) => dependency !== undefined)
  const blocker = checkChatResume(task, dependencies)
  return {
    inspector: 'task',
    sourceUpdates: task.source ? { kind: 'task', id: task.id } : undefined,
    showPlan: showTaskPlan,
    showChanges: showTaskChanges,
    showFileChange: (path, edit) => showTaskFileChange(task, path, edit),
    inProject: (path) => {
      const conversation = task.conversationId ? coreOf(host).getState().conversations[task.conversationId] : undefined
      const folders = task.repos.flatMap((repo) => repo.worktreePath ? [repo.worktreePath] : [])
      return conversation ? insideProjects(path, conversation.workspacePath, folders) : false
    },
    showBrowser: () => showBrowserPanel(task.conversationId),
    changes: task.repos.some((repo) => repo.worktreePath !== null) ? { kind: 'task', id: task.id } : null,
    changesHint: t('TaskChat.uncommittedTaskWorktreeChangesClickToViewIn'),
    prepareSend: async (stopped) => {
      if (!stopped && task.status === 'running') return true
      const state = coreOf(host).getState()
      const beforeId = state.tasks[task.id]?.conversationId ?? task.conversationId
      const before = beforeId ? state.conversations[beforeId] : undefined
      const failureKeys = before ? conversationFailureKeys(before, state.workFailure) : []
      if (stopped && task.agent && !await confirmQuota(host, task.agent)) return false
      const allowBypass = bypassable ? { allowBypass: true } : {}
      const resumed = Boolean(await performStart(host, () => coreOf(host).getState().tasks[task.id]?.conversationId, (rpc) => rpc.call('tasks.resumeChat', { id: task.id, ...allowBypass })))
      if (resumed && failureKeys.length > 0) void dismissPetFailures(failureKeys)
      return resumed
    },
    sendBlocker: blocker && reasonText(blocker, blocker),
    handoffPlan: !task.squadId && coreOf(host).getState().rpc?.features.includes('squads') ? (item) => useWindow.setState({ taskLaunchId: task.id, squadPlan: { stageId: item.stageId, requestId: item.requestId } }) : undefined,
    ...taskPlanActions(task, tasks, planOnly, squad, showSquadRun),
    planNote: (item) => planNote(task, item),
    handoff,
    fork: null
  }
}

// A team member's chat, read in the task: the leader coordinates it, so the user sends nothing there.
export function teamMemberSurface(surface: ChatSurface, member: Conversation): ChatSurface {
  return {
    ...surface, sourceUpdates: undefined, showBrowser: () => showBrowserPanel(member.id), prepareSend: async () => false,
    sendBlocker: t('TaskChat.theLeaderCoordinatesMemberAssignmentsReturnToThe'), handoffPlan: undefined, savePlan: null, handoff: null
  }
}
