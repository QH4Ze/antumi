import { describe, expect, it, vi } from 'vitest'
import { AgentCall, RpcRequest, rpcSchemas, createRpcClient, type RpcConnection } from '@antumi/protocol'
import { agentCallsFeed, callDoingText, isAgentCallDelivery, isAgentCallQuestion, isAgentCallResult } from './agent-calls'
import { pathShortener } from './chat-state'

const call = AgentCall.parse({ result: null, error: null, delivered: false,
  id: '11111111-1111-4111-8111-111111111111', parentId: '22222222-2222-4222-8222-222222222222', conversationId: '33333333-3333-4333-8333-333333333333',
  profile: { id: '44444444-4444-4444-8444-444444444444', name: '审查员', agent: 'codex', archivedAt: null, createdAt: 0, updatedAt: 0 },
  instruction: 'Review', permissionMode: 'readOnly', readOnly: true, state: 'queued', createdAt: 15, updatedAt: 15
})
function connection() {
  const sent: Array<ReturnType<typeof RpcRequest.parse>> = []
  const client = createRpcClient((frame) => sent.push(RpcRequest.parse(JSON.parse(frame))))
  const rpc: RpcConnection = { ...client, features: ['agent-profiles'], close() {}, closed: new Promise(() => {}) }
  return { rpc, sent, reply: (index: number, result: unknown) => rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[index]?.id, result })), notify: (next: AgentCall) => rpc.receive(JSON.stringify({ jsonrpc: '2.0', method: 'agentCalls.changed', params: { call: next } })) }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('delegation live feed', () => {
  it('loads delegation pages on demand and preserves changes during both reads', async () => {
    const { rpc, sent, reply, notify } = connection()
    const feed = agentCallsFeed({ ...rpc, features: ['agent-profiles', 'agent-call-pages'] }, call.parentId)
    const stop = feed.subscribe(() => {})
    try {
      expect(sent[0]?.method).toBe('agentCalls.index')
      const history = Array.from({ length: 25 }, (_, createdAt) => ({ ...call, id: crypto.randomUUID(), createdAt, state: 'completed' as const }))
      notify({ ...call, state: 'awaiting' })
      reply(0, [call, ...history])
      await settle()
      expect(sent[1]?.params).toMatchObject({ ids: expect.arrayContaining([history.at(-1)!.id]) })
      notify({ ...history.at(-1)!, state: 'running' })
      reply(1, history.slice(-20))
      await settle()
      expect(feed.getSnapshot().calls?.find((row) => row.id === call.id)?.state).toBe('awaiting')
      expect(feed.getSnapshot().calls?.find((row) => row.id === history.at(-1)!.id)?.state).toBe('running')
      expect(sent).toHaveLength(2)
      feed.getSnapshot().request?.([history[0]!.id])
      expect(sent[2]?.params).toEqual({ id: call.parentId, ids: [history[0]!.id] })
      stop()
      reply(2, [history[0]])
      await settle()
      expect(feed.getSnapshot().calls?.some((row) => row.id === history[0]!.id)).toBe(false)
    } finally { stop() }
  })

  it('keeps older delegations on screen while a chat come back to reads its pages, less those that moved on', async () => {
    const { rpc, sent, reply, notify } = connection()
    const feed = agentCallsFeed({ ...rpc, features: ['agent-profiles', 'agent-call-pages'] }, call.parentId)
    const history = Array.from({ length: 22 }, (_, createdAt) => ({ ...call, id: crypto.randomUUID(), createdAt, state: 'completed' as const }))
    const [resumed, older] = [history[0]!, history[1]!]
    const shown = () => feed.getSnapshot().calls?.map((row) => row.id) ?? []
    feed.subscribe(() => {})()
    const leave = feed.subscribe(() => {})
    reply(1, history)
    await settle()
    reply(2, history.slice(-20))
    await settle()
    feed.getSnapshot().request?.([resumed.id, older.id])
    reply(3, [resumed, older])
    await settle()
    expect(shown()).toHaveLength(22)
    leave()
    const stop = feed.subscribe(() => {})
    try {
      notify({ ...history.at(-1)!, updatedAt: 99 })
      expect(shown()).toHaveLength(22)
      reply(4, history.map((row) => row === resumed ? { ...row, state: 'failed' as const, attempt: 1 } : row))
      await settle()
      expect(sent[5]?.params).not.toMatchObject({ ids: expect.arrayContaining([older.id]) })
      reply(5, history.slice(-20))
      await settle()
      expect(shown()).toContain(older.id)
      expect(shown()).not.toContain(resumed.id)
      expect(new Set(shown()).size).toBe(21)
    } finally { stop() }
  })

  it.each([0, 1, 40, 41])('bounds page size and refuses partial acknowledgement for %i IDs', (length) => {
    const params = { id: call.parentId, ids: Array.from({ length }, () => crypto.randomUUID()) }
    const schema = rpcSchemas['agentCalls.list'].params
    expect(schema.safeParse(params).success).toBe(length >= 1 && length <= 40)
    expect(schema.safeParse({ ...params, read: true }).success).toBe(false)
  })

  it('shares chat and inspector subscriptions, buffers events during list loading and detaches after the last reader', async () => {
    const { rpc, sent, reply, notify } = connection()
    const feed = agentCallsFeed(rpc, call.parentId)
    expect(agentCallsFeed(rpc, call.parentId)).toBe(feed)
    const changed = vi.fn()
    const stopChat = feed.subscribe(changed)
    const stopInspector = feed.subscribe(() => {})
    expect(sent).toHaveLength(1)
    notify({ ...call, state: 'running' })
    reply(0, [call])
    await settle()
    expect(feed.getSnapshot().calls).toMatchObject([{ state: 'running' }])
    notify({ ...call, parentId: '55555555-5555-4555-8555-555555555555', state: 'failed' })
    expect(feed.getSnapshot().calls?.[0]?.state).toBe('running')
    stopChat()
    notify({ ...call, state: 'completed', result: 'Ready' })
    expect(feed.getSnapshot().calls).toMatchObject([{ state: 'completed', result: 'Ready' }])
    stopInspector()
    const snapshot = feed.getSnapshot()
    notify({ ...call, state: 'cancelled' })
    expect(feed.getSnapshot()).toBe(snapshot)
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('ignores an abandoned list reply and refreshes on reopen; a different connection starts empty', async () => {
    const { rpc, sent, reply } = connection()
    const feed = agentCallsFeed(rpc, call.parentId)
    const stop = feed.subscribe(() => {})
    stop()
    reply(0, [call])
    await settle()
    expect(feed.getSnapshot().calls).toBeNull()
    const close = feed.subscribe(() => {})
    expect(sent).toHaveLength(2)
    reply(1, [{ ...call, state: 'completed' }])
    await settle()
    expect(feed.getSnapshot().calls?.[0]?.state).toBe('completed')
    expect(agentCallsFeed(connection().rpc, call.parentId).getSnapshot().calls).toBeNull()
    close()
  })
})

describe('what core hands the caller of its members', () => {
  it('tells a question apart from a result, and both from the user\'s own words', () => {
    const asked = { kind: 'user' as const, id: `u:agent-question:${call.id}#1` }
    const returned = { kind: 'user' as const, id: `u:agent-result:${call.id}` }
    expect([isAgentCallQuestion(asked), isAgentCallResult(asked), isAgentCallDelivery(asked)]).toEqual([true, false, true])
    expect([isAgentCallQuestion(returned), isAgentCallResult(returned), isAgentCallDelivery(returned)]).toEqual([false, true, true])
    expect(isAgentCallDelivery({ kind: 'user', id: 'u:my-message' })).toBe(false)
  })
})

describe('callDoingText', () => {
  it('formats tool and step summaries, shortening worktree and project paths and folding newlines', () => {
    const shorten = pathShortener(['/repo/app'])
    expect(callDoingText({ tool: 'Read', title: '/repo/app/src/index.ts' }, shorten)).toBe('读取 src/index.ts')
    expect(callDoingText({ tool: 'Edit', title: '/wt/call-1/src/card.tsx' }, shorten, '/wt/call-1')).toBe('编辑 src/card.tsx')
    expect(callDoingText({ tool: 'Bash', title: 'pnpm test\n  --run' }, shorten)).toBe('命令 pnpm test --run')
    expect(callDoingText({ tool: null, title: '  核对状态同步逻辑  ' }, shorten)).toBe('核对状态同步逻辑')
    expect(callDoingText({ tool: null, title: '   ' }, shorten)).toBeNull()
    expect(callDoingText(null, shorten)).toBeNull()
  })
})
