import type { PanelContext } from '../../shared/panel-window'
import type { WindowState } from './window-store'

export function panelContext(state: WindowState): PanelContext {
  return {
    section: state.section,
    selectedConversationId: state.selectedConversationId,
    selectedId: state.selectedId,
    selectedDiscussionId: state.selectedDiscussionId,
    settingsOpen: state.settingsOpen,
    marketOpen: state.marketOpen,
    overviewOpen: state.overviewOpen,
    inboxOpen: state.inboxOpen,
    worktreesOpen: state.worktreesOpen,
    routinesOpen: state.routinesOpen
  }
}
