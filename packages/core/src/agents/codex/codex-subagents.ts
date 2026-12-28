import { compareVersions } from '@antumi/protocol'
import type { CommandRunner } from '../../stage-launch'
import { runCodexCli } from './codex-cli'

// Codex's own subagents off (AgentLaunch.nativeSubagents). Two switches, as each covers what the
// other leaves on: a model whose catalog entry names a multi_agent_version, as OpenAI's current
// ones do, has the tools whatever the features say, and features.multi_agent_v2 turned on in the
// user's config.toml outranks agents.enabled (checked on 0.180.0).
export const NO_CODEX_SUBAGENT_FEATURES: readonly string[] = ['-c', 'features.multi_agent=false', '-c', 'features.multi_agent_v2=false']
export const NO_CODEX_AGENTS: readonly string[] = ['-c', 'agents.enabled=false']

// Before it, Codex reads agents.enabled as an agent role and refuses to start.
const AGENTS_SWITCH_SINCE = '0.145.0'

// An older CLI, or one whose version cannot be read, starts with the features alone.
export async function prepareCodexSubagents(command: string, run: CommandRunner = runCodexCli): Promise<readonly string[]> {
  const version = /\d+\.\d+\.\d+/.exec(await run(command, ['--version']).catch(() => ''))?.[0]
  return version && compareVersions(version, AGENTS_SWITCH_SINCE) >= 0 ? NO_CODEX_AGENTS : []
}
