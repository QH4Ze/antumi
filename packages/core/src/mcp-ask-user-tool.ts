import { ASK_USER_TOOL, MAX_USER_QUESTIONS, MAX_USER_QUESTION_OPTIONS, UserQuestionsInput, type RpcConnection } from '@antumi/protocol'
import { mcpInputSchema } from './mcp-schema'

const description = `给用户留问题，不等回答：需要用户拿主意、而用户可能不在时用。会话里会出现一张问题卡片，用户什么时候答都行，不会超时，也不会有人代答；回答作为新消息发给你，必要时会把你重新叫起来。能从任务里推出来的、能合理假设的不要问。一次最多 ${MAX_USER_QUESTIONS} 个问题，每个最多 ${MAX_USER_QUESTION_OPTIONS} 个选项；选项写进 options，不要写在问题文字里，recommended 填你推荐的那个选项的 label。每个问题单独看也要能看懂，context 用几句话说明在做什么、为什么要问。同一会话只保留一份没答的提问，再次调用会取代上一份。它只收集回答，不批准任何操作：要用户批准的操作照常走审批。`

const text = (value: string, isError = false) => ({ content: [{ type: 'text' as const, text: value }], isError })

// An agent's questions to the user, left with core (UserQuestions). id: its own conversation.
export function askUserToolOverCore(withCore: <T>(action: (rpc: RpcConnection) => Promise<T>) => Promise<T>, id: string) {
  return [{
    spec: { name: ASK_USER_TOOL, description, inputSchema: mcpInputSchema(UserQuestionsInput),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
    run: async (raw: Record<string, unknown>) => {
      const args = UserQuestionsInput.safeParse(raw)
      if (!args.success) return text(`参数不对，没有提问：${args.error.issues.map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`).join('；')}`, true)
      try {
        const { replaced } = await withCore((rpc) => rpc.call('conversations.askUser', { id, ...args.data }))
        return text(`${replaced ? '问题已留给用户，取代了之前没答的提问；之前那份里仍然要问的，并进来再问一次。' : '问题已留给用户。'}把不依赖答案的事做完后结束这一轮，不要等，也不要假设答案；回答会作为新消息发给你。`)
      } catch (error) {
        return text(`没能提问：${error instanceof Error ? error.message : String(error)}`, true)
      }
    }
  }]
}
