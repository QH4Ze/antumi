import { z } from 'zod'
import { AttachmentId, DelegationMode, MAX_TASK_IMAGES, MAX_TASK_REPOS, SQUAD_CALL_TOOLS, SquadCallMessageText, squadCallState, type RpcConnection } from '@antumi/protocol'
import { mcpInputSchema } from './mcp-schema'

const Projects = z.array(z.string().trim().min(1).max(4000)).min(1).max(MAX_TASK_REPOS).optional()
const schemas = {
  list: z.object({}),
  dispatch: z.object({ squadId: z.string().uuid(), instruction: z.string().trim().min(1).max(20000), ref: z.string().min(1).max(200), images: z.array(AttachmentId).max(MAX_TASK_IMAGES).optional() }),
  status: z.object({}),
  message: z.object({ callId: z.string().uuid(), text: SquadCallMessageText }),
  cancel: z.object({ callId: z.string().uuid() })
}
// Optional parameters gated on core features so an older core never silently strips them.
const dispatchSchemas = {
  base: schemas.dispatch,
  mode: schemas.dispatch.extend({ permissionMode: DelegationMode.optional() }),
  projects: schemas.dispatch.extend({ projects: Projects }),
  both: schemas.dispatch.extend({ permissionMode: DelegationMode.optional(), projects: Projects })
}
const PICKED_MODE = '可传 permissionMode 让团队按它运行，不能比当前会话的模式宽；不传跟当前会话。'
const PICKED_PROJECTS = 'projects 可选，传当前会话的可写 Git 项目路径，首项为任务主项目；不传使用全部可写项目。'
const PROJECTS_UNSUPPORTED = '当前后台版本不支持为团队委派指定项目，请更新 Antumi 后重试'
const descriptions = {
  list: '查找当前会话可以调用的团队：准确的团队 id、成员分工、权限、额度和不可用原因。团队成员按需启动。',
  dispatch: '把独立开发工作交给指定团队，立即返回调用和任务记录。instruction 写目标、背景、文件范围和验收要求，团队看不到聊天历史；必要的图片传 images 附件 id。core 从当前会话干净的 Git 项目和提交创建独立任务 worktree，按已有授权直接开始，不提交或复制主目录的改动。ref 是唯一引用，重试沿用。',
  status: '查看团队调用和结果，不反复轮询。这里看到的结果不再自动投递。收到待验收成果后先重读最新版本，再按当前授权合并提交并重新验证；未提交改动不可覆盖。',
  message: '把后续要求发给派出过的团队，原队长在原会话、工作区和分支里接着做，不另建任务。用于和它做过的事有关的要求。还在做时排在队长这一轮之后；已交回或用户已验收的会重新开始，做完再交回；用户暂停的，用户要求继续时才发。它交回后你这边有相关新提交时写明提交号，让队长先合并。',
  cancel: '取消本会话的一项团队调用，通过现有任务流程停止团队；保留任务、分支和文件。继续或重试使用任务原有入口。'
}
// features: what the core serves; naming the team's mode needs caller-permission-mode, and picking
// a subset of the conversation's projects needs squad-call-projects; following up, team-call-message.
export function teamToolsOverCore(withCore: <T>(action: (rpc: RpcConnection) => Promise<T>) => Promise<T>, id: string, features: readonly string[] = []) {
  const modes = features.includes('caller-permission-mode')
  const projects = features.includes('squad-call-projects')
  const dispatchSchema = modes && projects ? dispatchSchemas.both : modes ? dispatchSchemas.mode : projects ? dispatchSchemas.projects : dispatchSchemas.base
  const dispatchDescription = `${descriptions.dispatch}${projects ? PICKED_PROJECTS : ''}${modes ? PICKED_MODE : ''}`
  const kinds = (['list', 'dispatch', 'status', 'message', 'cancel'] as const).filter((kind) => kind !== 'message' || features.includes('team-call-message'))
  return kinds.map((kind) => ({
    spec: { name: SQUAD_CALL_TOOLS[kind], description: kind === 'dispatch' ? dispatchDescription : descriptions[kind],
      inputSchema: mcpInputSchema(kind === 'dispatch' ? dispatchSchema : schemas[kind]),
      annotations: { readOnlyHint: kind === 'list' || kind === 'status', destructiveHint: false, idempotentHint: kind !== 'message', openWorldHint: false } },
    run: async (raw: Record<string, unknown>) => {
      try {
        if (kind === 'dispatch' && raw.projects !== undefined && !projects) throw new Error(PROJECTS_UNSUPPORTED)
        const result = await withCore(async (rpc) => {
          if (kind === 'list') return rpc.call('squadCalls.targets', { id })
          if (kind === 'status') {
            const calls = await rpc.call('squadCalls.list', { id, read: true })
            return calls.map((call) => ({ ...call, state: squadCallState(call) }))
          }
          if (kind === 'dispatch') {
            if (raw.projects !== undefined && !rpc.features.includes('squad-call-projects')) throw new Error(PROJECTS_UNSUPPORTED)
            return rpc.call('squadCalls.dispatch', { id, ...dispatchSchema.parse(raw) })
          }
          if (kind === 'message') {
            const call = await rpc.call('squadCalls.message', { id, ...schemas.message.parse(raw) })
            return { callId: call.id, team: call.squad.name, state: squadCallState(call), detail: '已交给原来的队长，做完会作为新结果送回；没有别的事就结束回合' }
          }
          return rpc.call('squadCalls.cancel', { id, ...schemas.cancel.parse(raw) })
        })
        return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], isError: false }
      } catch (error) {
        return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true }
      }
    }
  }))
}
