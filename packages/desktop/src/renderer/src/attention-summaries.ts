import type { Conversation, RpcConnection, RpcParams } from '@antumi/protocol'

export type AttentionSummaryMode = 'complete' | 'limited'

export function attentionSummaryMode(rpc: Pick<RpcConnection, 'features'>): AttentionSummaryMode {
  return rpc.features.includes('task-conversation-summaries') ? 'complete' : 'limited'
}

// Teams' and delegated agents' conversations pile up with use: a core that lists them apart is asked
// for them once the rest is on screen (fetchMemberSummaries), all but the ones waiting on the user.
export function membersComeLater(rpc: Pick<RpcConnection, 'features'>): boolean {
  return attentionSummaryMode(rpc) === 'complete' && rpc.features.includes('conversation-members')
}

export function attentionSummaryParams(rpc: Pick<RpcConnection, 'features'>): RpcParams<'conversations.list'> {
  if (attentionSummaryMode(rpc) === 'limited') return {}
  if (membersComeLater(rpc)) return { includeTasks: true, includeWaitingMembers: true }
  return {
    includeTasks: true,
    ...(rpc.features.includes('agent-profiles') ? { includeDelegates: true } : {}),
    ...(rpc.features.includes('squads') ? { includeSquads: true } : {})
  }
}

const isMember = (conversation: Conversation) => Boolean(conversation.parentConversationId || conversation.squadRunId)

// What a first list leaves out stays as it was until the members are here: one may be open.
export function keepMembers(rpc: Pick<RpcConnection, 'features'>, before: Readonly<Record<string, Conversation>>, listed: Record<string, Conversation>): Record<string, Conversation> {
  if (!membersComeLater(rpc)) return listed
  return { ...Object.fromEntries(Object.entries(before).filter(([, each]) => isMember(each))), ...listed }
}

// The members core has now, in place of those held.
export function replaceMembers(before: Readonly<Record<string, Conversation>>, members: Record<string, Conversation>): Record<string, Conversation> {
  return { ...Object.fromEntries(Object.entries(before).filter(([, each]) => !isMember(each))), ...members }
}

// Notifications newer than the list response win, including deletions during a load.
export function replaySummaryChanges<T extends { id: string }>(items: readonly T[], changes: ReadonlyMap<string, T | null>): Record<string, T> {
  const result = Object.fromEntries(items.map((item) => [item.id, item]))
  for (const [id, item] of changes) {
    if (item) result[id] = item
    else delete result[id]
  }
  return result
}

export function fetchAttentionSummaries(rpc: RpcConnection): Promise<Record<string, Conversation>> {
  return fetchList(rpc, attentionSummaryParams(rpc))
}

export async function fetchMemberSummaries(rpc: RpcConnection): Promise<Record<string, Conversation>> {
  const listed = await fetchList(rpc, { includeTasks: true, includeDelegates: true, includeSquads: true, membersOnly: true })
  return Object.fromEntries(Object.entries(listed).filter(([, each]) => isMember(each)))
}

async function fetchList(rpc: RpcConnection, params: RpcParams<'conversations.list'>): Promise<Record<string, Conversation>> {
  const changes = new Map<string, Conversation | null>()
  const offChanged = rpc.on('conversations.changed', ({ conversation }) => changes.set(conversation.id, conversation))
  const offDeleted = rpc.on('conversations.deleted', ({ id }) => changes.set(id, null))
  try {
    const items = await rpc.call('conversations.list', params)
    return replaySummaryChanges(items, changes)
  } finally {
    offChanged()
    offDeleted()
  }
}
