import { z } from 'zod'
import { SourceCommentOptions, SourceCommentPage, SourceCommentState } from './source-comments'
import { MAX_WRITEBACK_COMMENT, SourceCommentResult, SourceStatusResult, SourceTransitions, SourceTransitionValues, SourceUser } from './source-writeback'
import { MAX_ATTACHMENT_BYTES, MAX_TASK_IMAGES } from './attachments'
import { LoginNotice, LoginPrompt, SettingField, SourceId, SourceIssue, SourceProblem } from './source'
import { TextTranslations, translationsOf } from './localization'
import { WritebackRuleHints, WritebackType } from './source-writeback-rules'
import { PluginBrowserRequest, PluginBrowserResult, PluginBrowserSite } from './plugin-browser'
import { PluginAccess, PluginAccessAdded, PluginEnvNames, readableAccess, readableAccessAdded } from './plugin-access'
import { ChatCommandFields } from './chat-commands'
import { McpServerName } from './mcp'
import { PluginSettingField, unlessProblem } from './plugin-settings'
import { MAX_PLUGIN_EVENT_BATCH, PLUGIN_EVENT_SCOPES, PLUGIN_EVENTS, PluginEvent, PluginEventName } from './plugin-events'
import { PluginSchedule, PluginScheduleId } from './plugin-schedules'
import { PLUGIN_MENU_PLACES, PluginCommand, PluginCommandId, PluginCommandResult, PluginMenus } from './plugin-commands'
import { PluginIcon } from './plugin-icon'
import { PluginCallContext, PluginHostRequest } from './plugin-host'
import { MAX_PLUGIN_VIEWS, PluginView, PluginViewDeclaration, PluginViewId, PluginViewTarget } from './plugin-views'
import { MAX_PLUGIN_FILE_VIEWERS, PluginFileViewer, readableFileViewers } from './plugin-file-viewers'
import { MAX_PLUGIN_MENTION_SOURCES, PluginMentionAnswer, PluginMentionRequest, PluginMentionSource } from './plugin-mentions'
import { MAX_PLUGIN_QUOTAS, PluginQuotaDeclaration, PluginQuotaId, PluginQuotaReading } from './plugin-quotas'
import { unmetEngineFloor } from './plugin-engines'
import { PluginPlatforms } from './plugin-platforms'
import { MAX_PLUGIN_CHECKINS, PluginCheckinClaim, PluginCheckinDeclaration, PluginCheckinId, PluginCheckinInspection, PluginCheckinReceipt } from './plugin-checkins'
import { MAX_PLUGIN_STYLE_FILES } from './plugin-styles'
import { MAX_PLUGIN_TOOLS, PluginTool, PluginToolArgs, PluginToolName, PluginToolResult, pluginToolsRecordName } from './plugin-tools'
import { PluginBackgroundDeclaration, PluginBackgroundState } from './plugin-background'
import { PluginBeforeToolAnswer, PluginBeforeToolDeclaration, PluginToolCall, BeforeToolKind, BEFORE_TOOL_SCOPES } from './plugin-before-tool'
import { PluginPromptContextAnswer, PluginPromptContextDeclaration, PROMPT_CONTEXT_MESSAGE_LIMIT, PROMPT_CONTEXT_SCOPES } from './plugin-prompt-context'
import { PluginPageId } from './plugin-page-badges'
import { MEMORY_SCOPES, PluginMemoryAnswer, PluginMemoryDeclaration, PluginMemoryMessage } from './plugin-memory'

export const PLUGIN_PROTOCOL_VERSION = 1
export const PluginId = z.string().max(120).regex(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/)
export const PluginVersion = z.string().max(80).regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/)
export const PluginSource = z.object({ id: SourceId, name: z.string().min(1).max(64), settings: z.array(SettingField).max(32), commentSync: z.literal(1).optional(), writeback: z.literal(1).optional(),
  // With writeback: the tracker takes no comments through its API, only status moves.
  writebackComment: z.literal(false).optional(),
  // With writeback: comment takes mentions and writes them as the tracker's own (SDK 0.8.0); without
  // it, core puts the names before the text as plain @name.
  commentMentions: z.literal(1).optional(),
  // It can renew what it signed in with once that expires (renewCredential), without asking the user.
  credentialRenewal: z.literal(1).optional(),
  // With writeback: how settings offer each stage's status (docs/SOURCE-WRITEBACK.md).
  writebackRules: WritebackRuleHints.optional(),
  // With writeback: the issue types the tracker has, where they are fixed, each with its own stages.
  writebackTypes: z.array(WritebackType).max(32).optional() })
// A page the plugin draws itself, which the desktop shows in a sandboxed frame. entry is its HTML,
// in a directory of its own inside the package: everything in that directory is served to the frame.
// A platform's own logo in its own colours, never recoloured: an .svg or .png in the package, on
// the plugin's top-level icon only. Core checks the file when it reads the package (an SVG may carry
// no script, event handler or reference outside itself) and hands clients its bytes as a data URL.
// The market's scan holds a file to the same rules (antumi-plugins, market/manifest-contract.mjs).
// Small enough that the market index, which carries each listed plugin's logo, stays small.
export const MAX_PLUGIN_ICON_BYTES = 16 * 1024
// Decoded bytes of padded base64.
const imageSize = (value: string) => value.length / 4 * 3 - (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0)
// Strict, as the market's scan is: { file } alone, never beside a path.
export const PluginIconFile = z.strictObject({ file: z.string().min(1).max(240).regex(/\.(?:svg|png)$/, { message: 'An icon file is an .svg or a .png' }) })
export type PluginIconFile = z.infer<typeof PluginIconFile>
const ICON_DATA_PREFIX = /^data:image\/(?:svg\+xml|png);base64,/
export const PluginIconImage = z.object({
  data: z.string().max('data:image/svg+xml;base64,'.length + Math.ceil(MAX_PLUGIN_ICON_BYTES / 3) * 4)
    .refine((value) => {
      const base64 = value.replace(ICON_DATA_PREFIX, '')
      return base64 !== value && base64.length > 0 && base64.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64) && imageSize(base64) <= MAX_PLUGIN_ICON_BYTES
    }, { message: 'An icon image is an SVG or PNG data URL of at most 16 KiB' })
})
export type PluginIconImage = z.infer<typeof PluginIconImage>
// What clients are given to draw: a path as declared, or a checked file's bytes.
export const PluginDisplayIcon = z.union([PluginIcon, PluginIconImage])
export type PluginDisplayIcon = z.infer<typeof PluginDisplayIcon>
export const PluginPage = z.object({
  id: PluginPageId, label: z.string().min(1).max(64), translations: TextTranslations.optional(), entry: z.string().min(1).max(240),
  // Its sidebar entry's.
  icon: PluginIcon.optional(),
  // settings: drawn in the plugin's settings dialog, under its fields, instead of the sidebar.
  // Absent is the sidebar; an older client ignores it and shows the page there.
  placement: z.enum(['sidebar', 'settings']).optional(),
  // Shown right after the inbox in the sidebar; absent keeps the page in its usual place. An older
  // client ignores it and keeps the usual place; older cores drop the key (plugin-engines.ts).
  afterInbox: z.boolean().optional()
})
export type PluginPage = z.infer<typeof PluginPage>
const distinct = (values: string[]) => new Set(values).size === values.length
// A directory or file inside the package, as packagePath reads it.
const PackagePath = z.string().min(1).max(240)
export const PluginTextTranslations = translationsOf(z.object({ name: z.string().min(1).max(64).optional(), description: z.string().max(500).optional() }))
export type PluginTextTranslations = z.infer<typeof PluginTextTranslations>
// Contributions that run no plugin code: Antumi takes them in as its own records, owned by the plugin.
export const PluginSkill = z.object({ path: PackagePath })
// A slash command either expands a prompt or runs one of the plugin's own commands (run); a record
// naming both is taken as run.
const PluginChatCommandFields = ChatCommandFields.omit({ projectPath: true, prompt: true })
export const PluginChatCommand = z.union([
  PluginChatCommandFields.extend({ run: PluginCommandId }),
  PluginChatCommandFields.extend({ prompt: ChatCommandFields.shape.prompt })
])
export type PluginChatCommand = z.infer<typeof PluginChatCommand>
// Strict, so a server names exactly one of a script in the package or a remote address. The scheme is
// checked on the parsed URL: a bare "https://" literal reads as an assembled host to the market scan,
// and this schema is bundled into every plugin through the SDK.
export const PluginMcpServer = z.union([
  z.strictObject({ name: McpServerName, main: PackagePath }),
  z.strictObject({ name: McpServerName, url: z.string().max(2048).url().refine((value) => new URL(value).protocol === 'https:') })
])
export type PluginMcpServer = z.infer<typeof PluginMcpServer>
export const PluginPet = z.object({ path: PackagePath })
// A JSON file in the package: a Markdown theme or an interface palette (plugin-styles.ts). Core takes
// neither in: the desktop reads them through plugins.styleFiles.
export const PluginStyleFile = z.object({ path: PackagePath.refine((path) => path.endsWith('.json'), { message: 'A theme or palette is a .json file' }) })
export const PLUGIN_CONTRIBUTION_KINDS = ['skill', 'chatCommand', 'mcpServer', 'pet', 'markdownTheme', 'palette', 'tool'] as const
// Kinds clients are served rather than core taking them into a library of its own.
export const SERVED_CONTRIBUTION_KINDS: readonly PluginContributionKind[] = ['markdownTheme', 'palette']
export const PluginContributionKind = z.enum(PLUGIN_CONTRIBUTION_KINDS)
export type PluginContributionKind = z.infer<typeof PluginContributionKind>
const MAX_CONTRIBUTIONS = 16
const needsEntry = 'Sources, pages, settings, events, schedules, commands, views, mentions, prompt context, quotas, tools and a background need an entry'
export const PluginManifest = z.object({
  id: PluginId,
  version: PluginVersion,
  name: z.string().min(1).max(64).optional(),
  description: z.string().max(500).optional(),
  translations: PluginTextTranslations.optional(),
  // How the market and settings mark it; without one they show the generic plugin icon. A path
  // naming a file too is neither form, rather than a path with the file dropped.
  icon: z.union([PluginIconFile, PluginIcon.extend({ file: z.never().optional() })]).optional(),
  engines: z.object({ antumi: z.string().min(1).max(100) }),
  // The systems it runs on, all of them without it. An older Antumi drops the key and installs it
  // anyway, so it needs no engine floor: core takes such a record as unchanged (sameManifest).
  platforms: PluginPlatforms.optional(),
  // Plugins from before pages name sources alone. The later keys stay absent rather than empty, so
  // an older manifest reads back exactly as it was saved.
  contributes: z.object({
    sources: z.array(PluginSource).max(16).default([]), pages: z.array(PluginPage).max(4).default([]),
    skills: z.array(PluginSkill).max(MAX_CONTRIBUTIONS).refine((skills) => distinct(skills.map((skill) => skill.path))).optional(),
    chatCommands: z.array(PluginChatCommand).max(MAX_CONTRIBUTIONS).refine((commands) => distinct(commands.map((command) => command.name))).optional(),
    mcpServers: z.array(PluginMcpServer).max(MAX_CONTRIBUTIONS).refine((servers) => distinct(servers.map((server) => server.name))).optional(),
    pets: z.array(PluginPet).max(MAX_CONTRIBUTIONS).refine((pets) => distinct(pets.map((pet) => pet.path))).optional(),
    markdownThemes: z.array(PluginStyleFile).max(MAX_PLUGIN_STYLE_FILES).refine((files) => distinct(files.map((file) => file.path))).optional(),
    palettes: z.array(PluginStyleFile).max(MAX_PLUGIN_STYLE_FILES).refine((files) => distinct(files.map((file) => file.path))).optional(),
    // Declarations whose code runs in the backend when they fire (docs/PLUGIN-SYSTEM-PLAN.md, 运行模型).
    settings: z.array(PluginSettingField).max(32).refine((fields) => distinct(fields.map((field) => field.key))).optional(),
    events: z.array(PluginEventName).max(PLUGIN_EVENTS.length).refine(distinct).optional(),
    schedules: z.array(PluginSchedule).max(8).refine((schedules) => distinct(schedules.map((schedule) => schedule.id))).optional(),
    commands: z.array(PluginCommand).max(MAX_CONTRIBUTIONS).refine((commands) => distinct(commands.map((command) => command.id))).optional(),
    menus: PluginMenus.optional(),
    // Panels and overview cards (plugin-views.ts); their ids share the pages' namespace.
    views: z.array(PluginViewDeclaration).max(MAX_PLUGIN_VIEWS).refine((views) => distinct(views.map((view) => view.id))).optional(),
    // Frames for files Antumi cannot show itself (plugin-file-viewers.ts); no backend is involved.
    fileViewers: z.array(PluginFileViewer).max(MAX_PLUGIN_FILE_VIEWERS).refine((viewers) => distinct(viewers.map((viewer) => viewer.id))).optional(),
    // Sources of `@` references in the composer, and context added to what the user sends (plugin-mentions.ts, plugin-prompt-context.ts).
    mentions: z.array(PluginMentionSource).max(MAX_PLUGIN_MENTION_SOURCES).refine((sources) => distinct(sources.map((source) => source.id))).optional(),
    promptContext: PluginPromptContextDeclaration.optional(),
    // The external memory store (plugin-memory.ts).
    memory: PluginMemoryDeclaration.optional(),
    // Asked before an agent acts, to refuse it or note something to the user (plugin-before-tool.ts).
    beforeTool: PluginBeforeToolDeclaration.optional(),
    // A process of its own that stays while the plugin is on (plugin-background.ts).
    background: PluginBackgroundDeclaration.optional(),
    // Plan windows and balances it reads (plugin-quotas.ts).
    quotas: z.array(PluginQuotaDeclaration).max(MAX_PLUGIN_QUOTAS).refine((quotas) => distinct(quotas.map((quota) => quota.id))).optional(),
    // Daily check-ins, each for one of those quotas (plugin-checkins.ts).
    checkins: z.array(PluginCheckinDeclaration).max(MAX_PLUGIN_CHECKINS).refine((checkins) => distinct(checkins.map((checkin) => checkin.id)) && distinct(checkins.map((checkin) => checkin.target.quota)), { message: 'Check-ins have ids and target quotas of their own' }).optional(),
    // Tools for the user's agents (plugin-tools.ts), taken in among the MCP servers.
    tools: z.array(PluginTool).max(MAX_PLUGIN_TOOLS).refine((tools) => distinct(tools.map((tool) => tool.name))).optional()
  }),
  // Absent in a package of data alone, which runs no code.
  entry: z.object({ runtime: z.literal('node'), main: z.string().min(1).max(240) }).optional(),
  access: PluginAccess.optional(),
  browserSites: z.array(PluginBrowserSite).max(8).refine((sites) => new Set(sites.map((site) => site.id)).size === sites.length).optional(),
  env: PluginEnvNames.default([])
}).superRefine((manifest, context) => {
  const { sources, pages, settings = [], events = [], schedules = [], commands = [], menus = {}, views = [], fileViewers = [], mentions = [], promptContext, memory, beforeTool, background, quotas = [], checkins = [], tools = [], mcpServers = [] } = manifest.contributes
  const coded = sources.length + pages.length + events.length + schedules.length + commands.length + views.length + mentions.length + quotas.length + (promptContext ? 1 : 0) + (memory ? 1 : 0) + (beforeTool ? 1 : 0) + (background ? 1 : 0)
  // One with nothing does nothing.
  if (coded + fileViewers.length + pluginContributions(manifest).length === 0) context.addIssue({ code: 'custom', path: ['contributes'], message: 'A plugin must contribute something' })
  if (coded + settings.length + tools.length > 0 && !manifest.entry) context.addIssue({ code: 'custom', path: ['entry'], message: needsEntry })
  for (const checkin of checkins) {
    if (!quotas.some((quota) => quota.id === checkin.target.quota)) context.addIssue({ code: 'custom', path: ['contributes', 'checkins'], message: `Check-in ${checkin.id} is for undeclared quota ${checkin.target.quota}` })
  }
  const floor = unmetEngineFloor(manifest.contributes, manifest.engines.antumi)
  if (floor) context.addIssue({ code: 'custom', path: ['engines', 'antumi'], message: `A plugin with ${floor.name} needs engines.antumi to start with >=${floor.since} or later` })
  // Its tools are one more record among its MCP servers.
  if (tools.length > 0) {
    const record = pluginToolsRecordName(manifest.id)
    if (mcpServers.some((server) => server.name === record)) context.addIssue({ code: 'custom', path: ['contributes', 'mcpServers'], message: `MCP server ${record} has the name the plugin's tools are listed under` })
    if (mcpServers.length === MAX_CONTRIBUTIONS) context.addIssue({ code: 'custom', path: ['contributes', 'mcpServers'], message: `A plugin with tools has at most ${MAX_CONTRIBUTIONS - 1} MCP servers` })
  }
  for (const scope of promptContext ? PROMPT_CONTEXT_SCOPES : []) {
    if (!manifest.access?.antumi.some((grant) => grant.scope === scope)) context.addIssue({ code: 'custom', path: ['contributes', 'promptContext'], message: `promptContext needs ${scope} in access.antumi` })
  }
  for (const scope of memory ? MEMORY_SCOPES : []) {
    if (!manifest.access?.antumi.some((grant) => grant.scope === scope)) context.addIssue({ code: 'custom', path: ['contributes', 'memory'], message: `memory needs ${scope} in access.antumi` })
  }
  for (const scope of beforeTool ? BEFORE_TOOL_SCOPES : []) {
    if (!manifest.access?.antumi.some((grant) => grant.scope === scope)) context.addIssue({ code: 'custom', path: ['contributes', 'beforeTool'], message: `beforeTool needs ${scope} in access.antumi` })
  }
  if (commands.some((command) => command.draft) && !manifest.access?.antumi.some((grant) => grant.scope === 'composer:draft')) context.addIssue({ code: 'custom', path: ['contributes', 'commands'], message: 'A command with draft needs composer:draft in access.antumi' })
  const unless = unlessProblem(settings)
  if (unless) context.addIssue({ code: 'custom', path: ['contributes', 'settings'], message: unless })
  if (pages.filter((page) => page.placement === 'settings').length > 1) context.addIssue({ code: 'custom', path: ['contributes', 'pages'], message: 'At most one page may be the settings page' })
  if (pages.some((page) => page.placement === 'settings' && page.afterInbox !== undefined)) context.addIssue({ code: 'custom', path: ['contributes', 'pages'], message: 'A settings page has no sidebar entry to place after the inbox' })
  for (const view of views) if (pages.some((page) => page.id === view.id)) context.addIssue({ code: 'custom', path: ['contributes', 'views'], message: `View ${view.id} has the id of a page` })
  for (const viewer of fileViewers) if ([...pages, ...views].some((each) => each.id === viewer.id)) context.addIssue({ code: 'custom', path: ['contributes', 'fileViewers'], message: `File viewer ${viewer.id} has the id of a page or view` })
  for (const event of events) {
    const scope = PLUGIN_EVENT_SCOPES[event]
    if (scope && !manifest.access?.antumi.some((grant) => grant.scope === scope)) context.addIssue({ code: 'custom', path: ['contributes', 'events'], message: `${event} needs ${scope} in access.antumi` })
  }
  for (const command of manifest.contributes.chatCommands ?? []) {
    if ('run' in command && !commands.some((each) => each.id === command.run)) context.addIssue({ code: 'custom', path: ['contributes', 'chatCommands'], message: `Slash command ${command.name} runs undeclared command ${command.run}` })
  }
  for (const place of PLUGIN_MENU_PLACES) {
    for (const id of menus[place] ?? []) if (!commands.some((command) => command.id === id)) context.addIssue({ code: 'custom', path: ['contributes', 'menus', place], message: `Menu names undeclared command ${id}` })
  }
})

export type PluginManifest = z.infer<typeof PluginManifest>

// The contributions a manifest declares that Antumi takes in or serves as they stand, by the name a list shows them under.
export const PluginContribution = z.object({ kind: PluginContributionKind, name: z.string().min(1).max(240) })
export type PluginContribution = z.infer<typeof PluginContribution>
// A kind a newer core adds is left out of a client's listing rather than failing the whole answer.
const readableContributions = z.array(z.unknown()).transform((items) => items.flatMap((item) => {
  const parsed = PluginContribution.safeParse(item)
  return parsed.success ? [parsed.data] : []
}))
export function pluginContributions(manifest: { contributes: Pick<PluginManifest['contributes'], 'skills' | 'chatCommands' | 'mcpServers' | 'pets' | 'markdownThemes' | 'palettes' | 'tools'> }): PluginContribution[] {
  const { skills = [], chatCommands = [], mcpServers = [], pets = [], markdownThemes = [], palettes = [], tools = [] } = manifest.contributes
  return [
    ...skills.map((skill) => ({ kind: 'skill' as const, name: skill.path })),
    ...chatCommands.map((command) => ({ kind: 'chatCommand' as const, name: command.name })),
    ...mcpServers.map((server) => ({ kind: 'mcpServer' as const, name: server.name })),
    ...pets.map((pet) => ({ kind: 'pet' as const, name: pet.path })),
    ...markdownThemes.map((file) => ({ kind: 'markdownTheme' as const, name: file.path })),
    ...palettes.map((file) => ({ kind: 'palette' as const, name: file.path })),
    ...tools.map((tool) => ({ kind: 'tool' as const, name: tool.name }))
  ]
}
// A contribution Antumi did not take in, and why: a name the user already has, a contributor that
// failed, or a kind this version does not know yet.
export const PluginSkipped = PluginContribution.extend({ reason: z.string().max(500) })
export type PluginSkipped = z.infer<typeof PluginSkipped>
const ReleaseTagPrefix = z.string().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
export const PluginInstallSource = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), path: z.string().min(1).max(4096) }),
  z.object({ kind: z.literal('github'), repository: z.string().regex(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/), tag: z.string().min(1).max(128).optional(), tagPrefix: ReleaseTagPrefix.optional(), asset: z.string().min(1).max(200).optional() })
])
export type PluginInstallSource = z.infer<typeof PluginInstallSource>

// A GitHub project as typed in settings: owner/repository, or the project page (a tree or release link still counts).
export function githubRepository(input: string): string | null {
  const text = input.trim().replace(/\/+$/, '')
  const direct = /^([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+)$/.exec(text)
  const owner = direct?.[1]
  const repo = direct?.[2]
  const path = owner && repo ? [owner, repo] as const : githubPath(text)
  if (!path) return null
  const name = path[1].replace(/\.git$/, '')
  const repository = `${path[0]}/${name}`
  return /^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/.test(repository) ? repository : null
}

function githubPath(input: string): [string, string] | null {
  let url: URL
  try { url = new URL(input.includes('://') ? input : `https://${input}`) } catch { return null }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')) return null
  const [owner, repo] = url.pathname.split('/').filter(Boolean)
  return owner && repo ? [owner, repo] : null
}
export const PluginUpdate = z.object({
  availability: z.enum(['available', 'current', 'manual', 'error']),
  latestVersion: PluginVersion.nullable(),
  checkedAt: z.number(),
  error: z.string().nullable(),
  // What the available version asks for beyond the installed one (code, MCP servers and environment variables included);
  // updating to it needs the user's approval of it.
  accessAdded: readableAccessAdded.optional()
})
export type PluginUpdate = z.infer<typeof PluginUpdate>

const PluginToolLabel = PluginTool.pick({ name: true, title: true, description: true, translations: true, readOnly: true })
const PluginQuotaLabel = PluginQuotaDeclaration.extend({ icon: PluginIcon.optional().catch(undefined) })
const PluginCheckinLabel = z.object({ id: PluginCheckinId, target: z.object({ quota: PluginQuotaId }) })
export const PluginInfo = z.object({
  // enabled: whether it is on now. ownEnabled: its own switch, said only while every plugin is turned
  // off (PluginsState.allOff), when enabled is false for all of them.
  id: PluginId, version: PluginVersion, enabled: z.boolean(), ownEnabled: z.boolean().optional(),
  sources: z.array(PluginSource), pages: z.array(PluginPage).default([]), versions: z.array(PluginVersion),
  origin: z.union([PluginInstallSource, z.object({ kind: z.literal('bundled') })]),
  problem: z.string().nullable(),
  manifestRecovery: z.enum(['verify', 'reinstall']).optional(),
  update: PluginUpdate.optional(),
  name: PluginManifest.shape.name, description: PluginManifest.shape.description, translations: PluginManifest.shape.translations,
  // A bad one from a newer core costs the icon, never the plugin's row.
  icon: PluginDisplayIcon.optional().catch(undefined),
  access: readableAccess.optional(),
  // Whether the package holds code (pluginHasCode): a backend, or an MCP script an agent runs. A
  // package of data alone has none, and Antumi starts no process for it.
  code: z.boolean().optional(),
  contributions: readableContributions.optional(),
  skipped: z.array(z.unknown()).transform((items) => items.flatMap((item) => {
    const parsed = PluginSkipped.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })).optional(),
  // The running version was installed from the market's index, its ZIP matching the scanned one
  // (feature plugin-market); absent when it came from anywhere else.
  scanned: z.object({ version: PluginVersion, at: z.string().max(10) }).optional(),
  // The market's index flags the running version. Only a warning: core never disables it.
  flagged: z.object({ reason: z.string().max(400), reasonEn: z.string().max(400) }).optional(),
  // Loaded in place from origin's directory by its author (feature plugin-dev): never scanned, no
  // versions or updates, and it reloads when the directory changes.
  dev: z.literal(true).optional(),
  // What the manifest declares to run in its backend, each absent when it declares none.
  settings: z.array(PluginSettingField).optional(),
  events: z.array(PluginEventName).optional(),
  schedules: z.array(PluginSchedule).optional(),
  // An icon this version cannot read costs the icon, not the listing.
  commands: z.array(PluginCommand.extend({ icon: PluginIcon.optional().catch(undefined) })).optional(),
  menus: PluginMenus.optional(),
  // Its panels and overview cards (feature plugin-views), absent when it declares none. A client
  // leaves out one it cannot read (a slot a newer core adds) rather than the whole listing.
  views: z.array(z.unknown()).transform((views) => views.flatMap((view) => {
    const parsed = PluginViewDeclaration.safeParse(view)
    return parsed.success ? [parsed.data] : []
  })).optional(),
  // Its file viewers (feature plugin-file-viewers), absent when it declares none.
  fileViewers: readableFileViewers.optional(),
  // A required setting is not filled in (feature plugin-settings): its calls would fail until it is.
  settingsMissing: z.literal(true).optional(),
  // Whether core keeps data for it (feature plugin-host), so uninstalling can ask about deleteData.
  hasData: z.boolean().optional(),
  // Its event and schedule calls failed too many times in a row (feature plugin-events), so core
  // stopped delivering them: error is the last failure. plugins.resumeEvents starts them again.
  eventsPaused: z.object({ error: z.string().max(500), at: z.number() }).optional(),
  // Its `@` sources (feature plugin-mentions); one a client cannot read is left out, not the listing.
  mentions: z.array(z.unknown()).transform((sources) => sources.flatMap((source) => {
    const parsed = PluginMentionSource.safeParse(source)
    return parsed.success ? [parsed.data] : []
  })).optional(),
  // What messages it adds context to (feature plugin-prompt-context), for the interface to say so.
  // Read loosely: a newer core may accept a pattern this version's checker would not.
  promptContext: z.object({
    label: PluginPromptContextDeclaration.shape.label, translations: PluginPromptContextDeclaration.shape.translations,
    match: z.object({ keywords: z.array(z.string()).optional(), pattern: z.string().optional() })
  }).optional().catch(undefined),
  // The tools it gives agents (feature plugin-tools), for settings to name in the user's language.
  tools: z.array(z.unknown()).transform((tools) => tools.flatMap((tool) => {
    const parsed = PluginToolLabel.safeParse(tool)
    return parsed.success ? [parsed.data] : []
  })).optional(),
  // Its prompt context failed too many times in a row, so core stopped asking it, as eventsPaused
  // says of events; plugins.resumePromptContext asks it again.
  promptContextPaused: z.object({ error: z.string().max(500), at: z.number() }).optional(),
  // That it is an external memory store (feature plugin-memory), read as loosely as promptContext;
  // that it failed too often, until plugins.resumeMemory; and, while it is off,
  // the memory store that is on, which turning this one on turns off.
  memory: PluginMemoryDeclaration.optional().catch(undefined),
  memoryPaused: z.object({ error: z.string().max(500), at: z.number() }).optional(),
  memoryTurnsOff: PluginId.optional(),
  // What it is asked about before an agent acts (feature plugin-before-tool), read as loosely as
  // promptContext; and that it failed too often, until plugins.resumeBeforeTool.
  beforeTool: z.object({
    label: PluginBeforeToolDeclaration.shape.label, translations: PluginBeforeToolDeclaration.shape.translations,
    match: z.object({ kinds: z.array(BeforeToolKind), keywords: z.array(z.string()).optional(), pattern: z.string().optional() }),
    members: PluginBeforeToolDeclaration.shape.members
  }).optional().catch(undefined),
  beforeToolPaused: z.object({ error: z.string().max(500), at: z.number() }).optional(),
  // That it keeps a process running while it is on (feature plugin-background), and how that one
  // stands; without backgroundState it is not to run now (the plugin is off, or a setting is missing).
  background: PluginBackgroundDeclaration.optional().catch(undefined),
  backgroundState: PluginBackgroundState.optional().catch(undefined),
  // The quotas it reads (feature plugin-quotas), read as leniently as views.
  quotas: z.array(z.unknown()).transform((quotas) => quotas.flatMap((quota) => {
    const parsed = PluginQuotaLabel.safeParse(quota)
    return parsed.success ? [parsed.data] : []
  })).optional(),
  // The check-ins it offers (feature plugin-checkins): which quota each is for.
  checkins: z.array(z.unknown()).transform((checkins) => checkins.flatMap((checkin) => {
    const parsed = PluginCheckinLabel.safeParse(checkin)
    return parsed.success ? [parsed.data] : []
  })).optional()
})
export type PluginInfo = z.infer<typeof PluginInfo>
// plugins.setEnabled: the plugin, and the other memory store turned off for it, only one ever being on.
export const PluginSwitched = PluginInfo.extend({ turnedOff: PluginId.optional() })
export type PluginSwitched = z.infer<typeof PluginSwitched>
// A package as plugins.inspect reads it before anything is installed, so the user sees what it asks for.
export const PluginInspection = z.object({
  id: PluginId, version: PluginVersion,
  name: PluginManifest.shape.name, description: PluginManifest.shape.description, translations: PluginManifest.shape.translations,
  // A bad one from a newer core costs the icon, never the plugin's row.
  icon: PluginDisplayIcon.optional().catch(undefined),
  access: PluginAccess.optional(), code: z.boolean(),
  sources: z.array(PluginSource), pages: z.array(PluginPage), contributions: readableContributions,
  fileViewers: readableFileViewers.optional(),
  // The package's hash, from a ZIP (a folder has none), for the install to name in its approval.
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  // What it adds over the version of the same plugin installed now, when one is.
  added: PluginAccessAdded.optional(),
  // The MCP servers it brings, as added has them, where it is not installed yet.
  mcpServers: PluginAccessAdded.shape.mcpServers,
  // The process it keeps running, installed or not.
  background: PluginBackgroundDeclaration.optional().catch(undefined),
  // The environment variables its backend is given, installed or not: a version that adds nothing is
  // reviewed whole. Empty for none, so that an install can be held to that too.
  env: PluginEnvNames.optional()
})
export type PluginInspection = z.infer<typeof PluginInspection>
// What a client showed before the user agreed to install or switch to a package: core installs that
// package only, else refuses with 'plugin-package-changed' and installs nothing. sha256 is the one
// plugins.inspect or the market gave. access and code are the whole list shown for a plugin not
// installed yet (access null: it declares none), and env the variables shown for it. added is what
// it was shown to add to the installed version: anything more is refused with
// 'plugin-access-widened', its payload a PluginWidenedRefusal.
export const PluginApproval = z.object({
  id: PluginId, version: PluginVersion,
  sha256: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  access: PluginAccess.nullable().optional(), code: z.boolean().optional(), env: PluginEnvNames.optional(),
  // It was shown to keep a process running. A first install that would, without this or added saying
  // so, is refused with 'plugin-access-widened' too: the market's index does not name it.
  background: z.literal(true).optional(),
  added: PluginAccessAdded.optional()
})
export type PluginApproval = z.infer<typeof PluginApproval>
// What core found a version to add beyond what the user approved, for the client to list and ask again.
export const PluginWidenedRefusal = z.object({ version: PluginVersion, added: PluginAccessAdded })
export type PluginWidenedRefusal = z.infer<typeof PluginWidenedRefusal>
// What becomes of data a plugin left when uninstalled, once another from elsewhere takes its id: the
// new one goes on with it, or it is deleted.
export const PluginKeptDataChoice = z.enum(['use', 'delete'])
export type PluginKeptDataChoice = z.infer<typeof PluginKeptDataChoice>
// The payload of a 'plugin-kept-data' refusal. from: where that plugin came from; null when it was
// uninstalled by a core that kept no origin.
export const PluginKeptDataRefusal = z.object({ from: PluginInfo.shape.origin.nullable() })
export type PluginKeptDataRefusal = z.infer<typeof PluginKeptDataRefusal>
export const RecommendedPlugin = z.object({
  id: PluginId, name: z.string().min(1).max(64),
  repository: PluginInstallSource.options[1].shape.repository,
  tagPrefix: ReleaseTagPrefix.optional(),
  asset: PluginInstallSource.options[1].shape.asset,
  previousRepositories: z.array(PluginInstallSource.options[1].shape.repository).optional(),
  description: z.string().max(500), descriptionEn: z.string().max(500)
})
export type RecommendedPlugin = z.infer<typeof RecommendedPlugin>

export const MAX_SOURCE_IMAGE_BYTES = 50 * 1024 * 1024
const SourceImage = z.object({
  name: z.string().max(4096),
  base64: z.string().max(Math.ceil(MAX_ATTACHMENT_BYTES / 3) * 4)
    .refine((value) => value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value) && imageSize(value) <= MAX_ATTACHMENT_BYTES)
})
const SourceImages = z.array(SourceImage).max(MAX_TASK_IMAGES)
  .refine((images) => images.reduce((size, image) => size + imageSize(image.base64), 0) <= MAX_SOURCE_IMAGE_BYTES)

export const PluginCredential = z.object({ kind: z.string().max(32), payload: z.record(z.string(), z.string()) })
export type PluginCredential = z.infer<typeof PluginCredential>
const Settings = z.record(z.string(), z.string())
export const PluginPageMethod = z.string().min(1).max(64)
// What the plugin's SDK answers beyond the methods every plugin has, named after the methods
// (handshake result features): core calls none of them on a plugin that did not say so.
export const PLUGIN_ANSWERED_METHODS = ['event', 'schedule', 'command', 'view', 'mention', 'context', 'memoryRecall', 'memoryRemember', 'tool', 'beforeTool', 'quota', 'checkinInspect', 'checkinClaim', 'background'] as const
export const pluginMethods = {
  // features (core to plugin): what core offers, such as browser-sessions and host-api; (plugin to
  // core): the methods of PLUGIN_ANSWERED_METHODS it answers.
  handshake: { params: z.object({ protocolVersion: z.number().int(), features: z.array(z.string()).optional(),
    // With host-api: the host methods this core has. Absent from a core before it, which has
    // PLUGIN_HOST_UNSAID_METHODS; an older SDK ignores it.
    hostMethods: z.array(z.string().max(64)).max(256).optional() }), result: z.object({ protocolVersion: z.literal(PLUGIN_PROTOCOL_VERSION), id: PluginId, version: PluginVersion, sources: z.array(SourceId), pages: z.array(PluginPageId).default([]), features: z.array(z.string().max(64)).max(32).optional(),
    // The manifest's events its backend handles, said by an SDK newer than 0.10.0; core then
    // starts no process for the rest, which only its pages hear. Absent: every event it lists.
    events: z.array(z.string().max(64)).max(64).optional() }) },
  normalizeSettings: { params: z.object({ source: SourceId, settings: Settings }), result: Settings },
  normalizeKey: { params: z.object({ source: SourceId, key: z.string() }), result: z.string() },
  envCredential: { params: z.object({ source: SourceId }), result: PluginCredential.nullable() },
  login: { params: z.object({ source: SourceId, settings: Settings }), result: z.object({ credential: PluginCredential, account: z.string().max(200) }) },
  // Asked of a source declaring credentialRenewal after a call failed as auth-failed: the credential
  // to keep and try again with, or null when only the user can sign in again.
  renewCredential: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential }), result: PluginCredential.nullable() },
  list: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential }), result: z.array(SourceIssue).max(200) },
  // images false: the issue's text alone, its images fetched by a later call; a plugin that leaves
  // them out says how many in imagesDeferred. Older plugins ignore it and send the images anyway.
  comments: { params: SourceCommentOptions.extend({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string() }), result: SourceCommentPage },
  // One image a comment names (SourceComment.images), asked for only when the comment goes to an agent.
  image: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string(), id: z.string().min(1).max(500) }), result: SourceImage },
  // A page calling its own plugin's backend. Both ends are the plugin's, so method, params and
  // result pass through core unread.
  // Writing back (writeback: 1): the statuses the issue can move to now, a move to one of them by
  // its id, and a comment. writeId is unique per write, for a tracker that can dedupe by it.
  transitions: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string() }), result: SourceTransitions },
  // values: what the user filled in for the option's inputs; an older SDK ignores it.
  transition: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string(), id: z.string().min(1).max(500), values: SourceTransitionValues.optional() }), result: SourceStatusResult },
  // mentions: whom to notify, sent only to a source declaring commentMentions.
  comment: { params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string(), markdown: z.string().min(1).max(MAX_WRITEBACK_COMMENT), writeId: z.string().uuid(), mentions: z.array(SourceUser).max(20).optional() }), result: SourceCommentResult },
  // context: absent from a core before it; an older SDK ignores it.
  page: { params: z.object({ page: PluginPageId, method: PluginPageMethod, params: z.unknown(), context: PluginCallContext.optional() }), result: z.object({ result: z.unknown() }) },
  event: { params: z.object({ events: z.array(PluginEvent).min(1).max(MAX_PLUGIN_EVENT_BATCH), context: PluginCallContext }), result: z.object({}) },
  schedule: { params: z.object({ id: PluginScheduleId, context: PluginCallContext }), result: z.object({}) },
  // args: what the place it was run from says (a menu's task or conversation, say).
  command: { params: z.object({ id: PluginCommandId, args: z.record(z.string(), z.json()).optional(), context: PluginCallContext }), result: PluginCommandResult },
  // A declarative view's content now; target: the task or conversation a panel follows.
  view: { params: z.object({ id: PluginViewId, target: PluginViewTarget.optional(), context: PluginCallContext }), result: PluginView },
  // An `@` source searched as the user types, or the item they picked; the answer is the action's.
  mention: { params: z.intersection(PluginMentionRequest, z.object({ context: PluginCallContext })), result: PluginMentionAnswer },
  // A matching message the user is sending, for context to add to it.
  context: { params: z.object({ conversationId: z.string().min(1).max(200), text: z.string().max(PROMPT_CONTEXT_MESSAGE_LIMIT), context: PluginCallContext }), result: PluginPromptContextAnswer },
  // The memory store asked about a message the user is sending, and handed one they sent.
  memoryRecall: { params: PluginMemoryMessage.extend({ context: PluginCallContext }), result: PluginMemoryAnswer },
  memoryRemember: { params: PluginMemoryMessage.extend({ context: PluginCallContext }), result: z.object({}) },
  // Something an agent is about to do that matches. No answer approves it.
  beforeTool: { params: PluginToolCall.extend({ context: PluginCallContext }), result: PluginBeforeToolAnswer },
  // One of the plugin's quotas, read now.
  quota: { params: z.object({ id: PluginQuotaId, context: PluginCallContext }), result: PluginQuotaReading },
  // One of its check-ins: where it stands today, and claiming it. Core sends checkinClaim once per
  // attempt and never again for the same day.
  checkinInspect: { params: z.object({ id: PluginCheckinId, context: PluginCallContext }), result: PluginCheckinInspection },
  checkinClaim: { params: PluginCheckinClaim.extend({ id: PluginCheckinId, context: PluginCallContext }), result: PluginCheckinReceipt },
  // The process that stays: answered only once core ended it, by closing its input.
  background: { params: z.object({ context: PluginCallContext }), result: z.object({}) },
  // A tool an agent called. conversationId: the one it works in, only for a plugin that may read it.
  tool: { params: z.object({ name: PluginToolName, args: PluginToolArgs, conversationId: z.string().min(1).max(200).optional(), context: PluginCallContext }), result: PluginToolResult },
  fetch: {
    params: z.object({ source: SourceId, settings: Settings, credential: PluginCredential, key: z.string(), images: z.boolean().optional() }),
    result: SourceIssue.extend({ markdown: z.string().max(50_000), images: SourceImages.optional(), imagesDeferred: z.number().int().nonnegative().max(1000).optional(), commentState: SourceCommentState.optional() })
  }
} as const
export type PluginMethod = keyof typeof pluginMethods
type PluginSchemas = { [M in PluginMethod]: { params: z.ZodType<z.output<(typeof pluginMethods)[M]['params']>>; result: z.ZodType<z.output<(typeof pluginMethods)[M]['result']>> } }
export const pluginSchemas: PluginSchemas = pluginMethods
export type PluginParams<M extends PluginMethod> = z.output<(typeof pluginMethods)[M]['params']>
export type PluginResult<M extends PluginMethod> = z.output<(typeof pluginMethods)[M]['result']>
export const PluginCall = z.object({
  type: z.literal('call'), id: z.string(),
  method: z.enum(['handshake', 'normalizeSettings', 'normalizeKey', 'envCredential', 'login', 'renewCredential', 'list', 'fetch', 'comments', 'image', 'transitions', 'transition', 'comment', 'page', 'event', 'schedule', 'command', 'view', 'mention', 'context', 'memoryRecall', 'memoryRemember', 'tool', 'beforeTool', 'quota', 'checkinInspect', 'checkinClaim', 'background']),
  params: z.unknown()
})
export const PluginAnswer = z.object({ type: z.literal('answer'), id: z.string(), value: z.string() })
export const PluginBrowserAnswer = z.object({ type: z.literal('browserResult'), id: z.string(), result: PluginBrowserResult.optional(), error: z.string().max(2000).optional() })
export const PluginMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('browser'), id: z.string().max(100), request: PluginBrowserRequest }),
  PluginHostRequest,
  z.object({ type: z.literal('result'), id: z.string(), result: z.unknown() }),
  z.object({ type: z.literal('error'), id: z.string(), error: SourceProblem }),
  z.object({ type: z.literal('prompt'), id: z.string(), prompt: LoginPrompt }),
  z.object({ type: z.literal('notify'), notice: LoginNotice })
])

// One page's files as core hands them to the desktop, which serves them to the frame: core may run
// on another machine. version names the installed plugin they came from.
export const MAX_PLUGIN_PAGE_BYTES = 8 * 1024 * 1024
export const PluginPageFiles = z.object({
  version: PluginVersion,
  entry: z.string().min(1).max(240),
  // A file viewer's: served under the policy that lets it reach nothing (plugin-page-files.ts).
  viewer: z.literal(true).optional(),
  files: z.array(z.object({ path: z.string().min(1).max(240), base64: z.string().max(Math.ceil(MAX_PLUGIN_PAGE_BYTES / 3) * 4) })).max(256)
})
export type PluginPageFiles = z.infer<typeof PluginPageFiles>
