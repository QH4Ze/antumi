import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { claudeRulePath } from '../agents/claude/claude-command'

const Settings = z.record(z.string(), z.unknown())

// The CLI's own tools that reach the user, their account or their other sessions.
const OUTWARD_TOOLS = ['ListAgents', 'PublishPlugin', 'PushNotification', 'RemoteTrigger', 'SavePlugin', 'SendMessage', 'ShareOnboardingGuide']

// What the CLI may touch, in its own terms: commands run in its sandbox and write to the project
// (and its temp folder) alone, or do not run. Its editing tools are no part of the sandbox, and in
// auto, which core puts an unattended run in, they may go anywhere: a hook holds them to the run's
// folder. The user's Antumi is out of reach either way.
function confinement(folder: string): Record<string, unknown> {
  const home = claudeRulePath(path.join(homedir(), '.antumi'))
  const fence = [process.execPath, fileURLToPath(new URL('./edit-fence.mjs', import.meta.url)), folder].map((each) => JSON.stringify(each)).join(' ')
  return {
    // Core turns the CLI's own memory off for a saved agent; here it is off throughout, being the user's.
    autoMemoryEnabled: false,
    env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' },
    sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
    permissions: { deny: [...OUTWARD_TOOLS, ...(home ? [`Read(/${home}/**)`, `Edit(/${home}/**)`] : [])] },
    hooks: { PreToolUse: [{ matcher: 'Edit|MultiEdit|Write|NotebookEdit', hooks: [{ type: 'command', command: fence }] }] }
  }
}

// The args core made, with the eval's own put first: --allowedTools and --mcp-config take every
// word after them. Only the stand-in is an MCP server, and none of the user's settings, hooks or
// memory are read; the sign-in is the CLI's own.
export function confineClaude(args: readonly string[], { model, maxTurns, folder }: { model: string; maxTurns: number; folder: string }): string[] {
  const [print, ...rest] = args
  if (print !== '-p') throw new Error('core no longer starts Claude Code in print mode')
  let settings: Record<string, unknown> = {}
  const kept: string[] = []
  for (let at = 0; at < rest.length; at++) {
    const arg = rest[at]
    if (arg === undefined) continue
    // One --settings replaces another, so core's goes into the eval's.
    if (arg === '--settings') settings = Settings.parse(JSON.parse(rest[++at] ?? ''))
    else if (arg === '--setting-sources' || arg === '--model') at++
    else kept.push(arg)
  }
  return [
    '-p', '--model', model, '--max-turns', String(maxTurns), '--no-session-persistence',
    '--strict-mcp-config', '--setting-sources', 'project',
    '--settings', JSON.stringify({ ...settings, ...confinement(folder) }),
    ...kept
  ]
}

const Usage = z.object({ input_tokens: z.number().default(0), cache_creation_input_tokens: z.number().default(0), cache_read_input_tokens: z.number().default(0), output_tokens: z.number().default(0) })
const Line = z.discriminatedUnion('type', [
  z.object({ type: z.literal('system'), subtype: z.string(), model: z.string().optional(), mcp_servers: z.array(z.object({ name: z.string(), status: z.string() })).optional() }),
  z.object({ type: z.literal('result'), subtype: z.string(), total_cost_usd: z.number().optional(), usage: Usage.optional() })
])

export type Metering = { model: string | null; costUsd: number | null; inputTokens: number; outputTokens: number }

// Read off the transcript: what the run took, and the MCP servers it came up with.
export function readClaudeTranscript(transcript: string): Metering & { servers: { name: string; status: string }[] } {
  const read: ReturnType<typeof readClaudeTranscript> = { model: null, costUsd: null, inputTokens: 0, outputTokens: 0, servers: [] }
  for (const text of transcript.split('\n')) {
    let json: unknown
    try { json = JSON.parse(text) } catch { continue }
    const line = Line.safeParse(json)
    if (!line.success) continue
    if (line.data.type === 'system') {
      if (line.data.subtype !== 'init') continue
      read.model = line.data.model ?? read.model
      read.servers = line.data.mcp_servers ?? read.servers
      continue
    }
    // The cost is the process's so far; the tokens are the turn's.
    read.costUsd = line.data.total_cost_usd ?? read.costUsd
    const { usage } = line.data
    if (usage) {
      read.inputTokens += usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens
      read.outputTokens += usage.output_tokens
    }
  }
  return read
}
