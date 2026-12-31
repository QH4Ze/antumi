import type { HostKey } from '../../shared/backend-location'
import { closePane, splitPanesOf } from './conversation-split'
import { forgetTodos } from './conversation-todos'
import { hostOf } from './hosts'
import { usePreferences } from './preferences'
import { isPluginPanel } from './utility-panel-order'
import { dropConversationDraft, leavePluginPage, useWindow, utilityPanels } from './window-store'

// A host is switched off: nothing of it stays on screen. Its ids are still known when this runs
// (onHostLeaving), which is how what is selected is told to be its own.
export function closeAllOf(host: HostKey): void {
  const its = (id: string | null | undefined) => id != null && hostOf(id) === host
  const named = <T extends { host: HostKey }>(held: T | null) => held?.host === host ? null : held
  const others = <K extends string>(hosts: Partial<Record<K, HostKey>>): Partial<Record<K, HostKey>> => {
    const left = { ...hosts }
    for (const key in left) if (left[key] === host) delete left[key]
    return left
  }

  const panes = splitPanesOf(usePreferences.getState().splitPanes)
  const [left, right] = panes ?? []
  // Kept in the pair put away last: it is whole again once the host is back.
  if (panes && (its(left) || its(right))) usePreferences.setState({ splitPanes: [], splitLast: [...panes] })

  const w = useWindow.getState()
  const pluginPanels = w.utilityPanelOrder.filter((kind) => isPluginPanel(kind) && w.pluginPanelHosts[kind] === host)
  if (pluginPanels.length > 0) useWindow.setState((s) => utilityPanels(s, s.utilityPanelOrder.filter((kind) => !pluginPanels.includes(kind)), true))
  if (w.pluginPage?.host === host) leavePluginPage()
  if (w.conversationDraft && w.conversationDraftHost === host) dropConversationDraft()

  useWindow.setState((s) => {
    const beside = panes && s.selectedConversationId && its(s.selectedConversationId) && panes.includes(s.selectedConversationId) ? closePane(panes, s.selectedConversationId) : null
    return {
      selectedConversationId: its(s.selectedConversationId) ? (its(beside) ? null : beside) : s.selectedConversationId,
      selectedId: its(s.selectedId) ? null : s.selectedId,
      selectedDiscussionId: its(s.selectedDiscussionId) ? null : s.selectedDiscussionId,
      selectedSquadId: its(s.selectedSquadId) ? null : s.selectedSquadId,
      taskMemberConversationId: its(s.taskMemberConversationId) ? null : s.taskMemberConversationId,
      taskLaunchId: its(s.taskLaunchId) ? null : s.taskLaunchId,
      saveDiscussionPresetTarget: its(s.saveDiscussionPresetTarget?.id) ? null : s.saveDiscussionPresetTarget,
      inspectorFile: its(s.inspectorFile?.id) ? null : s.inspectorFile,
      activeTerminalId: its(s.activeTerminalId) ? null : s.activeTerminalId,
      ...(s.newTaskHost === host ? { newTaskOpen: false, newTaskHost: null, newTaskDraft: null } : {}),
      ...(s.conversationDraftHost === host ? { conversationDraftHost: null, conversationDraftFrom: null, conversationDraftIssue: null, conversationDraftProjects: null, conversationDraftCarry: null, discussionDraftFrom: null, discussionDraftPreset: null, draftProfileId: null } : {}),
      settingsCodingRulesProject: named(s.settingsCodingRulesProject),
      inboxTab: named(s.inboxTab),
      gitLocation: named(s.gitLocation),
      filesFolders: named(s.filesFolders),
      usageCardAgent: named(s.usageCardAgent),
      panelWindowHosts: others(s.panelWindowHosts),
      pluginPanelHosts: others(s.pluginPanelHosts),
      lastHost: s.lastHost === host ? null : s.lastHost,
      configurationHost: s.configurationHost === host ? null : s.configurationHost,
      configurationChoice: s.configurationChoice === host ? null : s.configurationChoice
    }
  })
  forgetTodos(its)
}
