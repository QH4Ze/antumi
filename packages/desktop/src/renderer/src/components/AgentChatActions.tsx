import { useState } from 'react'
import { useHostKey } from '../core-store'
import { openAgentHome, useAgentHomeSupported } from '../agent-home'
import { newAgentConversation } from '../pinned-agents'
import { t } from '../i18n'
import { menuBelow } from './AgentGroups'
import { ContextMenu, MenuItem, type MenuPoint } from './ContextMenu'
import { ChatIcon, ChevronDownIcon, CommentAddIcon } from './icons'

export function AgentChatActions({ id }: { id: string }) {
  const host = useHostKey()
  const homes = useAgentHomeSupported()
  const [chatMenu, setChatMenu] = useState<{ trigger: HTMLButtonElement; at: MenuPoint } | null>(null)
  return <div className="agent-chat-actions">
    {homes ? <>
      <button type="button" aria-label={t('AgentHome.open')} data-tooltip={t('AgentHome.open')} onClick={() => void openAgentHome(host, id)}><ChatIcon />{t('AgentProfiles.chatHome')}</button>
      <button type="button" aria-label={t('AgentProfiles.chatOptions')} data-tooltip={t('ConversationList.newConversation')} aria-haspopup="menu" aria-expanded={!!chatMenu} onClick={(event) => setChatMenu(chatMenu ? null : { trigger: event.currentTarget, at: menuBelow(event.currentTarget) })}><ChevronDownIcon /></button>
      {chatMenu && <ContextMenu at={chatMenu.at} trigger={chatMenu.trigger} label={t('AgentProfiles.chatOptions')} onClose={() => setChatMenu(null)}>
        <MenuItem label={t('ConversationList.newConversation')} icon={<CommentAddIcon />} onSelect={() => { setChatMenu(null); newAgentConversation(host, id) }} />
      </ContextMenu>}
    </> : <button type="button" onClick={() => newAgentConversation(host, id)}><CommentAddIcon />{t('ConversationList.newConversation')}</button>}
  </div>
}
