import { z } from 'zod'
import { translationsOf } from './localization'
import { McpServerName } from './mcp'
import { pluginToolsRecordName } from './plugin-tools'

// What a plugin may ask of Antumi's own data. Core enforces these; nothing outside the list is
// served (docs/PLUGIN-SYSTEM-PLAN.md, 访问清单).
export const PLUGIN_ACCESS_SCOPES = ['tasks:read', 'tasks:write', 'conversations:read', 'conversations:content', 'conversations:send', 'workspace:read', 'sources:read', 'agents:read', 'usage:read', 'routines:run', 'model:quick', 'notify', 'conversations:manage', 'tasks:edit', 'tools:refuse', 'composer:draft', 'pullRequests:read'] as const
export const PluginAccessScope = z.enum(PLUGIN_ACCESS_SCOPES)
export type PluginAccessScope = z.infer<typeof PluginAccessScope>

// A client declaring this (system.hello `reads`) leaves out of a listing a scope it does not know
// (readableAccess). One from before it fails the whole listing over one, so core sends it only
// FIRST_SCOPES, the ones it does know.
export const PLUGIN_SCOPES_READ = 'plugin-scopes'
const FIRST_SCOPES: ReadonlySet<PluginAccessScope> = new Set(['tasks:read', 'tasks:write', 'conversations:read', 'conversations:content', 'conversations:send', 'workspace:read', 'sources:read', 'agents:read', 'usage:read', 'routines:run', 'model:quick', 'notify'])

const Why = z.string().max(200)
// An origin as the URL standard writes it, so two spellings of one site compare equal.
const HttpsOrigin = z.string().max(300).refine((value) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value
  } catch { return false }
})

export const PluginAccessGrant = z.object({ scope: PluginAccessScope, why: Why.optional(), translations: translationsOf(z.object({ why: Why.optional() })).optional() })
export type PluginAccessGrant = z.infer<typeof PluginAccessGrant>
export const PluginFileAccess = z.object({ path: z.string().min(1).max(500), mode: z.enum(['read', 'write']) })
export type PluginFileAccess = z.infer<typeof PluginFileAccess>

// antumi is enforced; network, files and processes are the plugin's own word, which nothing can hold
// a Node process to. networkFromSettings: it also reaches the addresses the user enters in its
// settings (a self-hosted tracker), which no fixed list can name.
export const PluginAccess = z.object({
  antumi: z.array(PluginAccessGrant).max(32).refine((grants) => new Set(grants.map((grant) => grant.scope)).size === grants.length).default([]),
  network: z.array(HttpsOrigin).max(32).default([]),
  files: z.array(PluginFileAccess).max(16).default([]),
  processes: z.array(z.string().min(1).max(200)).max(16).default([]),
  networkFromSettings: z.literal(true).optional()
})
export type PluginAccess = z.infer<typeof PluginAccess>
// The same as a listing carries it. Consent never rests on what this leaves out: core compares what
// a client showed the user with the package's own list (PluginApproval).
const readableGrants = z.array(z.unknown()).transform((grants) => grants.flatMap((grant) => {
  const parsed = PluginAccessGrant.safeParse(grant)
  return parsed.success ? [parsed.data] : []
}))
export const readableAccess = PluginAccess.extend({ antumi: readableGrants })

// What `after` asks for that `before` did not, or null when nothing: a reason changing is not more
// access, and writing a path covers reading it. No list is none: a plugin that never declared one
// and starts to is asked about all of it.
export function accessAdded(before: PluginAccess | undefined, after: PluginAccess | undefined): PluginAccess | null {
  const old = before ?? { antumi: [], network: [], files: [], processes: [] }
  const added: PluginAccess = {
    antumi: (after?.antumi ?? []).filter((grant) => !old.antumi.some((each) => each.scope === grant.scope)),
    network: (after?.network ?? []).filter((origin) => !old.network.includes(origin)),
    files: (after?.files ?? []).filter((file) => !old.files.some((each) => each.path === file.path && (each.mode === file.mode || each.mode === 'write'))),
    processes: (after?.processes ?? []).filter((name) => !old.processes.includes(name)),
    ...(after?.networkFromSettings && !old.networkFromSettings ? { networkFromSettings: true } : {})
  }
  return added.antumi.length + added.network.length + added.files.length + added.processes.length > 0 || added.networkFromSettings ? added : null
}

// Whether a package has code in it: a backend (entry), a file viewer's scripts or a script an agent
// runs (an MCP server's main). A package of data and remote addresses alone has none, which is what
// 不含代码 promises.
export function pluginHasCode(manifest: { entry?: unknown; contributes: { fileViewers?: readonly unknown[]; mcpServers?: ReadonlyArray<{ main?: string } | { url: string }> } }): boolean {
  return manifest.entry !== undefined || (manifest.contributes.fileViewers ?? []).length > 0 || (manifest.contributes.mcpServers ?? []).some((server) => 'main' in server)
}

// The host's environment variables a plugin's backend is given; it gets no others.
export const PluginEnvNames = z.array(z.string().regex(/^[A-Z_][A-Z0-9_]*$/)).max(32)
// Folders, the login name and the locale: every program reads these, and none holds a secret. Not
// here: a proxy, whose address can carry a password, nor ANTUMI_ names, which any plugin can declare.
const PLAIN_ENV: ReadonlySet<string> = new Set([
  'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TMPDIR', 'TEMP', 'TMP',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
  'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES',
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT'
])
// The variables worth telling the user about: asking about the rest teaches them to click through.
export const notableEnv = (names: readonly string[]): string[] => names.filter((name) => !PLAIN_ENV.has(name))

// What a version adds over the installed one, as a client lists it: its access list's additions, and
// what reaches as far without being on the list: code where there was none, MCP servers, which
// agents run (main) or send their tool calls to (url) whether or not access.network names the site,
// and environment variables, which often hold tokens; and a process that stays running.
// tools: the record the plugin's own tools are listed under (contributes.tools). It is one of
// mcpServers so a client from before them lists it and can approve it too.
export const PluginAccessAdded = PluginAccess.extend({
  code: z.literal(true).optional(),
  mcpServers: z.array(z.object({ name: McpServerName, url: z.string().max(2048).optional(), tools: z.literal(true).optional() })).max(16).optional(),
  env: PluginEnvNames.optional(),
  // It starts keeping a process running (contributes.background).
  background: z.literal(true).optional()
})
export type PluginAccessAdded = z.infer<typeof PluginAccessAdded>
export const readableAccessAdded = PluginAccessAdded.extend({ antumi: readableGrants })
type Reaching = { id: string; access?: PluginAccess; entry?: unknown; env?: readonly string[]; contributes: { background?: unknown; tools?: readonly unknown[]; fileViewers?: readonly unknown[]; mcpServers?: ReadonlyArray<{ name: string; main: string } | { name: string; url: string }> } }

// A server counts as added unless the old version had one of that name reaching the same way, and
// tools only when it had none: more of them, as in a server's own script, are the same reach.
export function pluginAccessAdded(before: Reaching, after: Reaching): PluginAccessAdded | null {
  const target = (server: { main: string } | { url: string }) => 'url' in server ? server.url : 'main'
  const servers = (after.contributes.mcpServers ?? []).filter((server) => !(before.contributes.mcpServers ?? []).some((old) => old.name === server.name && target(old) === target(server)))
  const tools = (after.contributes.tools ?? []).length > 0 && (before.contributes.tools ?? []).length === 0
  const code = !pluginHasCode(before) && pluginHasCode(after)
  const access = accessAdded(before.access, after.access)
  const env = notableEnv(after.env ?? []).filter((name) => !(before.env ?? []).includes(name))
  const added: PluginAccessAdded['mcpServers'] = [
    ...servers.map((server) => ({ name: server.name, ...('url' in server ? { url: server.url } : {}) })),
    ...(tools ? [{ name: pluginToolsRecordName(after.id), tools: true as const }] : [])
  ]
  const background = after.contributes.background !== undefined && before.contributes.background === undefined
  if (!access && !code && !background && added.length === 0 && env.length === 0) return null
  return {
    ...(access ?? { antumi: [], network: [], files: [], processes: [] }),
    ...(code ? { code: true } : {}),
    ...(added.length > 0 ? { mcpServers: added } : {}),
    ...(env.length > 0 ? { env } : {}),
    ...(background ? { background: true } : {})
  }
}

// Whether everything in added is among what the user was shown (seen), so nothing beyond it is taken.
export function accessCovered(added: PluginAccessAdded, seen: PluginAccessAdded | undefined): boolean {
  if (accessAdded(seen, added)) return false
  if (added.code && !seen?.code) return false
  if (added.background && !seen?.background) return false
  if (!(added.env ?? []).every((name) => seen?.env?.includes(name))) return false
  return (added.mcpServers ?? []).every((server) => seen?.mcpServers?.some((each) => each.name === server.name && each.url === server.url))
}

// A plugin's listing for a client that does not declare PLUGIN_SCOPES_READ.
export function withFirstScopes<T extends { access?: PluginAccess; update?: { accessAdded?: PluginAccessAdded } }>(info: T): T {
  const first = <A extends PluginAccess>(access: A): A => ({ ...access, antumi: access.antumi.filter((grant) => FIRST_SCOPES.has(grant.scope)) })
  return {
    ...info,
    ...(info.access ? { access: first(info.access) } : {}),
    ...(info.update?.accessAdded ? { update: { ...info.update, accessAdded: first(info.update.accessAdded) } } : {})
  }
}
