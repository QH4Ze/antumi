import { z } from 'zod'
import { translationsOf } from './localization'
import { PluginPromptContextMatch } from './plugin-prompt-context'
import { promptPatternProblem } from './plugin-prompt-match'

// A plugin asked before an agent does something (docs/PLUGIN-SYSTEM-PLAN.md, 钩子): it may refuse,
// with a reason, or put a note for the user on the approval card. It can never approve: there is
// no answer that says yes, and one without a refusal or a note is an error.
export const BEFORE_TOOL_SCOPES = ['conversations:content', 'tools:refuse'] as const
// command: runs a shell command. edit: writes, moves or deletes files. other: anything else, an MCP
// tool or a page fetched, say.
export const BEFORE_TOOL_KINDS = ['command', 'edit', 'other'] as const
export const BeforeToolKind = z.enum(BEFORE_TOOL_KINDS)
export type BeforeToolKind = z.infer<typeof BeforeToolKind>

export const PluginBeforeToolMatch = z.object({
  kinds: z.array(BeforeToolKind).min(1).max(BEFORE_TOOL_KINDS.length).refine((kinds) => new Set(kinds).size === kinds.length),
  // As promptContext's, looked for in what beforeToolText gives; without either, every call of the kinds.
  keywords: PluginPromptContextMatch.shape.keywords,
  pattern: PluginPromptContextMatch.shape.pattern
}).superRefine((match, context) => {
  const problem = match.pattern === undefined ? null : promptPatternProblem(match.pattern)
  if (problem) context.addIssue({ code: 'custom', path: ['pattern'], message: `The pattern is refused: ${problem}` })
})
export const PluginBeforeToolDeclaration = z.object({
  label: z.string().min(1).max(64),
  translations: translationsOf(z.object({ label: z.string().min(1).max(64).optional() })).optional(),
  match: PluginBeforeToolMatch,
  // Also watch team members and delegated members, whose conversations plugins otherwise cannot
  // know of. Absent: off, as before.
  members: z.boolean().optional()
})
export type PluginBeforeToolDeclaration = z.infer<typeof PluginBeforeToolDeclaration>

// How much of a command is sent, and looked at for keywords and the pattern.
export const BEFORE_TOOL_TEXT_LIMIT = 16_000
export const MAX_BEFORE_TOOL_PATHS = 200
export const PluginToolCall = z.object({
  conversationId: z.string().min(1).max(200),
  kind: BeforeToolKind,
  // The tool as the agent names it: Bash, commandExecution, mcp__server__tool.
  tool: z.string().max(200),
  title: z.string().max(2000),
  // A command's full text; the files an edit touches, as the agent wrote them.
  command: z.string().max(BEFORE_TOOL_TEXT_LIMIT).optional(),
  paths: z.array(z.string().max(4096)).max(MAX_BEFORE_TOOL_PATHS).optional(),
  // The command or the paths were cut to fit.
  truncated: z.literal(true).optional()
})
export type PluginToolCall = z.infer<typeof PluginToolCall>

// The text a match is looked for in: a command, an edit's paths, or a tool's name and title.
export function beforeToolText(call: Pick<PluginToolCall, 'tool' | 'title' | 'command' | 'paths'>): string {
  const text = call.command ?? (call.paths?.length ? call.paths.join('\n') : `${call.tool}\n${call.title}`)
  return text.slice(0, BEFORE_TOOL_TEXT_LIMIT)
}

export const BEFORE_TOOL_REASON_LIMIT = 500
const Said = z.string().max(BEFORE_TOOL_REASON_LIMIT).refine((text) => text.trim() !== '')
export const PluginBeforeToolAnswer = z.union([z.object({ deny: Said }), z.object({ note: Said })]).nullable()
export type PluginBeforeToolAnswer = z.infer<typeof PluginBeforeToolAnswer>

// What a plugin said of an approval, kept on it: why it refused, or its note. name: the plugin's as
// it was then, for a client to show once it is gone.
export const PluginRemark = z.object({ plugin: z.string(), name: z.string(), text: z.string() })
export type PluginRemark = z.infer<typeof PluginRemark>
