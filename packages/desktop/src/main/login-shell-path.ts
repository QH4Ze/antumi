import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { AGENT_KINDS, agentDescriptor } from '@antumi/protocol'
import { askLoginShellPath, runLoginShell, type ShellRun } from '@antumi/protocol/node'

// A GUI app inherits launchd's PATH, which has no homebrew or ~/.local: the agents and the
// user's shell live there, so ask the login shell once and pass the result down. `note` hears of
// an answer that may lack directories, which otherwise shows only as agents not found.
export async function loginShellPath(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, run: ShellRun = runLoginShell, home = homedir(), note: (line: string) => void = () => {}): Promise<string> {
  if (platform === 'win32') {
    const parts = (env.PATH ?? '').split(';').filter(Boolean)
    const local = env.LOCALAPPDATA
    const installed = local ? AGENT_KINDS.flatMap((kind) => agentDescriptor(kind).windowsPathDirs ?? []).map((dir) => win32.join(local, dir)) : []
    for (const dir of installed) {
      if (!parts.some((part) => part.toLowerCase() === dir.toLowerCase())) parts.push(dir)
    }
    return parts.join(';')
  }
  const shell = env.SHELL || (platform === 'linux' ? '/bin/sh' : '/bin/zsh')
  const found = await askLoginShellPath(shell, undefined, run)
  if (!found?.interactive) note(`${shell} did not give its interactive PATH; using ${found ? "a login shell's, without what its rc file adds" : "the app's own"}`)
  const parts = (found?.path ?? env.PATH ?? '').split(':').filter(Boolean)
  // Where CLIs land that a Finder-launched app's minimal PATH misses.
  for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', posix.join(home, '.local/bin')]) {
    if (!parts.includes(dir)) parts.push(dir)
  }
  return parts.join(':')
}
