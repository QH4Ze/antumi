import { agentCallOpen, type AgentCall, type AgentCallIndex } from './agent-profile'
import { RpcError, type RpcClient } from './client'

export type AgentCallSnapshot = {
  calls: readonly AgentCall[] | null
  index?: readonly AgentCallIndex[]
  error: string | null
  request?: (ids: readonly string[]) => void
}

// A change may arrive before the index or while a detail page is on its way. Neither can
// replace a call already received on the live subscription.
export function followAgentCalls(rpc: RpcClient, id: string, paged: boolean, publish: (next: AgentCallSnapshot) => void, describe: (error: unknown) => string = String) {
  const index = new Map<string, AgentCallIndex>()
  const calls = new Map<string, AgentCall>()
  const pending = new Set<string>()
  let active = true
  let ready = false
  let loading = false
  const show = () => {
    if (!active) return
    if (ready) publish({ calls: [...calls.values()], index: [...index.values()], error: null, request })
    else publish({ calls: [...calls.values()], error: null })
  }
  const fail = (error: unknown) => {
    if (active) publish({ calls: ready ? [...calls.values()] : null, index: [...index.values()], error: describe(error) })
  }
  const off = rpc.on('agentCalls.changed', ({ call }) => {
    if (!active || call.parentId !== id) return
    calls.set(call.id, call)
    index.set(call.id, call)
    show()
  })
  async function read(ids: string[]): Promise<void> {
    if (!active) return
    try {
      const rows = await rpc.call('agentCalls.list', { id, ids })
      if (!active) return
      for (const call of rows) {
        if (!calls.has(call.id)) {
          calls.set(call.id, call)
          index.set(call.id, call)
        }
      }
      for (const key of ids) if (!calls.has(key)) index.delete(key)
    } catch (error) {
      if (!(error instanceof RpcError) || error.reason !== 'mobile-response-too-large') throw error
      // One call no phone can take must not hold back the rest.
      if (ids.length === 1) { index.delete(ids[0]!); return }
      const half = Math.floor(ids.length / 2)
      await read(ids.slice(0, half))
      await read(ids.slice(half))
    }
  }
  async function drain() {
    loading = true
    try {
      while (active && pending.size) {
        const ids = [...pending].slice(0, 20)
        await read(ids)
        for (const key of ids) pending.delete(key)
        ready = true
        show()
      }
    } finally { loading = false }
  }
  function request(ids: readonly string[]) {
    if (!active || !paged) return
    for (const key of ids) if (index.has(key) && !calls.has(key)) pending.add(key)
    if (!loading && pending.size) void drain().catch(fail)
  }
  async function start() {
    if (paged) {
      const rows = await rpc.call('agentCalls.index', { id })
      if (!active) return
      for (const row of rows) if (!index.has(row.id)) index.set(row.id, row)
      const newest = rows.slice(-20)
      request([...rows.filter(agentCallOpen), ...newest].map((row) => row.id))
      if (loading) return
    } else {
      const rows = await rpc.call('agentCalls.list', { id })
      if (!active) return
      for (const call of rows) {
        if (calls.has(call.id)) continue
        index.set(call.id, call)
        calls.set(call.id, call)
      }
    }
    ready = true
    show()
  }
  void start().catch(fail)
  return () => { active = false; off() }
}
