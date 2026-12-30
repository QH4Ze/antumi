import { RESERVED_MCP_SERVER_NAME } from '@antumi/protocol'
import type { AgentCommand, AgentMcpServer } from '../../agent-command'
import { cloudBridgeCommand } from '../../cloud-bridge-command'
import { startNote } from '../../agent-prompt'
import type { AgentLaunch } from '../agent-adapter'
import { codexProviderLaunch } from './codex-provider'
import { codexThreadEnv } from './codex-threads'
import { LEFT_COMMANDS_NOTE } from './codex-left-commands'
import { lockedCodexCommand } from './codex-lockdown'
import { NO_CODEX_SUBAGENT_FEATURES } from './codex-subagents'

// The ChatGPT app's own browser, which its unified-computer-use plugin gives every Codex as the
// cua_repl MCP server: beside Antumi's browser tools Codex reached for it first, and its policy,
// kept in that app, refuses a Codex that Antumi runs. A whole entry, disabled, overrides the
// plugin's; enabled=false alone is an incomplete server that Codex refuses to start with, and a
// whole one is harmless where the plugin is not installed.
const HIDDEN_CODEX_BROWSERS: readonly string[] = ['-c', 'mcp_servers.cua_repl={command="/usr/bin/true",enabled=false}']

// Codex's memories off (AgentLaunch.nativeMemory): neither read into the thread nor written from
// it, whatever the user's config.toml turned on. The locked command already has the feature off,
// in a home of its own.
const NO_CODEX_MEMORIES: readonly string[] = ['-c', 'features.memories=false', '-c', 'memories.generate_memories=false', '-c', 'memories.use_memories=false']

// Codex loads a project's .codex/config.toml, and starts the MCP servers it names, where the user
// trusts the folder or, for a worktree, its repository. An entry for the folder itself comes first
// (checked on 0.130.0). As one table: a path given as a dotted key is split at its dots.
export function withUntrustedProject<T extends { args?: readonly string[] }>(prepared: T, dir: string | null): T {
  return dir ? { ...prepared, args: [...(prepared.args ?? []), '-c', `projects={${JSON.stringify(dir)}={trust_level="untrusted"}}`] } : prepared
}

const tomlTable = (values: Record<string, string>) => `{${Object.entries(values).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`).join(',')}}`

// A whole entry, as an inline table: it replaces one of the same name in the user's config.toml
// rather than merging with it. JSON arrays of strings are TOML arrays too.
function codexServer(server: AgentMcpServer): string {
  return server.type === 'stdio'
    ? `{command=${JSON.stringify(server.command)},args=${JSON.stringify(server.args)}${server.env ? `,env=${tomlTable(server.env)}` : ''}}`
    : `{url=${JSON.stringify(server.url)}}`
}

// Codex over SSH: clean remote `codex app-server` without local paths, local MCP servers or local account homes.
export function codexSshCommand(launch: AgentLaunch): AgentCommand {
  const note = startNote({ instructions: launch.instructions, todos: false })
  return {
    command: 'codex',
    args: [
      'app-server',
      ...(note ? ['-c', `developer_instructions=${JSON.stringify(note)}`] : []),
      ...(launch.nativeMemory === 'off' ? NO_CODEX_MEMORIES : [])
    ]
  }
}

export function codexCloudCommand(launch: AgentLaunch, executable = 'codex'): AgentCommand {
  const env = launch.executionEnvironment
  const environmentId = env?.kind === 'cloud' ? env.environmentId ?? null : null
  const note = startNote({ instructions: launch.instructions, todos: false })
  const extraEnv = { ...codexThreadEnv(), ...(launch.account?.env ?? {}) }
  return cloudBridgeCommand({
    kind: 'codex',
    executable,
    environmentId,
    resume: launch.resume ? launch.providerSessionId : null,
    model: launch.preferred?.model ?? null,
    effort: launch.preferred?.effort ?? null,
    instructions: note || null
  }, Object.keys(extraEnv).length ? extraEnv : undefined)
}

// app-server takes the thread, sandbox and extra roots over the protocol instead; Antumi's MCP
// server goes in as a config override, as does the start note (the user's vault itself is a
// writable root of each turn, see CodexAppServer). A JSON string is a TOML basic string. A skills
// bundle (AgentLaunch.skills) goes over the protocol too, as an extra skills root (CodexAppServer).
export function codexCommand(launch: AgentLaunch): AgentCommand {
  if (launch.executionEnvironment?.kind === 'cloud') return codexCloudCommand(launch)
  if (launch.lockdown) return lockedCodexCommand(launch, launch.lockdown)
  const { mcp, userMcp = [], knowledgeBase, instructions, todos = true, provider, preferred, account } = launch
  // Said only beside other words of Antumi's: alone it would take the place of the user's own
  // developer_instructions in config.toml.
  const start = startNote({ knowledgeBase, instructions, todos: Boolean(mcp) && todos })
  const note = start ? `${start}\n\n${LEFT_COMMANDS_NOTE}` : start
  const onProvider = provider ? codexProviderLaunch(provider, preferred?.model) : null
  // A provider's models bring their own windows. An account shares the user's config.toml, so it
  // takes these as the user's own sign-in does.
  const context = provider ? undefined : launch.codexContext
  // A provider is reached with a key, not an account: it takes the place of one.
  const env = { ...codexThreadEnv(), ...(onProvider ? onProvider.env : (account?.env ?? {})) }
  return { command: 'codex', ...(Object.keys(env).length ? { env } : {}), args: [
    'app-server',
    ...(mcp ? ['-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.command=${JSON.stringify(mcp.command)}`, '-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.args=${JSON.stringify(mcp.args)}`, ...(mcp.env ? ['-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.env=${tomlTable(mcp.env)}`] : []), ...HIDDEN_CODEX_BROWSERS] : []),
    ...userMcp.flatMap((server) => ['-c', `mcp_servers.${server.name}=${codexServer(server)}`]),
    ...(note ? ['-c', `developer_instructions=${JSON.stringify(note)}`] : []),
    ...(launch.nativeMemory === 'off' ? NO_CODEX_MEMORIES : []),
    ...(launch.nativeSubagents === 'off' ? NO_CODEX_SUBAGENT_FEATURES : []),
    ...(context?.window ? ['-c', `model_context_window=${context.window}`] : []),
    ...(context?.compactLimit ? ['-c', `model_auto_compact_token_limit=${context.compactLimit}`] : []),
    ...(onProvider?.args ?? [])
  ] }
}
