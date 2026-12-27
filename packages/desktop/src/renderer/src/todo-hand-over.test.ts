import { beforeEach, describe, expect, it } from 'vitest'
import { AgentProfile, Conversation, createRpcClient, RpcRequest, Task, TodoItem, type RpcConnection } from '@antumi/protocol'
import { takeComposerInsertions } from './composer-insertions'
import { getAllTodos } from './conversation-todos'
import { handOver } from './todo-hand-over'
import { useWindow } from './window-store'
import { TEST_HOST, testCore } from './test-host'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const agent = AgentProfile.parse({ id: id(1), name: '值班', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })
const chat = (n: number, patch: object = {}) => Conversation.parse({
  id: id(n), title: '巡视', titleLocked: true, agent: 'claude', workspacePath: '/w', projectPaths: [], managedWorkspace: false, sessionId: null, createdAt: n, updatedAt: n, ...patch
})
const item = TodoItem.parse({ id: 'i', text: '检查挂了', owner: 'user', done: false, createdAt: 1, doneAt: null, ask: '看看检查为什么挂了' })
const handed = [{ id: 'g', title: '巡视', note: null, createdAt: 1, updatedAt: 1, items: [{ ...item, handedAt: 5 }] }]

function connect(home: Conversation | null): string[] {
  const called: string[] = []
  const client = createRpcClient((frame) => {
    const request = RpcRequest.parse(JSON.parse(frame))
    called.push(request.method)
    const answer = request.method === 'todos.handOver' ? { result: handed } : home ? { result: home } : { error: { code: -32000, message: 'no' } }
    queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...answer })))
  })
  const rpc: RpcConnection = { ...client, features: ['agent-home', 'todo-asks'], close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc })
  return called
}

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  testCore.setState({ agentProfiles: { [agent.id]: agent }, conversations: { [id(2)]: chat(2, { profile: agent, routineId: id(9) }), [id(3)]: chat(3) } })
})

describe('handOver', () => {
  it("puts the ask in the saved agent's home, unsent, and notes it on the item", async () => {
    const called = connect(chat(10, { profile: agent }))
    await handOver(TEST_HOST, id(2), 'g', item)
    expect(called).toEqual(['agentProfiles.openHome', 'todos.handOver'])
    expect(useWindow.getState().selectedConversationId).toBe(id(10))
    expect(takeComposerInsertions(id(10))).toEqual([{ text: '看看检查为什么挂了', images: [] }])
    expect(getAllTodos()[id(2)]).toEqual(handed)
  })

  it('stays in the conversation where no saved agent wrote it, its agent has no home, or it is a task\'s', async () => {
    const called = connect(null)
    await handOver(TEST_HOST, id(3), 'g', item)
    expect(useWindow.getState().selectedConversationId).toBe(id(3))
    testCore.setState({ agentProfiles: { [agent.id]: { ...agent, audience: 'channels' } } })
    await handOver(TEST_HOST, id(2), 'g', item)
    expect(useWindow.getState().selectedConversationId).toBe(id(2))
    const task = Task.parse({ id: 'task', title: '任务', details: '', status: 'running', repos: [], dependsOn: [], agent: 'claude', conversationId: id(4), createdAt: 1, updatedAt: 1 })
    testCore.setState({ agentProfiles: { [agent.id]: agent }, tasks: { task }, conversations: { [id(4)]: chat(4, { profile: agent, taskId: 'task' }) } })
    await handOver(TEST_HOST, id(4), 'g', item)
    expect(useWindow.getState()).toMatchObject({ section: 'tasks', selectedId: 'task', view: 'chat' })
    for (const n of [2, 3, 4]) expect(takeComposerInsertions(id(n))).toHaveLength(1)
    expect(called).toEqual(['todos.handOver', 'todos.handOver', 'todos.handOver'])
  })

  it('notes nothing where the home could not be opened', async () => {
    const called = connect(null)
    await handOver(TEST_HOST, id(2), 'g', item)
    expect(called).toEqual(['agentProfiles.openHome'])
    expect(useWindow.getState().error).not.toBeNull()
  })
})
