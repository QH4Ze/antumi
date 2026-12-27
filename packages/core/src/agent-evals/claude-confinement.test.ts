import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claudeCommand } from '../agents/claude/claude-command'
import { confineClaude, readClaudeTranscript } from './claude-confinement'

const after = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1]

describe('confining Claude Code for an eval', () => {
  const launch = { providerSessionId: 'session', resume: false, handoffPath: null, cwd: '/work', extraProjects: [], instructions: '只读', nativeMemory: 'off' as const, mcp: { command: 'node', args: ['mcp'] } }
  const confined = confineClaude(claudeCommand(launch).args, { model: 'haiku', maxTurns: 7, folder: '/run' })

  it('keeps what core says and gives the user\'s own servers and settings none of it', () => {
    expect(confined.slice(0, 5)).toEqual(['-p', '--model', 'haiku', '--max-turns', '7'])
    expect(after(confined, '--append-system-prompt')).toContain('只读')
    expect(confined).toContain('--strict-mcp-config')
    expect(after(confined, '--setting-sources')).toBe('project')
    // One left behind would replace the eval's.
    expect(confined.filter((arg) => arg === '--settings')).toHaveLength(1)
    expect(JSON.parse(after(confined, '--settings') ?? '')).toMatchObject({ autoMemoryEnabled: false, sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } })
  })

  it('reads the cost and the servers off a transcript', () => {
    const lines = [
      { type: 'system', subtype: 'init', model: 'claude-haiku', mcp_servers: [{ name: 'antumi', status: 'connected' }] },
      { type: 'result', subtype: 'success', total_cost_usd: 0.01, usage: { input_tokens: 1, cache_read_input_tokens: 9, output_tokens: 2 } },
      { type: 'result', subtype: 'success', total_cost_usd: 0.03, usage: { input_tokens: 5, output_tokens: 3 } }
    ]
    expect(readClaudeTranscript(`${lines.map((line) => JSON.stringify(line)).join('\n')}\n{"cut`)).toEqual({
      model: 'claude-haiku', costUsd: 0.03, inputTokens: 15, outputTokens: 5, servers: [{ name: 'antumi', status: 'connected' }]
    })
  })
})

describe('the fence around its edits', () => {
  let root: string
  beforeEach(() => { root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-edit-fence-'))); mkdirSync(path.join(root, 'run', 'shop'), { recursive: true }) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const passes = (file: string) => spawnSync(process.execPath, [fileURLToPath(new URL('./edit-fence.mjs', import.meta.url)), path.join(root, 'run')], {
    input: JSON.stringify({ cwd: path.join(root, 'run', 'shop'), tool_input: { file_path: file } })
  }).status === 0

  it('lets files in the run\'s folder through, and no others', () => {
    expect(passes(path.join(root, 'run', 'shop', 'new', 'a.js'))).toBe(true)
    expect(passes('a.js')).toBe(true)
    expect(passes(path.join(root, 'run-2', 'a.js'))).toBe(false)
    expect(passes('../../a.js')).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('follows a link out of it', () => {
    symlinkSync(root, path.join(root, 'run', 'shop', 'out'))
    expect(passes('out/a.js')).toBe(false)
  })
})
