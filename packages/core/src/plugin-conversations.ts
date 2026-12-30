import { randomUUID } from 'node:crypto'
import {
  agentDescriptor, agentSupportsReadOnly, cleanableOnceAway, parseHandoffMessage, pluginJsonBytes, resolveDefaultPermissionMode, workspaceReadOnlyFor,
  PLUGIN_ITEMS_PAGE_BYTES, PLUGIN_TEXT_LIMIT, PLUGIN_TOOL_EXCERPT,
  type AgentKind, type AgentProfile, type ChatItem, type ChatPermissionMode, type Conversation, type ManagedWorktree, type PluginChatItem,
  type PluginConversation, type PluginConversationState, type PluginManifest, type PluginRefusal, type PluginTurnState, type Terminal
} from '@antumi/protocol'
import type { ConversationService } from './conversation-service'
import { PluginHostError, type PluginHostHandlers } from './plugin-host'
import type { PluginOrigins } from './plugin-origins'
import type { PluginRateLimits } from './plugin-rate-limits'
import { clip, reading, refusal, refusing } from './plugin-refusal'
import { Rejection } from './rejection'
import { pluginVisible, pluginVisibleConversation } from './plugin-targets'
import { pluginSource, requireAllowed } from './plugin-tasks'

type TurnItem = Extract<ChatItem, { kind: 'turn' }>
type ToolItem = Extract<ChatItem, { kind: 'tool' }>
const TURN: Record<TurnItem['state'], PluginTurnState> = { completed: 'completed', interrupted: 'interrupted', failed: 'failed' }
const TOOL: Record<ToolItem['status'], Extract<PluginChatItem, { kind: 'tool' }>['status']> = { running: 'running', done: 'done', failed: 'failed', denied: 'denied', interrupted: 'interrupted' }

function stateOf(conversation: Conversation): PluginConversationState {
  if (conversation.starting) return 'starting'
  if (!conversation.sessionId) return 'stopped'
  const turn = conversation.chat?.turn
  return turn === 'running' ? 'running' : turn === 'awaiting' ? 'waiting' : 'idle'
}

// The one place a Conversation becomes what a plugin reads: titles and state, never what was said.
export function pluginConversation(conversation: Conversation): PluginConversation {
  return {
    id: conversation.id,
    title: conversation.title,
    agent: conversation.agent,
    profileName: conversation.profile?.name ?? null,
    // A folder Antumi made for it is no project of the user's.
    projects: conversation.managedWorkspace ? [] : conversation.projectPaths,
    taskId: conversation.taskId ?? null,
    routineId: conversation.routineId ?? null,
    state: stateOf(conversation),
    lastTurn: conversation.lastTurn ? TURN[conversation.lastTurn.state] : null,
    archived: conversation.archivedAt != null,
    pinned: conversation.pinnedAt != null,
    source: conversation.source ? pluginSource(conversation.source) : null,
    ...(conversation.plugin ? { plugin: conversation.plugin } : {}),
    readOnly: workspaceReadOnlyFor(conversation),
    model: conversation.chatOptions?.model ?? null,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt
  }
}

// The one place a chat item becomes what a plugin reads; null for what it never gets (reasoning,
// approvals, questions, notices and the rest). plugin: who sent a user item, by its ref.
export function pluginChatItem(item: ChatItem, plugin: (ref: string) => string | null): PluginChatItem | null {
  const base = { id: item.id, at: item.at }
  switch (item.kind) {
    case 'user': {
      // Without Antumi's own words to an agent taking over, as the chat shows it.
      const { text, truncated } = clip(parseHandoffMessage(item.text)?.note ?? item.text, PLUGIN_TEXT_LIMIT)
      const sender = item.id.startsWith('u:') ? plugin(item.id.slice(2)) : null
      return { ...base, kind: 'user', text, truncated, images: item.images.length, ...(sender ? { plugin: sender } : {}) }
    }
    case 'assistant': {
      const { text, truncated } = clip(item.text, PLUGIN_TEXT_LIMIT)
      return { ...base, kind: 'assistant', text, truncated, streaming: item.streaming }
    }
    case 'tool': {
      const output = item.output === null ? null : clip(item.output, PLUGIN_TOOL_EXCERPT)
      return {
        ...base, kind: 'tool', name: item.name.slice(0, 200), summary: (item.display?.name ?? item.title).slice(0, 500), status: TOOL[item.status],
        excerpt: output?.text ?? null, truncated: output?.truncated ?? false
      }
    }
    case 'turn': {
      const usage = item.usage ? ('total' in item.usage ? { input: null, output: null, total: item.usage.total } : { input: item.usage.input, output: item.usage.output, total: item.usage.input + item.usage.output }) : null
      return { ...base, kind: 'turn', state: TURN[item.state], durationMs: item.durationMs, failure: item.failureReason ?? (item.state === 'failed' ? 'failed' : null), usage }
    }
    default:
      return null
  }
}

// A cursor names where the next page goes back from: a stage before which to read, or a stage and
// the item in it before which to read. Stage ids hold no slash; item ids may.
const cursorOf = (stage: string, item?: string) => (item === undefined ? stage : `${stage}/${item}`)
function readCursor(cursor: string): { stage: string; item?: string } {
  const at = cursor.indexOf('/')
  return at < 0 ? { stage: cursor } : { stage: cursor.slice(0, at), item: cursor.slice(at + 1) }
}

type ChatPage = { items: ChatItem[]; before: string | null }
// Newest last, at most limit items and PLUGIN_ITEMS_PAGE_BYTES of JSON, and the cursor before them.
export function itemsPage(read: (stage?: string, item?: string) => ChatPage, map: (item: ChatItem) => PluginChatItem | null, limit: number, cursor?: string): { items: PluginChatItem[]; before: string | null } {
  const at = cursor === undefined ? undefined : readCursor(cursor)
  const page = read(at?.stage, at?.item)
  const items: PluginChatItem[] = []
  let bytes = 0
  for (let index = page.items.length - 1; index >= 0; index--) {
    const mapped = map(page.items[index]!)
    if (!mapped) continue
    const size = pluginJsonBytes(mapped)
    if (items.length >= limit || (items.length > 0 && bytes + size > PLUGIN_ITEMS_PAGE_BYTES)) {
      // Cut here: the next page reads from before the oldest item this one went through.
      const oldest = page.items[index + 1]!
      return { items, before: cursorOf(oldest.stageId, oldest.id) }
    }
    items.unshift(mapped)
    bytes += size
  }
  return { items, before: page.before === null ? null : cursorOf(page.before) }
}

// Why a plugin may not put a card in a conversation or change its model: where the user could not type either, or where
// what is said is not the user's to say (a chat platform's, a run core drives, one being fetched).
// Null where it may.
export type PluginSendTarget = Pick<Conversation, 'channel' | 'taskId' | 'archivedAt' | 'helperOf' | 'parentConversationId' | 'agentCallId' | 'squadRunId' | 'discussionId' | 'autoInvestigationId' | 'preparing'>
export function pluginSendBlocker(conversation: PluginSendTarget): string | null {
  if (conversation.channel) return 'channel-managed'
  if (conversation.taskId) return 'task-conversation'
  return pluginContextBlocker(conversation)
}

// Why a plugin may not send a message there, or add context to what the user sends
// (plugin-prompt-context.ts): as above, except in a task's conversation, where the user still
// writes. A message also needs the task to take it (readyTaskChat).
export function pluginContextBlocker(conversation: PluginSendTarget): string | null {
  if (conversation.channel) return 'channel-managed'
  if (conversation.archivedAt != null) return 'conversation-archived'
  if (conversation.helperOf) return 'helper-conversation'
  if (conversation.parentConversationId || conversation.agentCallId) return 'agent-call-managed'
  if (conversation.squadRunId) return 'squad-managed'
  if (conversation.discussionId) return 'discussion-member'
  if (conversation.autoInvestigationId) return 'source-run-managed'
  if (conversation.preparing) return 'conversation-preparing'
  return null
}

// The mode a conversation a plugin opens starts in, which the plugin may only narrow to reading
// (readOnly): then its agent's read-only one where it has one, over the mode the user holds the
// saved agent to. Else that held mode, else the read-only one of an agent that only reads, else the
// user's default for new conversations as the agent offers it.
export function pluginStartMode(agent: AgentKind, choice: { held: ChatPermissionMode | null; profile: Pick<AgentProfile, 'capability'> | null; globalDefault: ChatPermissionMode | null | undefined; offered: readonly ChatPermissionMode[]; readOnly?: boolean }): ChatPermissionMode {
  if (choice.readOnly && agentSupportsReadOnly(agent)) return agentDescriptor(agent).readOnlyMode
  if (choice.held) return choice.held
  if (choice.profile?.capability === 'readOnly' && agentSupportsReadOnly(agent)) return agentDescriptor(agent).readOnlyMode
  return resolveDefaultPermissionMode(agent, choice.globalDefault, choice.offered).mode
}

// What the desktop asks the user before archiving a conversation: whether to stop the commands its
// agents left running, and to clean the worktrees it goes by. A plugin has nobody to ask, so there
// its archive is refused. Null where the desktop would archive without a word.
export type ArchiveQuestionDeps = {
  // Its delegated members, which are put away with it.
  delegatesOf(ids: readonly string[]): string[]
  terminals(): readonly Pick<Terminal, 'conversationId' | 'exited'>[]
  worktrees(ids: readonly string[]): Promise<readonly ManagedWorktree[]>
}
export async function archiveQuestion(deps: ArchiveQuestionDeps, id: string): Promise<{ reason: string; message: string } | null> {
  const delegates = deps.delegatesOf([id])
  const going = new Set([id, ...delegates])
  if (deps.terminals().some((terminal) => terminal.conversationId != null && going.has(terminal.conversationId) && !terminal.exited)) {
    return { reason: 'terminals-running', message: '会话里还有智能体启动的命令在运行，归档前要由用户决定是否停下' }
  }
  const list = await deps.worktrees([...going])
  if (cleanableOnceAway(list, id).length > 0 || delegates.some((each) => cleanableOnceAway(list, each, true).length > 0)) {
    return { reason: 'worktree-kept', message: '会话还有自己的 worktree，归档前要由用户决定是否清理' }
  }
  return null
}

export type PluginConversationDeps = {
  // The service itself: send and create go through the same calls the user's do.
  chats: Pick<ConversationService, 'list' | 'get' | 'chatPage' | 'attend' | 'continue' | 'send' | 'create' | 'discardFailed' | 'startModesFor' | 'rename' | 'setArchived' | 'setOption' | 'handoff'>
  // Readies a task's conversation for a message, or refuses it (readyTaskChat).
  readyTask(taskId: string, id: string): Promise<void>
  // The user's own stop: the running turn, with what it handed out.
  interrupt(id: string): Promise<void>
  archiveQuestion(id: string): Promise<{ reason: string; message: string } | null>
  origins: Pick<PluginOrigins, 'recordMessage' | 'forgetMessage' | 'messagePlugin'>
  profiles: { saved(id: string): AgentProfile | null; heldMode(profile: AgentProfile): Promise<ChatPermissionMode | null> }
  settings(): { defaultPermissionMode?: ChatPermissionMode | null; disabledAgents?: readonly AgentKind[] }
  recentProjects(): readonly string[]
  // The folders the user picked in the plugin's settings.
  pickedFolders(plugin: string): readonly string[]
  limits: Pick<PluginRateLimits, 'take'>
}

// What a refused send or card says, by pluginSendBlocker's reason.
export const SEND_BLOCKED: Record<string, string> = {
  'channel-managed': '这个会话属于聊天平台',
  'task-conversation': '任务的会话请从任务继续',
  'conversation-archived': '会话已归档',
  'helper-conversation': '小助手会话不接受插件消息',
  'agent-call-managed': '委派成员的会话由主会话管理',
  'squad-managed': '团队成员的会话由团队管理',
  'discussion-member': '群聊成员的会话由群聊管理',
  'source-run-managed': '自动分析的会话由 Antumi 管理',
  'conversation-preparing': '问题仍在准备中'
}

const reads = (manifest: PluginManifest) => Boolean(manifest.access?.antumi.some((grant) => grant.scope === 'conversations:read'))

// A refused send or card, by pluginSendBlocker's reason. To a plugin that may not read
// conversations, one it did not open is not described by why it was refused: one reason for all.
export function sendRefusal(blocker: string, conversation: Pick<Conversation, 'plugin'>, manifest: PluginManifest): PluginRefusal {
  return conversation.plugin === manifest.id || reads(manifest) ? refusal(blocker, SEND_BLOCKED[blocker]) : refusal('conversation-unavailable', '这个会话不接受插件消息')
}

export function pluginConversationMethods(deps: PluginConversationDeps): PluginHostHandlers {
  const { chats } = deps
  const visible = (id: string) => pluginVisibleConversation(id, (each) => chats.get(each))
  // An archive, a rename or a stop: refused as the user's own would be, saying why only where the
  // plugin may know (sendRefusal), and answering with the conversation only where it may read it.
  const manage = async (id: string, manifest: PluginManifest, act: (conversation: Conversation) => Promise<Conversation | PluginRefusal>) => {
    const conversation = await visible(id)
    const done = await refusing(() => act(conversation))
    if (!('ok' in done)) return { ok: true as const, ...(reads(manifest) ? { conversation: pluginConversation(done) } : {}) }
    return conversation.plugin === manifest.id || reads(manifest) ? done : refusal('conversation-unavailable', '现在不能这样改这个会话')
  }
  return {
    'conversations.list': async ({ tasks = false, archived = false, limit = 50, offset = 0 }) => {
      const listed = chats.list(tasks).filter((conversation) => pluginVisible(conversation) && (conversation.archivedAt != null) === archived)
      return { conversations: listed.slice(offset, offset + limit).map(pluginConversation), total: listed.length }
    },
    'conversations.get': async ({ id }) => ({ conversation: pluginConversation(await visible(id)) }),
    'conversations.items': async ({ id, before, limit = 50 }) => {
      await visible(id)
      return reading(`会话 ${id}`, () => {
        try {
          return itemsPage(
            (stage, item) => chats.chatPage(id, stage, undefined, item),
            (item) => pluginChatItem(item, (ref) => deps.origins.messagePlugin(id, ref)),
            limit, before
          )
        } catch (error) {
          // The conversation is there: what went is where the cursor pointed, cut by a rewind or an edit.
          if (before !== undefined && error instanceof Rejection && (error.reason === 'stage-not-found' || error.reason === 'chat-item-not-found')) {
            throw new PluginHostError('invalid-params', '这一页的位置已不在会话里（会话被回退或编辑过），请从最新一页重新读')
          }
          throw error
        }
      })
    },
    'conversations.create': async ({ projects, agent, profileId, title, model: picked, readOnly = false }, { manifest }) => {
      deps.limits.take(manifest.id, 'conversation')
      if (Boolean(agent) === Boolean(profileId)) return refusal('invalid-params', '给出一个智能体或一个已保存的智能体')
      const profile = profileId ? deps.profiles.saved(profileId) : null
      if (profileId && (!profile || profile.archivedAt !== null)) return refusal('profile-not-found', '没有这个已保存的智能体')
      const kind = profile?.agent ?? agent
      if (!kind) return refusal('invalid-params')
      if (deps.settings().disabledAgents?.includes(kind)) return refusal('agent-disabled', '这个智能体已被停用')
      return refusing(async () => {
        requireAllowed(projects, deps.recentProjects(), deps.pickedFolders(manifest.id))
        const held = profile ? await deps.profiles.heldMode(profile) : null
        const model = picked ?? profile?.model ?? null
        const offered = await chats.startModesFor(kind, profile?.modelProvider ?? undefined, model)
        const permissionMode = pluginStartMode(kind, { held, profile, globalDefault: deps.settings().defaultPermissionMode, offered, readOnly })
        // Allowing everything only where that is already the user's word: their default or the agent's.
        const id = randomUUID()
        const created = await chats.create(kind, projects, permissionMode === 'bypass', {
          // The effort goes with the model it was set for, which another may not take.
          permissionMode, model: model ?? undefined, effort: model === (profile?.model ?? null) ? profile?.effort ?? undefined : undefined, modelProvider: profile?.modelProvider ?? undefined,
          ...(profile ? { profile } : {}), ...(title ? { title } : {}), plugin: manifest.id,
          // By its brief, not fenced: the user may switch it as any other, and every agent can be told.
          ...(readOnly ? { readOnly: true, readOnlyByInstruction: true } : {})
        }, null, id).catch(async (error: unknown) => {
          // The plugin never learns its id and the user never opened it. What the plugin is told
          // stays why it was refused, even where an agent that will not stop keeps it.
          await chats.discardFailed(id).catch((failure: unknown) => console.error(`[antumi-core] taking back conversation ${id} of plugin ${manifest.id} failed`, failure))
          throw error
        })
        return { ok: true as const, conversation: pluginConversation(created) }
      })
    },
    'conversations.setModel': async ({ id, model }, { manifest }) => {
      deps.limits.take(manifest.id, 'conversationEdit')
      return manage(id, manifest, async (conversation) => {
        // What the user's own conversations run on, and cost, stays theirs to say.
        if (conversation.plugin !== manifest.id) return refusal('conversation-unavailable', '插件只能给自己开的会话换模型')
        const blocker = pluginSendBlocker(conversation)
        if (blocker) return refusal(blocker, SEND_BLOCKED[blocker])
        await chats.setOption(id, 'model', model)
        return chats.get(id)
      })
    },
    'conversations.send': async ({ id, text }, { manifest }) => {
      const conversation = await visible(id)
      deps.limits.take(manifest.id, 'message')
      const blocker = pluginContextBlocker(conversation)
      if (blocker) return sendRefusal(blocker, conversation, manifest)
      const { taskId } = conversation
      if (taskId) {
        const refused = await refusing(() => deps.readyTask(taskId, id))
        if (refused) return conversation.plugin === manifest.id || reads(manifest) ? refused : refusal('conversation-unavailable', '这个会话不接受插件消息')
      }
      const ref = randomUUID()
      return refusing(async () => {
        // Not a run nobody watches: what its agent asks from now on waits for the user.
        chats.attend(id)
        deps.origins.recordMessage(manifest.id, id, ref)
        try {
          // Its agent up in the mode it runs in now, the message waiting behind a turn that runs.
          if (!taskId) await chats.continue(id)
          await chats.send(id, text, [], true, false, ref)
        } catch (error) {
          deps.origins.forgetMessage(id, ref)
          throw error
        }
        return { ok: true as const, ref }
      })
    },
    'conversations.handoff': async ({ id, agent, text, model }, { manifest }) => {
      const conversation = await visible(id)
      deps.limits.take(manifest.id, 'message')
      // Who answers the user's own conversations stays theirs to say.
      if (conversation.plugin !== manifest.id) return refusal('conversation-unavailable', '插件只能移交自己开的会话')
      const blocker = pluginSendBlocker(conversation)
      if (blocker) return refusal(blocker, SEND_BLOCKED[blocker])
      if (conversation.profile) return refusal('profile-managed', '已保存的智能体的会话不能移交')
      if (agent === conversation.agent) return refusal('conversation-same-agent', '会话已经由这个智能体负责')
      if (deps.settings().disabledAgents?.includes(agent)) return refusal('agent-disabled', '这个智能体已被停用')
      const ref = randomUUID()
      return refusing(async () => {
        const offered = await chats.startModesFor(agent, conversation.modelProvider ?? undefined, model ?? null)
        // As the desktop hands over: in the mode the chat is in, never the default for new ones,
        // which may allow more than the user has this one do.
        const permissionMode = pluginStartMode(agent, { held: null, profile: null, offered, readOnly: workspaceReadOnlyFor(conversation), globalDefault: offered.find((mode) => mode === conversation.chatOptions?.permissionMode) })
        chats.attend(id)
        deps.origins.recordMessage(manifest.id, id, ref)
        try {
          await chats.handoff(id, agent, text, false, undefined, { permissionMode, model, ref })
        } catch (error) {
          deps.origins.forgetMessage(id, ref)
          throw error
        }
        return { ok: true as const, ref }
      })
    },
    'conversations.archive': async ({ id }, { manifest }) => {
      deps.limits.take(manifest.id, 'conversationEdit')
      return manage(id, manifest, async (conversation) => {
        const question = conversation.archivedAt == null ? await deps.archiveQuestion(id) : null
        return question ? refusal(question.reason, question.message) : chats.setArchived(id, true)
      })
    },
    'conversations.rename': async ({ id, title }, { manifest }) => {
      deps.limits.take(manifest.id, 'conversationEdit')
      return manage(id, manifest, async () => chats.rename(id, title))
    },
    'conversations.interrupt': async ({ id }, { manifest }) => {
      deps.limits.take(manifest.id, 'interrupt')
      return manage(id, manifest, async (conversation) => {
        const state = stateOf(conversation)
        if (state === 'idle' || state === 'stopped') return refusal('no-turn', '会话没有正在进行的一轮')
        await deps.interrupt(id)
        return chats.get(id)
      })
    }
  }
}
