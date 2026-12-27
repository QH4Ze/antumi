import { forChannels } from '@antumi/protocol'
import type { AgentProfile, Conversation } from '@antumi/protocol'
import { openAgentHome } from './agent-home'
import { openConversationDraft, selectConversation } from './core-store'
import { useWindow } from './window-store'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { isListedConversation } from './search-palette'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

export function pinnedAgents(ids: readonly string[], profiles: Readonly<Record<string, AgentProfile>>): AgentProfile[] {
  return [...new Set(ids)].flatMap((id) => {
    const profile = profiles[id]
    return profile && profile.archivedAt === null && !forChannels(profile) ? [profile] : []
  })
}

// Keep the conversation already in front; otherwise return to the agent's latest ordinary chat. One a
// chat platform's asker holds with it is theirs, not the user's.
export function agentConversation(id: string, conversations: readonly Conversation[], current: string | null): Conversation | null {
  const eligible = conversations.filter((conversation) => conversation.profile?.id === id && conversation.archivedAt == null && isListedConversation(conversation) && !conversation.channel)
  return eligible.find((conversation) => conversation.id === current)
    ?? eligible.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt || a.id.localeCompare(b.id))[0]
    ?? null
}

export function pinAgent(host: HostKey, id: string, pinned: boolean): void {
  const ids = useHostPreferences.of(host).getState().pinnedAgentIds
  setHostPreference(host, 'pinnedAgentIds', pinned ? [...new Set([...ids, id])] : ids.filter((each) => each !== id))
}

export function newAgentConversation(host: HostKey, id: string): void {
  const profile = coreOf(host).getState().agentProfiles[id]
  if (!profile || profile.archivedAt !== null) return
  openConversationDraft(host)
  useWindow.setState({ draftProfileId: id })
}

export function openPinnedAgent(host: HostKey, id: string): void {
  const state = coreOf(host).getState()
  const view = useWindow.getState()
  const profile = state.agentProfiles[id]
  if (!profile || profile.archivedAt !== null) return
  if (view.section === 'conversations' && view.conversationDraft && view.draftProfileId === id) {
    useWindow.setState({ settingsOpen: false, marketOpen: false, overviewOpen: false, inboxOpen: false, worktreesOpen: false, routinesOpen: false })
    return
  }
  // Where core keeps a home conversation for it, that is where the agent is found.
  if (state.rpc?.features.includes('agent-home')) {
    void openAgentHome(host, id)
    return
  }
  const conversation = agentConversation(id, Object.values(state.conversations), view.section === 'conversations' ? view.selectedConversationId : null)
  if (conversation) selectConversation(conversation.id)
  else newAgentConversation(host, id)
}
