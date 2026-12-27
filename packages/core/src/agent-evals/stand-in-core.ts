import { randomUUID } from 'node:crypto'
import { WebSocketServer } from 'ws'
import { AgentCall, CORE_FEATURES, coreUrl, isRpcMethod, PROTOCOL_VERSION, RpcRequest, rpcSchemas, TaskCall, wakeTime, type RpcMethod, type RpcParsedParams, type RpcResult } from '@antumi/protocol'
import { writeCoreEndpoint } from '@antumi/protocol/node'
import type { StandInContext } from './stand-in-context'

type Answers = { [M in RpcMethod]?: (params: RpcParsedParams<M>) => RpcResult<M> }

// Asked as the server starts, or by every tool before it does its work: no sign a call got through.
const GROUNDWORK = new Set<string>(['system.hello', 'system.chatSettings', 'conversations.get', 'conversations.mayAskUser', 'conversations.mayWake', 'conversations.ownsProcess',
  'squads.roster', 'sources.writeback', 'taskCalls.ofConversation', 'agentMemories.scope', 'previews.directory'])

const UNSERVED = '这个会话里暂时用不了'

// Core as Antumi's MCP server reaches it: says what the conversation is, takes what its tools ask
// and does none of it. asked: told of each request a tool makes, and whether core would have taken it.
export async function serveStandInCore(home: string, context: StandInContext, asked: (taken: boolean) => void): Promise<void> {
  const { conversation } = context
  const now = () => Date.now()
  const answers: Answers = {
    'system.hello': () => ({ protocolVersion: PROTOCOL_VERSION, serverVersion: '0.0.0', features: [...CORE_FEATURES] }),
    'conversations.get': () => conversation,
    'conversations.mayAskUser': () => ({ allowed: context.mayAskUser }),
    'conversations.mayWake': () => ({ allowed: context.mayWake }),
    'conversations.ownsProcess': () => ({ owns: true }),
    'squads.roster': () => null,
    'taskCalls.ofConversation': () => null,
    'previews.directory': () => ({ path: context.previews }),
    ...(context.memory ? { 'agentMemories.scope': () => context.memory } : {}),
    'agentCalls.targets': () => context.targets,
    'agentCalls.list': () => context.calls,
    'squadCalls.targets': () => [],
    'squadCalls.list': () => [],
    'taskCalls.list': () => [],
    'conversations.askUser': () => ({ replaced: false }),
    'conversations.propose': () => ({ replaced: false }),
    'conversations.askCaller': ({ text, options }) => ({ id: randomUUID(), text, options: options ?? [], askedAt: now(), attempt: 0, answer: null, answeredAt: null, answeredBy: null, delivered: false }),
    'conversations.wakeMe': (input) => {
      const when = wakeTime(input, now())
      if ('problem' in when) throw new Error(when.problem)
      const wake = { id: randomUUID(), at: when.at, note: input.note }
      return { wake, waiting: [wake] }
    },
    'conversations.cancelWake': () => ({ waiting: [] }),
    'agentCalls.steer': () => ({ ok: true, followUp: 1 }),
    'agentCalls.dispatch': ({ profileId, instruction, ref, workspace }) => {
      const target = context.targets.find((each) => each.profileId === profileId) ?? context.targets[0]
      if (!target) throw new Error('这个会话没有能委派的智能体。')
      const readOnly = target.capability !== 'develop'
      return AgentCall.parse({
        id: randomUUID(), parentId: conversation.id, conversationId: randomUUID(), instruction, ref: ref ?? null, workspace, readOnly,
        profile: { id: target.profileId ?? randomUUID(), name: target.name, description: target.description, agent: target.agent, capability: target.capability ?? 'readOnly', archivedAt: null, createdAt: now(), updatedAt: now() },
        permissionMode: 'acceptEdits', state: 'queued', result: null, error: null, delivered: false, createdAt: now(), updatedAt: now()
      })
    },
    'taskCalls.dispatch': ({ title, brief, ref, profileId, agent, plan }) => {
      const target = context.targets.find((each) => each.profileId === profileId)
      return TaskCall.parse({
        id: randomUUID(), parentId: conversation.id, taskId: randomUUID(), ref, title, brief, profileId: profileId ?? null, name: target?.name ?? agent ?? 'claude', agent: target?.agent ?? agent ?? 'claude',
        plan: plan ?? false, planning: false, permissionMode: 'acceptEdits', allowBypass: false, state: 'queued', createdAt: now(), updatedAt: now()
      })
    },
    'todos.list': () => [],
    'todos.routineOpen': () => [],
    'todos.agentAdd': ({ title, note, items }) => ({
      refused: [],
      groups: [{ id: randomUUID(), title, note: note ?? null, createdAt: now(), updatedAt: now(), items: items.map((item) => ({ ...item, id: randomUUID(), done: false, createdAt: now(), doneAt: null })) }]
    }),
    'todos.agentCheck': () => ({ conversationId: conversation.id, groups: [] }),
    'agentMemories.remember': ({ text }) => ({
      outcome: 'saved',
      memory: { id: randomUUID(), profileId: context.memory?.profileId ?? '', project: null, text, origin: 'agent', status: 'active', source: null, createdAt: now(), updatedAt: now() }
    }),
    'agentMemories.readHistory': () => ({ ok: true }),
    'conversations.list': () => [],
    'conversations.search': () => [],
    'tasks.list': () => [],
    'discussions.list': () => []
  }
  // One with no answer here is not refused: the scenario may have a preset for the tool.
  const answer = <M extends RpcMethod>(method: M, params: unknown): RpcResult<M> => {
    const handler: Answers[M] = answers[method]
    if (!handler) throw new Error(UNSERVED)
    return handler(rpcSchemas[method].params.parse(params))
  }

  const token = randomUUID()
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
  const address = server.address()
  if (typeof address !== 'object' || address === null) throw new Error('the stand-in core has no port')
  const endpoint = { port: address.port, token, pid: process.pid, protocolVersion: PROTOCOL_VERSION }
  server.on('connection', (socket, request) => {
    if (!coreUrl(endpoint).endsWith(request.url ?? '?')) { socket.close(); return }
    socket.on('message', (data) => {
      const request = RpcRequest.safeParse(JSON.parse(String(data)))
      if (!request.success) return
      const { id, method, params } = request.data
      let reply: object
      let taken = true
      try {
        if (!isRpcMethod(method)) throw new Error(UNSERVED)
        reply = { result: answer(method, params) }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        taken = message === UNSERVED
        reply = { error: { code: -32000, message } }
      }
      if (!GROUNDWORK.has(method)) asked(taken)
      socket.send(JSON.stringify({ jsonrpc: '2.0', id, ...reply }))
    })
  })
  await writeCoreEndpoint(endpoint, home)
}
