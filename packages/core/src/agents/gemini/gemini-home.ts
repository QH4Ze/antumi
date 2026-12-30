import os from 'node:os'
import path from 'node:path'

// Apart from gemini-cli.ts, so that what only needs the path does not load the adapter's code: every
// conversation's MCP helper reaches it (mcp-main.ts).
export function geminiHome(env = process.env, home = os.homedir()): string {
  return path.join(env.GEMINI_CLI_HOME || home, '.gemini')
}
