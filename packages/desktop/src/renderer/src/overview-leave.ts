import type { BesideChat, OverviewExit } from '../../shared/overview-window'
import { addQuote } from './chat-quotes'
import { createAgentProfile, openAgentProfile } from './agent-profile-editor-state'
import { conversationSurface } from './components/chat-surface'
import { showTaskFileChange } from './components/task-surface'
import { openTodos } from './components/TodoLineView'
import { AGENT_PAGE_SECTIONS } from './agent-page-sections'
import { openAttentionItem, openConversationTarget, selectTask } from './core-store'
import { showChatFile } from './file-actions'
import { openHostSettings } from './front-host'
import { coreOf, hostOf } from './hosts'
import { handOver } from './todo-hand-over'
import {
  closeOverviewChat, selectDiscussion, selectSquad, setRoutinesOpen, setSchedulesOpen, showBrowserPanel, showConversationChanges, showConversationPlan,
  showTaskChanges, showTaskPlan, showTerminal, useWindow, type WindowState
} from './window-store'

export type { BesideChat, OverviewExit }

// Set in the overview's own window, which has no other page: the main window goes there instead.
let elsewhere: ((exit: OverviewExit) => void) | null = null
export function sendExitsTo(send: ((exit: OverviewExit) => void) | null): void {
  elsewhere = send
}

// The one way out of the overview to another page.
export function leaveOverview(exit: OverviewExit): void {
  closeOverviewChat()
  if (elsewhere) elsewhere(exit)
  else goTo(exit)
}

export function goTo(exit: OverviewExit): void {
  switch (exit.to) {
    case 'item': return openAttentionItem(exit.item)
    case 'chat': return openChat(exit.id, exit.beside)
    case 'task': return selectTask(exit.id)
    case 'todos':
      if (exit.quote) addQuote(exit.conversationId, null, exit.quote.text, exit.quote.note)
      return openTodos(exit)
    case 'handOver': return void handOver(exit.host, exit.conversationId, exit.groupId, exit.item)
    case 'routines': return setRoutinesOpen(true, 'routines', exit.host)
    case 'schedules': return setSchedulesOpen(true, exit.host)
    case 'newAgent': return createAgentProfile(exit.host)
    case 'agent': return openAgentProfile(exit.host, exit.id, AGENT_PAGE_SECTIONS.find((section) => section === exit.section))
    case 'squad': return selectSquad(exit.id)
    case 'discussion': return selectDiscussion(exit.id)
    case 'settings': return openHostSettings(exit.host, exit.section)
  }
}

function openChat(id: string, beside: BesideChat | undefined): void {
  const host = hostOf(id)
  const { conversations, tasks } = coreOf(host).getState()
  const conversation = conversations[id]
  // A team member's chat is shown within its task, as openConversationTarget does.
  const task = conversation?.squadRunId ? undefined
    : Object.values(tasks).find((each) => each.conversationId === id) ?? (conversation?.taskId ? tasks[conversation.taskId] : undefined)
  if (task) selectTask(task.id, 'chat')
  else openConversationTarget(id)
  if (!beside || !conversation || !host) return
  const inTask = task !== undefined || Boolean(conversation.squadRunId)
  switch (beside.kind) {
    case 'plan': return inTask ? showTaskPlan(beside.key) : showConversationPlan(beside.key)
    case 'changes': return inTask ? showTaskChanges() : showConversationChanges()
    case 'file': return task ? showTaskFileChange(task, beside.path, beside.edit) : conversationSurface(conversation).showFileChange(beside.path, beside.edit)
    case 'open-file': return void showChatFile(host, { conversationId: id, roots: conversation.projectPaths.length ? conversation.projectPaths : [conversation.workspacePath] }, { path: beside.path, line: beside.line })
    case 'inspector': return useWindow.setState(inTask
      ? { inspectorOpen: true, taskInspectorTab: beside.tab, agentCallFocus: beside.call }
      : { conversationInspectorOpen: true, conversationInspectorTab: beside.tab, agentCallFocus: beside.call })
    case 'terminal': return beside.id ? showTerminal(beside.id) : useWindow.setState({ terminalPanelOpen: true })
    case 'browser': return showBrowserPanel(id)
    case 'git': return useWindow.setState({ gitPanelOpen: true })
  }
}

export const BESIDE = ['inspectorOpen', 'conversationInspectorOpen', 'filesPanelOpen', 'terminalPanelOpen', 'browserPanelOpen', 'gitPanelOpen'] as const

export const opensBeside = (next: WindowState, previous: WindowState): boolean => BESIDE.some((panel) => next[panel] && !previous[panel])

// Much in a chat opens a panel beside it (a file it names, a command run in the terminal, a
// delegation's details), which a dialog has no room for: the chat goes to its page, the panel with it.
// The overview's own window sees to it for itself (overview-window-page.ts).
export function followPanelsOut(id: string): () => void {
  if (elsewhere) return () => {}
  return useWindow.subscribe((next, previous) => {
    if (next.overviewChat?.id === id && previous.overviewChat?.id === id && opensBeside(next, previous)) leaveOverview({ to: 'chat', id })
  })
}
