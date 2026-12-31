import { t } from '../i18n'
import type { Conversation } from '@antumi/protocol'
import { inShort, useHostPlace, type HostPlace } from '../host-place'
import { conversationAgentLabel } from '../agent-identity'
import { LockIcon } from './icons'

// What a conversation's agent runs on, where it was started on a model provider: the provider by
// name, fixed for the conversation; dimmed where the agent now runs on its own account, and a
// warning where the provider can no longer be reached.
// The route's name, short, and what it means, for the badge and for the composer's agent button.
export function routeText(conversation: Pick<Conversation, 'id' | 'agent' | 'backend' | 'route'>, at: HostPlace): { name: string; short: string; title: string } | null {
  const { route } = conversation
  if (!route) return null
  const name = route.name ?? t('RouteBadge.removedProvider')
  const title = route.reason === 'served' ? t('RouteBadge.onProvider', { value1: name })
    : route.reason === 'agent-unsupported' ? t('RouteBadge.ownAccount', { ...at, value1: conversationAgentLabel(conversation), value2: name })
    : t('RouteBadge.unavailable', { value1: name })
  return { name, short: route.reason === 'agent-unsupported' ? t('RouteBadge.ownAccountShort', inShort(at)) : name, title }
}

export function RouteBadge({ conversation, locked = false, tooltipSide }: {
  conversation: Pick<Conversation, 'id' | 'agent' | 'backend' | 'route'>
  locked?: boolean
  tooltipSide?: 'top' | 'top-end'
}) {
  const { route } = conversation
  const text = routeText(conversation, useHostPlace())
  if (!route || !text) return null
  const { title } = text
  return (
    <span className="route-badge" data-reason={route.reason} data-tooltip={title} data-tooltip-side={tooltipSide} aria-label={title}>
      {locked && <LockIcon />}
      {text.short}
    </span>
  )
}
