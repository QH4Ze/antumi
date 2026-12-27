import { describe, expect, it } from 'vitest'
import { conversationLink, conversationReferenceUrl, RpcError, type RpcConnection } from '@antumi/protocol'
import { antumiReadTools } from './agent-command'
import { conversationLinkToolOverCore } from './mcp-conversation-link-tool'
import { checkPreviewFile, createMcpHandler } from './mcp-server'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const [SELF, OTHER, TASK, TASK_CHAT, NEW_TASK, GROUP, GONE] = [1, 2, 3, 4, 5, 6, 7].map(id) as [string, string, string, string, string, string, string]

// A core that has these and refuses the rest as core does.
const records: Record<string, Record<string, unknown>> = {
  'conversations.get': { [OTHER]: { id: OTHER }, [TASK_CHAT]: { id: TASK_CHAT } },
  'tasks.get': { [TASK]: { conversationId: TASK_CHAT }, [NEW_TASK]: { conversationId: null } },
  'discussions.get': { [GROUP]: { id: GROUP } }
}
const missing: Record<string, string> = { 'conversations.get': 'conversation-not-found', 'tasks.get': 'task-not-found', 'discussions.get': 'discussion-not-found' }
let calls = 0
const rpc = {
  call: async (method: string, params: { id: string }) => {
    calls++
    const found = records[method]?.[params.id]
    if (!found) throw new RpcError('no', -32000, missing[method] ?? null)
    return found
  }
}
// Only call is used; the rest of a connection never is.
const withCore = async <T>(work: (connection: RpcConnection) => Promise<T>): Promise<T> => work(Object.assign(Object.create(null), rpc))
const [tool] = conversationLinkToolOverCore(withCore, SELF)
const ask = async (args: Record<string, unknown>) => {
  const { content, isError } = await tool!.run(args)
  return { text: content[0]!.text, isError }
}

describe('the conversation link tool', () => {
  it('answers with the link of its own conversation, to an agent that only plans too, asking core nothing', async () => {
    const handle = createMcpHandler({ preview: checkPreviewFile, planOnly: true, conversationLink: conversationLinkToolOverCore(withCore, SELF) })
    const answer = await handle(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'conversation_link', arguments: {} } }))
    expect(answer?.result).toEqual({ content: [{ type: 'text', text: conversationLink(SELF) }], isError: false })
    expect(calls).toBe(0)
  })

  it('gives others\' by id or reference, a task\'s by its conversation', async () => {
    expect(await ask({ ids: [OTHER, conversationReferenceUrl(TASK_CHAT), TASK] })).toEqual({
      text: `${OTHER}：${conversationLink(OTHER)}\n${conversationReferenceUrl(TASK_CHAT)}：${conversationLink(TASK_CHAT)}\n${TASK}：${conversationLink(TASK_CHAT)}`,
      isError: false
    })
  })

  it('says which have no link, and why, beside those that do', async () => {
    const { text, isError } = await ask({ ids: [OTHER, NEW_TASK, GROUP, GONE, '00000002'] })
    expect(text.split('\n')).toEqual([
      `${OTHER}：${conversationLink(OTHER)}`, `${NEW_TASK}：这个任务还没开始聊天，没有链接`, `${GROUP}：群聊没有链接`,
      `${GONE}：没有这条会话，可能已删除`, '00000002：不是完整的 id'
    ])
    expect(isError).toBe(false)
    expect((await ask({ ids: [GONE] })).isError).toBe(true)
  })

  it('names no conversation in what every conversation is sent, and asks the user nothing', () => {
    expect(JSON.stringify(tool!.spec)).not.toContain(SELF)
    expect(antumiReadTools(true)).toContain('conversation_link')
  })
})
