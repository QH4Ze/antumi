import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { PULL_REQUEST_WATCH_PREFIX, delegatesUnattended, followAgentCalls, type AgentCallSnapshot, type AgentCall, type ChatItem, type Conversation, type ConversationDoing, type RpcConnection } from '@antumi/protocol'
import { pathShortener } from './chat-state'
import { perform, selectConversation, useCore } from './core-store'
import { useWindow } from './window-store'
import { agentQuestionCallIds, agentResultCallIds } from './delegation-delivery'
import { doingText } from './squad-progress'
import { coreOf, hostOf } from './hosts'

// What a running delegated agent is working on right now, with its own worktree and project paths
// shortened and line breaks folded so the summary stays compact.
export function callDoingText(
  doing: ConversationDoing | null | undefined,
  shorten: (text: string) => string = (text) => text,
  worktreeDir?: string | null
): string | null {
  if (!doing) return null
  const own = worktreeDir ? pathShortener([worktreeDir])(doing.title) : doing.title
  const title = shorten(own).replace(/\s+/g, ' ').trim()
  return doingText({ tool: doing.tool, title }) || null
}

export async function openAgentCall(call: AgentCall): Promise<void> {
  const host = hostOf(call.parentId)
  const child = await perform(host, (rpc) => rpc.call('conversations.get', { id: call.conversationId }))
  if (!child) return
  coreOf(host).setState((state) => ({ conversations: { ...state.conversations, [child.id]: child } }))
  selectConversation(child.id)
}

const EMPTY: AgentCallSnapshot = { calls: null, error: null }
const EMPTY_FEED = { getSnapshot: () => EMPTY, subscribe: (_listener: () => void) => () => {} }
const feeds = new WeakMap<RpcConnection, Map<string, ReturnType<typeof createCallsFeed>>>()

// Coming back to a chat reads its calls afresh, a page at a time: what it already showed stays on
// screen until its page is here, unless the index says the call has moved on.
function keepShown(before: AgentCallSnapshot, next: AgentCallSnapshot): AgentCallSnapshot {
  if (!before.calls) return next
  if (!next.calls) return { ...next, calls: before.calls }
  const read = new Set(next.calls.map((call) => call.id))
  const now = next.index && new Map(next.index.map((row) => [row.id, row]))
  const kept = before.calls.filter((call) => {
    if (read.has(call.id)) return false
    const row = now?.get(call.id)
    return !now || (row?.state === call.state && row.attempt === call.attempt)
  })
  return kept.length ? { ...next, calls: [...next.calls, ...kept] } : next
}

function createCallsFeed(rpc: RpcConnection, id: string) {
  let snapshot = EMPTY
  const listeners = new Set<() => void>()
  let stop = () => {}
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        stop = followAgentCalls(rpc, id, rpc.features.includes('agent-call-pages'), (next) => {
          snapshot = keepShown(snapshot, next)
          for (const notify of listeners) notify()
        })
      }
      return () => { if (listeners.delete(listener) && !listeners.size) stop() }
    }
  }
}

// Chat cards and the inspector share one subscription; late list replies cannot undo live updates.
export function agentCallsFeed(rpc: RpcConnection, id: string) {
  let pool = feeds.get(rpc)
  if (!pool) { pool = new Map(); feeds.set(rpc, pool) }
  let feed = pool.get(id)
  if (!feed) { feed = createCallsFeed(rpc, id); pool.set(id, feed) }
  return feed
}

export function useAgentCalls(id: string | null, wanted?: string | null): AgentCallSnapshot {
  const rpc = useCore((state) => state.rpc)
  const feed = useMemo(() => rpc && id && rpc.features.includes('agent-profiles') ? agentCallsFeed(rpc, id) : EMPTY_FEED, [rpc, id])
  const snapshot = useSyncExternalStore(feed.subscribe, feed.getSnapshot, EMPTY_FEED.getSnapshot)
  useEffect(() => { if (wanted) snapshot.request?.([wanted]) }, [wanted, snapshot.request])
  return snapshot
}

export function isAgentCallResult(item: Pick<ChatItem, 'kind' | 'id'>): boolean {
  return agentResultCallIds(item).length > 0
}
export function isAgentCallQuestion(item: Pick<ChatItem, 'kind' | 'id'>): boolean {
  return agentQuestionCallIds(item).length > 0
}
// The message core woke the agent with, for a pull request it watches.
export function isPullRequestNews(item: Pick<ChatItem, 'kind' | 'id'>): boolean {
  return item.kind === 'user' && item.id.startsWith(`u:${PULL_REQUEST_WATCH_PREFIX}`)
}
// What core handed the agent on its own (its members' results and questions, a pull request's
// news): Antumi's, not the user's words.
export function isAgentCallDelivery(item: Pick<ChatItem, 'kind' | 'id'>): boolean {
  return isAgentCallResult(item) || isAgentCallQuestion(item) || isPullRequestNews(item)
}

// The inspector on its 委派 page; with a call, on that one, picked out and open.
export function showAgentCalls(inspector: 'task' | 'conversation', callId: string | null = null): void {
  if (inspector === 'task') useWindow.setState({ inspectorOpen: true, taskInspectorTab: 'delegation', agentCallFocus: callId })
  else useWindow.setState({ conversationInspectorOpen: true, conversationInspectorTab: 'delegation', agentCallFocus: callId })
}

export function useAgentCallsSupported(conversation: Conversation | undefined): boolean {
  const supported = useCore((state) => state.rpc?.features.includes('agent-profiles') ?? false)
  // A routine's run delegates only as an agent the user lets delegate with nobody watching, as it is saved now.
  const unattended = useCore((state) => { const saved = conversation?.profile ? state.agentProfiles[conversation.profile.id] : undefined; return Boolean(saved && delegatesUnattended(saved)) })
  return supported && Boolean(conversation && !conversation.parentConversationId && !conversation.discussionId && !conversation.squadRunId && (!conversation.routineId || unattended) && !conversation.helperOf)
}
