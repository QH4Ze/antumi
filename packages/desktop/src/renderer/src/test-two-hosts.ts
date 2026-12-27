import { Conversation, createRpcClient, Discussion, Task, type RpcConnection } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import type { CoreState } from './host-store'
import { coreOf, registerHost } from './hosts'

// Two computers for tests of a window that shows both: this one, and one reached over SSH as "box".
export const HERE: HostKey = 'local'
export const BOX: HostKey = 'ssh:dev@box.example.com'

export const uuid = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
export const chat = (n: number, title: string, patch: Partial<Conversation> = {}) => Conversation.parse({
  id: uuid(n), title, titleLocked: false, agent: 'claude', workspacePath: '/w', projectPaths: ['/code/app'], managedWorkspace: false,
  sessionId: null, createdAt: n, updatedAt: n, ...patch
})
export const task = (n: number, title: string, patch: Partial<Task> = {}) => Task.parse({
  id: uuid(n), title, details: '', status: 'pending', repos: [{ path: '/code/app', baseBranch: 'main', branch: null, worktreePath: null }],
  dependsOn: [], agent: 'claude', createdAt: n, updatedAt: n, ...patch
})
export const discussion = (n: number, title: string, patch: Partial<Discussion> = {}) => Discussion.parse({
  id: uuid(n), title, topic: 'Topic', projectPaths: [], members: [], chairId: uuid(91), format: 'free', maxRounds: 1, anonymous: false,
  state: 'done', step: null, round: 1, lastRound: 1, pinnedAt: null, archivedAt: null, createdAt: n, updatedAt: n, ...patch
})
export const byId = <T extends { id: string }>(...all: T[]): Record<string, T> => Object.fromEntries(all.map((each) => [each.id, each]))

export const SILENT = Symbol('no answer')

type Answer = (params: unknown) => unknown

// A core that keeps what it was asked, and answers by method: an Error refuses, SILENT never answers,
// and what it was given no answer for is null, or an empty list.
export function fakeCore(answers: Record<string, Answer> = {}, features: string[] = []) {
  const asked: { method: string; params: unknown }[] = []
  const client = createRpcClient((frame) => {
    const { id, method, params } = JSON.parse(frame)
    asked.push({ method, params })
    const answer = answers[method]
    const result = answer ? answer(params) : method.endsWith('.list') ? [] : null
    if (result === SILENT) return
    void Promise.resolve(result).then((settled) => client.receive(JSON.stringify({ jsonrpc: '2.0', id, ...(settled instanceof Error ? { error: { code: -32000, message: settled.message } } : { result: settled }) })))
  })
  const rpc: RpcConnection = { ...client, features, close: () => {}, closed: new Promise(() => {}) }
  return { rpc, asked, methods: () => asked.map((each) => each.method), params: (method: string) => asked.filter((each) => each.method === method).map((each) => each.params) }
}

// A host that has said what it has, as one is once its first connection is up.
export function connected(host: HostKey, state: Partial<CoreState> = {}): void {
  registerHost(host).setState({ connection: 'connected', rpc: fakeCore({}, ['conversation-archive', 'attention-summaries', 'discussions']).rpc, attentionSummaryMode: 'complete', attentionSummaryLoading: false, ...state })
}

export const outOfReach = (host: HostKey): void => { coreOf(host).setState({ rpc: null, connection: 'connecting' }) }
