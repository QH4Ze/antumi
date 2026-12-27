import { useHosts } from '../host-scope'
import type { CoreState } from '../host-store'
import { useWindow } from '../window-store'
import { attentionSummaryMode } from '../attention-summaries'
import { taskArchived } from '../conversation-list-items'
import { t } from '../i18n'
import { setPreference, usePreferences } from '../preferences'
import { isListedConversation } from '../search-palette'
import { ChatIcon, ConversationListIcon } from './icons'
import { BackendLocationMenu } from './BackendLocationMenu'
import { CountBadge } from './CountBadge'
import { InboxEntry } from './InboxEntry'
import { MarketEntry } from './MarketEntry'
import { OverviewEntry } from './OverviewEntry'
import { RoutinesEntry } from './RoutinesEntry'
import { CodeReviewEntry } from './CodeReviewEntry'
import { SidebarTasks } from './SidebarTasks'
import { SquadsEntry } from './Squads'
import { PluginPageEntries } from './PluginPageEntries'
import './sidebar-navigation.css'

export function openSidebarConversations(): void {
  setPreference('sidebarHidden', false)
  // Return without clearing the selected chat, draft or split panes.
  useWindow.setState((s) => ({
    section: s.section === 'discussions' ? 'discussions' : 'conversations',
    settingsOpen: false, marketOpen: false, overviewOpen: false, inboxOpen: false, worktreesOpen: false, routinesOpen: false, codeReviewOpen: false
  }))
}

// Whether the menu is the column of icons: the user's choice, and always in the market, which puts the
// lists away without touching that choice.
export function useMenuCollapsed(): boolean {
  const collapsed = usePreferences((s) => s.sidebarMenuCollapsed)
  return useWindow((s) => s.marketOpen) || collapsed
}

// A task's chat is a chat too: its row is in the list, which stays beside it.
export function useConversationsOpen(): boolean {
  return useWindow((s) => (s.section === 'conversations' || s.section === 'discussions' || (s.section === 'tasks' && s.selectedId !== null && s.view === 'chat'))
    && !s.settingsOpen && !s.marketOpen && !s.overviewOpen && !s.inboxOpen && !s.worktreesOpen && !s.routinesOpen && !s.codeReviewOpen)
}

// Beside the icons the list belongs to the conversations entry: another page puts it away for as
// long as it shows, without touching the user's own choice to hide it.
export function useConversationListHidden(): boolean {
  const collapsed = useMenuCollapsed()
  const hidden = usePreferences((s) => s.sidebarHidden)
  const open = useConversationsOpen()
  return collapsed && (hidden || !open)
}

function unreadListed({ unseen, conversations, tasks, rpc }: CoreState): number {
  const tasksListed = rpc && attentionSummaryMode(rpc) === 'complete'
  return Object.keys(unseen).filter((id) => {
    const conversation = conversations[id]
    if (!conversation || conversation.archivedAt != null) return false
    if (isListedConversation(conversation)) return true
    const task = tasksListed && conversation.taskId ? tasks[conversation.taskId] : undefined
    return task?.conversationId === id && !taskArchived(task)
  }).length
}

export function SidebarNavigation() {
  const open = useConversationsOpen()
  const hidden = useConversationListHidden()
  const unread = useHosts(unreadListed).reduce((sum, { value }) => sum + value, 0)
  const conversationLabel = unread > 0 ? t('sidebar.conversationsUnread', { count: unread }) : t('sidebar.conversations')
  const listLabel = t(hidden ? 'Sidebar.showConversations' : 'Sidebar.hideConversations')
  const named = useWindow((s) => s.marketOpen && s.marketMenuWide)
  return <nav id="sidebar-navigation" className="sidebar-navigation" data-named={named || undefined} aria-label={t('Sidebar.mainMenu')}>
    <div className="sidebar-navigation-items">
      <BackendLocationMenu compact={!named} />
      <OverviewEntry />
      <InboxEntry />
      <CodeReviewEntry />
      <RoutinesEntry />
      <PluginPageEntries />
      <SquadsEntry />
      <div className="sidebar-navigation-separator" role="separator" />
      <SidebarTasks />
      <button type="button" className="inbox-entry" aria-current={open} aria-label={conversationLabel} title={conversationLabel} onClick={openSidebarConversations}>
        <ChatIcon /><span className="sidebar-navigation-label">{t('sidebar.conversations')}</span>
        <CountBadge count={unread} aria-hidden="true" />
      </button>
    </div>
    <div className="sidebar-navigation-footer">
      <button type="button" className="inbox-entry" aria-label={listLabel} aria-expanded={!hidden} aria-controls="sidebar-conversation-panel" data-tooltip={listLabel} data-tooltip-side="right" onClick={() => hidden && !open ? openSidebarConversations() : setPreference('sidebarHidden', !hidden)}>
        <ConversationListIcon shown={!hidden} /><span className="sidebar-navigation-label">{listLabel}</span>
      </button>
      <MarketEntry />
    </div>
  </nav>
}
