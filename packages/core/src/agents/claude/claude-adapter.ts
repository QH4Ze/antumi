import path from 'node:path'
import { parseClaudeQuick } from '../../model-metering'
import type { AgentAdapter } from '../agent-adapter'
import { CloudBridgeDriver } from '../cloud-bridge-driver'
import { claudeAccounts, claudeDefaultHome } from './claude-account'
import { claudeCommand, claudeSshCommand } from './claude-command'
import { claudeProviderModels, matchClaudeProviderModel } from './claude-provider'
import { CLAUDE_MODE_NAMES, ClaudeStream } from './claude-stream'
import { claudeTranscripts } from './claude-transcripts'
import { claudeAuthentication, claudeSignedIn, readClaudeUsage } from './claude-usage'

// The stable feed, not latest: `claude update` on the stable channel never reaches latest, which would
// leave the update badge lit for good; one on latest lands at or past stable.
const CLAUDE_STABLE_URL = 'https://storage.googleapis.com/claude-code-dist-86c565f3-f756-42ad-8dfa-d59b1c096819/claude-code-releases/stable'

export const claude: AgentAdapter = {
  skipsProjectConfig: true,
  nullCommandInput: true,
  usageTranscripts: { format: 'claude', home: (home) => home ?? claudeDefaultHome() },
  ccSwitch: { app: 'claude', inputIncludesCache: false },
  kind: 'claude',
  maintenance: { packageName: '@anthropic-ai/claude-code', brew: { name: 'claude-code', cask: true }, native: { roots: { darwin: ['.local/share/claude', '.claude/bin'], linux: ['.local/share/claude', '.claude/bin'] }, args: ['update'], latestUrl: CLAUDE_STABLE_URL } },
  createDriver: (stageId, options) => options.executionEnvironment?.kind === 'cloud'
    ? new CloudBridgeDriver('claude', stageId, options)
    : new ClaudeStream(stageId, options),
  discoversCommands: true,
  command: claudeCommand,
  sshCommand: claudeSshCommand,
  providerModels: claudeProviderModels,
  matchProviderModel: matchClaudeProviderModel,
  permissionModes: Object.keys(CLAUDE_MODE_NAMES),
  permissionModesFor: (_backend, _onProvider, env) => env?.kind === 'cloud' ? [] : Object.keys(CLAUDE_MODE_NAMES),
  session: { preassignedId: true, folderBound: true, nativeFork: 'any' },
  sessionFor: (env) => env?.kind === 'cloud' ? { preassignedId: false, folderBound: false, nativeFork: 'none' } : { preassignedId: true, folderBound: true, nativeFork: 'any' },
  // Claude Code asks for MCP tools itself, under whatever mode the user set.
  mcpApproval: 'agent',
  turns: { denialInReply: true },
  signedIn: claudeSignedIn,
  authentication: claudeAuthentication,
  usage: readClaudeUsage,
  accounts: claudeAccounts,
  // Its plugins carry skills too, laid out by its own version: not read here.
  globalSkillDirs: (env) => [path.join(claudeDefaultHome(env), 'skills')],
  nativeRuleFiles: (env) => [
    { path: path.join(claudeDefaultHome(env), 'CLAUDE.md'), kind: 'CLAUDE.md' },
    { path: path.join(claudeDefaultHome(env), 'rules'), kind: 'rules' }
  ],
  transcripts: claudeTranscripts(),
  // Haiku, with no tools, no MCP servers, no skills, and no session left for --resume.
  quick: {
    parse: parseClaudeQuick,
    command: (prompt, model) => ({
      command: 'claude',
      args: ['-p', ...(model ? ['--model', model] : []), '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'],
      stdin: prompt,
      output: 'stdout'
    })
  }
}
