import { delimiter } from 'node:path'
import { askLoginShellPath, type LoginShellPath } from '@antumi/protocol/node'

// What launchd starts an app with. Asked with core's own PATH instead, nvm would keep the version
// already on it, and each ask would add the rc files' directories once more.
const BARE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

// The shell's order wins, as it does in the user's terminal, and what only core had stays behind
// it. A PATH read without the rc file only adds: put first, it would have a system node shadow nvm's.
export function mergedPath(current: string, asked: LoginShellPath): string {
  const order = asked.interactive ? [asked.path, current] : [current, asked.path]
  return [...new Set(order.flatMap((path) => path.split(delimiter)).filter(Boolean))].join(delimiter)
}

// core's PATH is the one its backend was started with, and quitting the app leaves the backend
// running: a directory added to the user's shell since is found only by asking the shell again.
export async function rereadLoginPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, ask = askLoginShellPath): Promise<string> {
  const current = env.PATH ?? ''
  if (platform === 'win32') return current
  const { ELECTRON_RUN_AS_NODE: _flag, ...own } = env
  const shell = env.SHELL || (platform === 'linux' ? '/bin/sh' : '/bin/zsh')
  const asked = await ask(shell, { ...own, PATH: BARE_PATH })
  if (!asked?.interactive) console.error(`[antumi-core] ${shell} did not give its interactive PATH; ${asked ? "only added a login shell's" : 'kept the PATH as it was'}`)
  return asked ? mergedPath(current, asked) : current
}
