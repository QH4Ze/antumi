import { useMemo } from 'react'
import type { Conversation } from '@antumi/protocol'
import { useChatOptionsSupported, useCore } from '../core-store'
import { getLanguage } from '../i18n'
import { leaveOverview, type BesideChat } from '../overview-leave'
import { conversationSurface, type ChatSurface } from './chat-surface'
import { taskPlanActions } from './task-plan-actions'
import { taskSurface, teamMemberSurface } from './task-surface'

// What a chat on the overview does beyond itself: a task's messages go through the task, as in the
// task's own chat. There is no room beside it, so a plan, a diff or the browser takes the user to the
// chat's page; and what makes another conversation of it is left to that page.
export function useOverviewSurface(conversation: Conversation): ChatSurface {
  const { id, taskId, squadRunId } = conversation
  const runTaskId = useCore((s) => (squadRunId ? s.squadRuns[squadRunId]?.taskId : undefined))
  const task = useCore((s) => s.tasks[runTaskId ?? taskId ?? ''] ?? Object.values(s.tasks).find((each) => each.conversationId === id))
  const tasks = useCore((s) => s.tasks)
  const squad = useCore((s) => (task?.squadId ? s.squads[task.squadId] ?? null : null))
  const bypassable = useChatOptionsSupported()
  return useMemo(() => {
    const planOnly = conversation.planOnly ?? false
    const own = task ? { ...taskSurface(task, tasks, planOnly, bypassable, null, squad), ...taskPlanActions(task, tasks, planOnly, squad) } : conversationSurface(conversation)
    const surface = task && squadRunId ? teamMemberSurface(own, conversation) : own
    const beside = (beside: BesideChat) => leaveOverview({ to: 'chat', id, beside })
    return {
      ...surface,
      leavesPage: true,
      openConversation: (other) => leaveOverview({ to: 'chat', id: other }),
      showPlan: (key) => beside({ kind: 'plan', key }),
      showChanges: () => beside({ kind: 'changes' }),
      showFileChange: (path, edit) => beside({ kind: 'file', path, edit }),
      showBrowser: () => beside({ kind: 'browser' }),
      changes: null, handoff: null, fork: null, edit: null
    }
  }, [id, conversation, squadRunId, task, tasks, squad, bypassable, getLanguage()])
}
