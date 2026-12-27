import { z } from 'zod'
import { WAKE_CANCEL_TOOL, WAKE_TOOL, WakeInput, type RpcConnection, type Wake } from '@antumi/protocol'
import { mcpInputSchema } from './mcp-schema'

const wakeDescription = '到点把 note 作为新消息发进这条会话，叫醒你自己。after_minutes（几分钟后）和 at（带时区的 ISO 时间）给一个；note 写清到时候要看什么、做什么。约完没有别的事就结束这一轮。'
const cancelDescription = `取消这条会话里还没到点的一个叫醒，id 来自 ${WAKE_TOOL} 的返回。要等的事已经有结果时用。`
const CancelInput = z.object({ id: z.string().uuid() })
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false }

const text = (value: string, isError = false) => ({ content: [{ type: 'text' as const, text: value }], isError })
const problems = (error: z.ZodError) => error.issues.map((issue) => `${issue.path.join('.') || '参数'} ${issue.message}`).join('；')
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

// The moment as at takes it, on this computer's clock.
function localTime(ms: number): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const offset = -new Date(ms).getTimezoneOffset()
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  return `${new Date(ms + offset * 60_000).toISOString().slice(0, 19)}${zone}`
}

function listed(waiting: readonly Wake[]): string {
  if (waiting.length === 0) return '这条会话现在没有还没到点的叫醒。'
  const start = (note: string) => { const flat = note.replace(/\s+/g, ' '); return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat }
  return `这条会话还没到点的叫醒：\n${waiting.map((each) => `- ${each.id}　${localTime(each.at)}　${start(each.note)}`).join('\n')}`
}

// An agent's wake-ups for its own conversation, id.
export function wakeToolsOverCore(withCore: <T>(action: (rpc: RpcConnection) => Promise<T>) => Promise<T>, id: string) {
  return [{
    spec: { name: WAKE_TOOL, description: wakeDescription, inputSchema: mcpInputSchema(WakeInput), annotations },
    run: async (raw: Record<string, unknown>) => {
      const args = WakeInput.safeParse(raw)
      if (!args.success) return text(`参数不对，没有约：${problems(args.error)}`, true)
      try {
        const { wake, waiting } = await withCore((rpc) => rpc.call('conversations.wakeMe', { id, ...args.data }))
        return text(`已约在 ${localTime(wake.at)} 叫醒你（id ${wake.id}）。没有别的事就结束这一轮。\n${listed(waiting)}`)
      } catch (error) {
        return text(`没能约叫醒：${reason(error)}`, true)
      }
    }
  }, {
    spec: { name: WAKE_CANCEL_TOOL, description: cancelDescription, inputSchema: mcpInputSchema(CancelInput), annotations },
    run: async (raw: Record<string, unknown>) => {
      const args = CancelInput.safeParse(raw)
      if (!args.success) return text(`参数不对，没有取消：${problems(args.error)}`, true)
      try {
        const { waiting } = await withCore((rpc) => rpc.call('conversations.cancelWake', { id, wakeId: args.data.id }))
        return text(`已取消。${listed(waiting)}`)
      } catch (error) {
        return text(`没能取消：${reason(error)}`, true)
      }
    }
  }]
}
