import { z } from 'zod'
import { cursorProviderError } from '@antumi/protocol'
import type { AcpDialect } from '../acp/acp-dialect'
import { AcpConfig } from '../acp/acp-schema'
import { CursorTodos } from './cursor-todos'

const ModelCatalog = z.looseObject({ models: z.array(z.looseObject({ value: z.string(), name: z.string(), configOptions: z.array(AcpConfig).catch([]) })) })
const RawTool = z.looseObject({ tool: z.string().optional(), toolName: z.string().optional(), _toolName: z.string().optional(), providerIdentifier: z.string().optional(), args: z.unknown().optional() })
const SubagentSpawned = z.looseObject({ _meta: z.looseObject({ cursor: z.looseObject({ toolCallId: z.string().optional() }).optional() }).optional() })

const CONNECTION_LOST = 'Cursor 连接服务时中断'

// authenticate also fetches Cursor's server config, and one dropped connection fails it whole.
// Its transport errors carry a Connect code: aborted for a reset, unavailable for no connection.
const authError = (text: string): string | null =>
  /^\[(?:aborted|unavailable)\]/.test(text) ? `${CONNECTION_LOST}，请检查网络或代理后重试（${text}）` : null

export const cursorConnectionLost = (message: string): boolean => message.startsWith(CONNECTION_LOST)

// Cursor CLI's ACP: its own model listing (which names reasoning levels), questions, plans and
// subagents, MCP tools named by their server, and transport errors written into the reply.
export const cursorDialect: AcpDialect = {
  name: 'Cursor',
  idPrefix: 'cursor',
  // Antumi's ask is Cursor's Agent mode, readOnly its Ask mode. Auto and bypass are
  // --auto-review / --force at process launch, not ACP session modes Cursor can switch in place.
  modes: { ask: 'agent', plan: 'plan', readOnly: 'ask' },
  processAuto: true,
  processBypass: true,
  clientMeta: { parameterizedModelPicker: true, subagents: true },
  authMethod: 'cursor_login',
  authError,
  createTodos: () => new CursorTodos(),
  models: { method: 'cursor/list_available_models', parse: (result) => ModelCatalog.safeParse(result).data?.models ?? null },
  toolName: (rawInput) => {
    const raw = RawTool.safeParse(rawInput).data
    if (raw?.providerIdentifier && raw.toolName) return `${raw.providerIdentifier}.${raw.toolName}`
    // Cursor marks its subagent call only in the input; Antumi knows a subagent as Task.
    if (raw?._toolName === 'task') return 'Task'
    return raw?.toolName ?? raw?.tool ?? null
  },
  // An MCP call's arguments, under the server and tool that name it.
  toolInput: (rawInput) => {
    const raw = RawTool.safeParse(rawInput).data
    return raw?.providerIdentifier && raw.toolName ? raw.args ?? rawInput : rawInput
  },
  subagentCall: (update) => SubagentSpawned.safeParse(update).data?._meta?.cursor?.toolCallId ?? null,
  requests: {
    question: 'cursor/ask_question',
    // Accepting a plan creates an artifact and ends the planning turn: carrying it out takes a
    // prompt of its own, in Agent mode.
    plan: { method: 'cursor/create_plan', runMode: 'ask', runModeLabel: 'Agent', prompt: {
      zh: '已确认上述计划，请在 Agent 模式按计划开始执行。先检查哪些步骤已经完成，避免重复操作。',
      en: 'The plan above is confirmed. Carry it out in Agent mode. Check first which steps are already done, so none is repeated.'
    } },
    acknowledged: ['cursor/task']
  },
  providerError: cursorProviderError
}
