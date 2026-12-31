import { localized, t } from '../i18n'
import { sourceLabel, type Conversation } from '@antumi/protocol'
import { useCore } from '../core-store'
import { conversationGlyph, conversationState } from '../conversation-state'
import { useAgentIdentity } from '../agent-identity'
import { AgentAvatar } from './AgentAvatar'
import { AgentIcon } from './icons'
import { SourceMark } from './SourceMark'
import { Spinner } from './Spinner'

const SPOKEN: Record<string, string> = localized(() => ({ unseen: t('ConversationStatus.newActivity') }))

function useStatus(conversation: Conversation) {
  const unseen = useCore((s) => Boolean(s.unseen[conversation.id]))
  const glyph = conversationGlyph(conversation, unseen)
  const state = conversationState(conversation)
  return { glyph, label: SPOKEN[glyph] ?? state.label, detail: state.detail }
}

// The mark before a conversation's name: a spinner while its agent works, a coloured dot for what
// needs the user's eye, a ring when nothing does.
export function ConversationStatus({ conversation }: { conversation: Conversation }) {
  const { glyph, label, detail } = useStatus(conversation)
  return (
    <span className="conversation-status" data-glyph={glyph} role="img" aria-label={label} title={detail ?? label}>
      {glyph === 'running' && <Spinner />}
    </span>
  )
}

// Source investigations keep their provenance inside the same status ring as other chats. waiting:
// its agent rests, but only until its pull request's checks are done.
export function ConversationMark({ conversation, waiting = false }: { conversation: Conversation; waiting?: boolean }) {
  const { glyph: own, label, detail } = useStatus(conversation)
  const glyph = own === 'idle' && waiting ? 'waiting' : own
  const { profile, source } = conversation
  const saved = useCore((s) => Boolean(profile && s.agentProfiles[profile.id]))
  const agent = useAgentIdentity(conversation)
  const identity = [source ? sourceLabel(source) : null, profile?.name ?? agent.label].filter(Boolean).join(' · ')
  return (
    <span className="agent-status-mark" data-glyph={glyph} role="img" aria-label={`${identity} · ${label}`} title={source ? `${identity} · ${detail ?? label}` : detail ?? label}>
      {source ? <span className="conversation-source-icon" aria-hidden="true"><SourceMark provider={source.provider} /></span> : profile && saved ? <AgentAvatar id={profile.id} /> : <AgentIcon agent={conversation.agent} icon={agent.icon} />}
      {glyph !== 'idle' && <span className="agent-status-ring" aria-hidden="true" />}
    </span>
  )
}
