import os from 'node:os'
import path from 'node:path'

// Kiro CLI V3 reads KIRO_HOME for sessions, settings, skills, and logs (~/.kiro by default).
// Apart from kiro-cli.ts for the reason gemini-home.ts gives.
export function kiroHome(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string {
  const configured = env.KIRO_HOME?.trim()
  return configured || path.join(home, '.kiro')
}
