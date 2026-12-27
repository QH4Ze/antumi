import { z } from 'zod'
import { AgentKind } from './agent'
import { translationsOf } from './localization'
import { PluginIcon } from './plugin-icon'
import { PluginSettingKey, PluginSettingValue } from './plugin-settings'

// What a plugin's backend does when the user asks (contributes.commands), and where menus offer it
// (contributes.menus, by command id).
export const PluginCommandId = z.string().regex(/^[a-z][a-zA-Z0-9.-]{0,63}$/)
const Title = z.string().min(1).max(64)
export const PluginCommand = z.object({
  id: PluginCommandId, title: Title, translations: translationsOf(z.object({ title: Title.optional() })).optional(),
  // What its button shows, and its line in a menu; a button without one shows the plugin's.
  icon: PluginIcon.optional(),
  // Run from the composer, it is given what is written there and not sent (PluginCommandArgs.draft),
  // and may answer with what to put in its place. Needs composer:draft.
  draft: z.literal(true).optional()
})
export type PluginCommand = z.infer<typeof PluginCommand>
// The first four are context menus. The rest are buttons: titlebar's acts on nothing, the composer's
// on the conversation its input writes to. composer is beside +, composerActions beside send, and
// composerHeader on the row above the input. An Antumi before a place drops it unread.
export const PLUGIN_MENU_PLACES = ['task', 'conversation', 'message', 'file', 'titlebar', 'composer', 'composerHeader', 'composerActions'] as const
const MenuItems = z.array(PluginCommandId).max(16).refine((ids) => new Set(ids).size === ids.length)
export const PluginMenus = z.object({ task: MenuItems.optional(), conversation: MenuItems.optional(), message: MenuItems.optional(), file: MenuItems.optional(), titlebar: MenuItems.optional(), composer: MenuItems.optional(), composerHeader: MenuItems.optional(), composerActions: MenuItems.optional() })
export type PluginMenus = z.infer<typeof PluginMenus>
// What a command's run may tell the user: a line to show, a link to open. refresh: the view whose
// action ran it is to be fetched again. draft: what the composer's text becomes, for the user to read
// over and send; only an answer to a run that was given one.
export const PLUGIN_DRAFT_ANSWER_MAX = 8000
export const PluginCommandResult = z.object({
  notice: z.string().max(500).optional(),
  open: z.string().max(4096).refine((value) => {
    try { return ['http:', 'https:'].includes(new URL(value).protocol) } catch { return false }
  }).optional(),
  refresh: z.boolean().optional(),
  draft: z.string().trim().min(1).max(PLUGIN_DRAFT_ANSWER_MAX).optional()
})
export type PluginCommandResult = z.infer<typeof PluginCommandResult>

// What the user acted on when they ran a command (plugins.command): ids and a path only, so a plugin
// reads the rest through the host, under its scopes. text is the words typed after a slash command.
// view: the view whose action ran it (its id, PluginViewId), with a form's values when it was submitted.
export const PLUGIN_COMMAND_TEXT_MAX = 4000
export const PluginCommandTarget = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('task'), id: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('conversation'), id: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('message'), id: z.string().min(1).max(200), conversationId: z.string().min(1).max(200) }),
  z.object({ kind: z.literal('file'), path: z.string().min(1).max(4096) })
])
export type PluginCommandTarget = z.infer<typeof PluginCommandTarget>
// What a command with draft: true is given: the message as written, without the slash command it may
// open with, each @ mention a mark like ⟦1:a.ts⟧ that Antumi puts back where the answer has it, or at
// the end where it does not; and the passages quoted with it, which an answer leaves as they are.
// agents: whose small model to ask (model.ask), in order. The first is the one the message goes to,
// on its model provider; the rest stand in where that one takes no one-off requests.
export const PLUGIN_DRAFT_TEXT_MAX = 4000
export const MAX_PLUGIN_DRAFT_QUOTES = 10
export const PLUGIN_DRAFT_QUOTE_MAX = 2000
export const PLUGIN_DRAFT_NOTE_MAX = 500
export const PluginDraft = z.object({
  text: z.string().trim().min(1).max(PLUGIN_DRAFT_TEXT_MAX),
  quotes: z.array(z.object({ text: z.string().max(PLUGIN_DRAFT_QUOTE_MAX), note: z.string().max(PLUGIN_DRAFT_NOTE_MAX) })).max(MAX_PLUGIN_DRAFT_QUOTES).optional(),
  agents: z.array(z.object({ agent: AgentKind, modelProvider: z.string().min(1).max(200).optional() })).max(40)
})
export type PluginDraft = z.infer<typeof PluginDraft>
// params: the args of the action that ran it (PluginViewAction.args), as the plugin wrote them.
export const MAX_PLUGIN_COMMAND_PARAMS = 32
export const MAX_PLUGIN_COMMAND_ARGS_BYTES = 16 * 1024
export const PluginCommandParams = z.record(z.string().max(64), z.json()).refine((params) => Object.keys(params).length <= MAX_PLUGIN_COMMAND_PARAMS, { message: `At most ${MAX_PLUGIN_COMMAND_PARAMS} params` })
export const PluginCommandArgs = z.object({
  target: PluginCommandTarget.optional(), text: z.string().max(PLUGIN_COMMAND_TEXT_MAX).optional(),
  view: z.object({ id: z.string().min(1).max(32), values: z.record(PluginSettingKey, PluginSettingValue).refine((values) => Object.keys(values).length <= 32).optional() }).optional(),
  params: PluginCommandParams.optional(),
  draft: PluginDraft.optional()
  // The draft has bounds of its own.
}).refine(({ draft: _bounded, ...args }) => new TextEncoder().encode(JSON.stringify(args)).length <= MAX_PLUGIN_COMMAND_ARGS_BYTES, { message: `Command args are at most ${MAX_PLUGIN_COMMAND_ARGS_BYTES} bytes of JSON` })
export type PluginCommandArgs = z.infer<typeof PluginCommandArgs>
