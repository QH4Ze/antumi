import { useMemo } from 'react'
import type { ChatItem, Conversation } from '@antumi/protocol'
import { pathShortener } from '../chat-state'
import { getLanguage } from '../i18n'
import { ChatSurfaceContext, type ChatSurface } from './chat-surface'
import { PendingRequests } from './PendingRequests'
import { ChatRoots } from './ChatMarkdown'
import type { RequestItem } from './ChatRequestCards'
import { ChatPaths } from './ChatToolCard'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

export type StandaloneRequest = {
  pending: readonly RequestItem[]
  tools: ReadonlyMap<string, ToolItem>
  modes: readonly string[]
  roots: readonly string[]
}

// What a chat asks and all its cards need to say it, read from the chat's items, for a place that
// shows the requests and not the chat.
export function useStandaloneRequests(conversation: Conversation | undefined, items: readonly ChatItem[]): StandaloneRequest {
  const read = useMemo(() => ({
    pending: items.filter((item): item is RequestItem => (item.kind === 'approval' || item.kind === 'question') && item.resolution === null),
    tools: new Map(items.flatMap((item) => (item.kind === 'tool' ? [[item.id, item] as const] : []))),
    modes: items.findLast((item) => item.kind === 'state')?.permissionModes ?? []
  }), [items, getLanguage()])
  const roots = useMemo(
    () => (conversation ? (conversation.projectPaths.length ? conversation.projectPaths : [conversation.workspacePath]) : []),
    [conversation, getLanguage()]
  )
  return useMemo(() => ({ ...read, roots }), [read, roots])
}

// The chat's own cards, answered where they stand (the window at the top of the screen, the
// overview). Escape is the place's own there: it never turns a request down.
export function StandaloneRequests({ conversation, requests, surface, autoFocus }: { conversation: Conversation; requests: StandaloneRequest; surface: ChatSurface; autoFocus?: boolean }) {
  const shorten = useMemo(() => pathShortener(requests.roots), [requests.roots, getLanguage()])
  return (
    <ChatSurfaceContext.Provider value={surface}>
      <ChatPaths.Provider value={shorten}>
        <ChatRoots.Provider value={requests.roots}>
          <PendingRequests conversation={conversation} pending={requests.pending} tools={requests.tools} modes={requests.modes} escapeToSkip={false} autoFocus={autoFocus} />
        </ChatRoots.Provider>
      </ChatPaths.Provider>
    </ChatSurfaceContext.Provider>
  )
}
