import { z } from 'zod'
import { TodoItem } from '@antumi/protocol'
import { HostKey } from './backend-location'

// The overview in a window of its own (main's overview-window.ts), which has none of the other pages:
// what leads to one is told to the main window, as plain data, and so is what was looked at here.
export const OVERVIEW_WINDOW_HASH = 'overview-window'

const Id = z.string().min(1).max(200)
const ChatEdit = z.object({ conversationId: z.string(), fold: z.string().nullable(), path: z.string() })
const InspectorTab = z.enum(['changes', 'branch', 'source', 'plan', 'todos', 'rules', 'wire', 'squad', 'helper', 'delegation'])

// What to show beside a chat once its own page is in front. file: the diff of one a turn changed;
// open-file: one opened to read.
export const BesideChat = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), key: z.string().nullable() }),
  z.object({ kind: z.literal('changes') }),
  z.object({ kind: z.literal('file'), path: z.string(), edit: ChatEdit }),
  z.object({ kind: z.literal('open-file'), path: z.string(), line: z.number().nullable() }),
  z.object({ kind: z.literal('inspector'), tab: InspectorTab, call: z.string().nullable() }),
  z.object({ kind: z.literal('terminal'), id: z.string().nullable() }),
  z.object({ kind: z.literal('browser') }),
  z.object({ kind: z.literal('git') })
])
export type BesideChat = z.infer<typeof BesideChat>

const Todos = { taskId: Id.nullable(), conversationId: Id }

// Where the overview leads.
export const OverviewExit = z.discriminatedUnion('to', [
  // What waits, by whose it is: a task's member opens in the task, a task under review on its changes.
  z.object({ to: z.literal('item'), item: z.object({ target: z.object({ kind: z.enum(['task', 'conversation']), id: Id }), conversationId: Id.nullable() }) }),
  z.object({ to: z.literal('chat'), id: Id, beside: BesideChat.optional() }),
  z.object({ to: z.literal('task'), id: Id }),
  // quote: what goes into the chat's input for its agent to take on, with what is asked about it.
  z.object({ to: z.literal('todos'), ...Todos, quote: z.object({ text: z.string().max(100_000), note: z.string().max(100_000) }).optional() }),
  z.object({ to: z.literal('handOver'), host: HostKey, conversationId: Id, groupId: Id, item: TodoItem }),
  z.object({ to: z.literal('routines'), host: HostKey }),
  z.object({ to: z.literal('schedules'), host: HostKey }),
  z.object({ to: z.literal('newAgent'), host: HostKey }),
  z.object({ to: z.literal('agent'), host: HostKey, id: Id, section: z.string().max(100).nullable() }),
  z.object({ to: z.literal('squad'), id: Id.nullable() }),
  z.object({ to: z.literal('discussion'), id: Id }),
  z.object({ to: z.literal('settings'), host: HostKey, section: z.string().max(100).nullable() })
])
export type OverviewExit = z.infer<typeof OverviewExit>

export const ConversationIds = z.array(z.string()).max(10_000)

// What the overview's window tells the main one: where the user is going, what they looked at, what
// its dialog has open (null for nothing), and what came to be unread while there was no main window.
export const OverviewWindowEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('leave'), exit: OverviewExit }),
  z.object({ type: z.literal('read'), ids: ConversationIds }),
  z.object({ type: z.literal('unread'), ids: ConversationIds }),
  z.object({ type: z.literal('viewing'), id: z.string().nullable() })
])
export type OverviewWindowEvent = z.infer<typeof OverviewWindowEvent>
