import { z } from 'zod'
import { CONVERSATION_LINK_TOOL, conversationLink, conversationReferenceId, RpcError, type RpcConnection } from '@antumi/protocol'
import { mcpInputSchema } from './mcp-schema'

const Input = z.object({
  ids: z.array(z.string().trim().min(1)).max(100).optional().describe('别的会话：history_list 列出的完整 id，或用户引用的 antumi://conversation/<id>')
})

const text = (value: string, isError = false) => ({ content: [{ type: 'text' as const, text: value }], isError })
type Found = { link: string } | { problem: string }

// A read of core's, or null where it has nothing by that id. Any other failure says nothing of
// whether it is there.
async function orNone<T>(reading: Promise<T>, reason: string): Promise<T | null> {
  return reading.catch((error: unknown) => {
    if (error instanceof RpcError && error.reason === reason) return null
    throw error
  })
}

// history_list gives tasks and group chats with ids of their own, which the link does not open: a
// task goes by the conversation it has, and a group chat has no link.
async function find(rpc: RpcConnection, given: string): Promise<Found> {
  const id = conversationReferenceId(given) ?? given
  if (!z.string().uuid().safeParse(id).success) return { problem: '不是完整的 id' }
  const conversation = await orNone(rpc.call('conversations.get', { id }), 'conversation-not-found')
  if (conversation) return { link: conversationLink(conversation.id) }
  const task = await orNone(rpc.call('tasks.get', { id }), 'task-not-found')
  if (task) return task.conversationId ? { link: conversationLink(task.conversationId) } : { problem: '这个任务还没开始聊天，没有链接' }
  if (await orNone(rpc.call('discussions.get', { id }), 'discussion-not-found')) return { problem: '群聊没有链接' }
  return { problem: '没有这条会话，可能已删除' }
}

// The link of the conversation asking, self, or of others. It is in the answer rather than the
// description, which is the same for every conversation and so stays in the prompt cache they share.
// Others are looked up first, so that no link that opens nothing ends up in a document.
export function conversationLinkToolOverCore(withCore: <T>(action: (rpc: RpcConnection) => Promise<T>) => Promise<T>, self: string) {
  return [{
    spec: {
      name: CONVERSATION_LINK_TOOL,
      description: '返回会话的链接，点开就回到 Antumi 里的那条会话；不传 ids 就是这条会话的。要附会话链接时用，不要自己拼。',
      inputSchema: mcpInputSchema(Input),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    run: async (raw: Record<string, unknown>) => {
      const args = Input.safeParse(raw)
      if (!args.success) return text('ids 需要是 1–100 个 id 的数组；要这条会话自己的链接就不传。', true)
      const ids = [...new Set(args.data.ids ?? [])]
      if (ids.length === 0) return text(conversationLink(self))
      try {
        const found = await withCore((rpc) => Promise.all(ids.map((id) => find(rpc, id))))
        return text(ids.map((id, index) => {
          const each = found[index]!
          return `${id}：${'link' in each ? each.link : each.problem}`
        }).join('\n'), found.every((each) => 'problem' in each))
      } catch (error) {
        return text(`没能查到：${error instanceof Error ? error.message : String(error)}`, true)
      }
    }
  }]
}
