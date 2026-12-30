import { AGENT_CALL_TOOLS, SQUAD_CALL_TOOLS, TASK_CALL_TOOLS, type SquadCall, type AgentCall, type AgentCallIndex, type ChatItem, type TaskCall } from '@antumi/protocol'
import type { ChatBlock } from './chat-state'
import { agentQuestionCallIds, agentResultCallIds } from './delegation-delivery'

function itemsOf(block: ChatBlock): readonly ChatItem[] {
  if (block.kind === 'entry') return block.entry.kind === 'item' ? [block.entry.item] : []
  if (block.kind === 'fold') return block.blocks.flatMap(itemsOf)
  if ('tools' in block) return block.tools
  return []
}

function dispatchIds(output: string | null): string[] {
  return output?.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi) ?? []
}

function dispatchRef(input: string | null): string | null {
  if (!input) return null
  try {
    const parsed: unknown = JSON.parse(input)
    return typeof parsed === 'object' && parsed !== null && 'ref' in parsed && typeof parsed.ref === 'string' ? parsed.ref : null
  } catch { return null } // An incomplete dispatch may not have JSON yet.
}

// Each call belongs beside the outer block even when its dispatch is inside a fold. Keep the
// first output naming it, but the last attempt by ref, preferring one that was not refused.
function delegationPositions(blocks: readonly ChatBlock[], tool: string) {
  const byId = new Map<string, number>()
  const byRef = new Map<string, number>()
  const attempts = new Map<string, number>()
  const deliveries = new Map<string, number>()
  const starts: { at: number; index: number }[] = []
  blocks.forEach((block, index) => {
    let at = Infinity
    for (const item of itemsOf(block)) {
      at = Math.min(at, item.at)
      if (item.kind === 'user') {
        for (const id of agentResultCallIds(item)) if (!deliveries.has(id)) deliveries.set(id, index)
      }
      if (item.kind !== 'tool' || !item.name.endsWith(tool)) continue
      for (const id of dispatchIds(item.output)) if (!byId.has(id)) byId.set(id, index)
      const ref = dispatchRef(item.input)
      if (!ref) continue
      attempts.set(ref, index)
      if (item.status !== 'failed' && item.status !== 'denied') byRef.set(ref, index)
    }
    if (at !== Infinity) starts.push({ at, index })
  })
  return { byId, byRef, attempts, deliveries, starts }
}

// Place each call's card beside its dispatch, outside folded steps, and those dispatched at the same
// place together, as one fan-out. A partial history may only contain the returned result; keep that
// card beside the return until its older dispatch is loaded.
function placeDelegations<T extends { id: string; ref: string | null; createdAt: number }>(blocks: readonly ChatBlock[], calls: readonly T[], hasOlder: boolean, tool: string, blockFor: (calls: T[]) => ChatBlock): ChatBlock[] {
  const { byId, byRef, attempts, deliveries, starts } = delegationPositions(blocks, tool)
  const slots = new Map<number, T[]>()
  let byTime: typeof starts | undefined
  let next = 0
  for (const call of [...calls].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
    let anchor = byId.get(call.id) ?? (call.ref ? byRef.get(call.ref) ?? attempts.get(call.ref) : undefined)
    if (anchor === undefined) {
      // Blocks may be out of time order, but calls arrive here oldest first. Walk the times once.
      byTime ??= starts.sort((a, b) => a.at - b.at || a.index - b.index)
      while ((byTime[next]?.at ?? Infinity) <= call.createdAt) next++
      const preceding = byTime[next - 1]?.index
      const delivery = deliveries.get(call.id)
      if (hasOlder && preceding === undefined) {
        if (delivery === undefined) continue
        anchor = delivery - 1
      } else {
        anchor = preceding ?? -1
        if (delivery !== undefined) anchor = Math.min(anchor, delivery - 1)
      }
    }
    const group = slots.get(anchor)
    if (group) group.push(call)
    else slots.set(anchor, [call])
  }
  const cards = (index: number): ChatBlock[] => {
    const calls = slots.get(index)
    return calls?.length ? [blockFor(calls)] : []
  }
  return [...cards(-1), ...blocks.flatMap((block, index) => [block, ...cards(index)])]
}

// The dispatch can be older than the current page even when its result is on screen.
export function visibleAgentCalls(items: readonly ChatItem[], index: readonly AgentCallIndex[], hasOlder: boolean): string[] {
  if (!hasOlder) return index.map((row) => row.id)
  // A stage cut short keeps its state item, as old as the stage itself: not where the page starts.
  const first = items.reduce((at, item) => item.kind === 'state' ? at : Math.min(at, item.at), Infinity)
  const ids = new Set(items.flatMap((item) => [...agentResultCallIds(item), ...agentQuestionCallIds(item)]))
  const refs = new Set<string>()
  for (const item of items) {
    if (item.kind !== 'tool' || !item.name.endsWith(AGENT_CALL_TOOLS.dispatch)) continue
    for (const id of dispatchIds(item.output)) ids.add(id)
    const ref = dispatchRef(item.input)
    if (ref) refs.add(ref)
  }
  return index.filter((row) => row.createdAt >= first || ids.has(row.id) || (row.ref && refs.has(row.ref))).map((row) => row.id)
}

export function withDelegations(blocks: readonly ChatBlock[], calls: readonly AgentCall[], hasOlder: boolean): ChatBlock[] {
  return placeDelegations(blocks, calls, hasOlder, AGENT_CALL_TOOLS.dispatch, (calls) => ({ kind: 'delegation', key: `delegation:${calls[0]!.id}`, calls }))
}
export function withTaskDelegations(blocks: readonly ChatBlock[], calls: readonly TaskCall[], hasOlder: boolean): ChatBlock[] {
  return placeDelegations(blocks, calls, hasOlder, TASK_CALL_TOOLS.dispatch, (calls) => ({ kind: 'taskDelegation', key: `task:${calls[0]!.id}`, calls }))
}
export function withTeamDelegations(blocks: readonly ChatBlock[], calls: readonly SquadCall[], hasOlder: boolean): ChatBlock[] {
  return placeDelegations(blocks, calls, hasOlder, SQUAD_CALL_TOOLS.dispatch, (calls) => ({ kind: 'teamDelegation', key: `team:${calls[0]!.id}`, calls }))
}
