import { spawn } from 'node:child_process'

// nvm and the like can take seconds to load on a busy machine.
const SHELL_TIMEOUT_MS = 10_000
// What a login shell alone gets once the interactive one has used up its time.
const FALLBACK_TIMEOUT_MS = 3_000
// For output still in the pipe once the shell is gone.
const DRAIN_MS = 200

const PATH_MARK = '__ANTUMI_PATH__'
const PRINT_PATH = `printf '${PATH_MARK}%s${PATH_MARK}' "$PATH"`

export type LoginShellOptions = { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number }

// What a shell printed to stdout, by the deadline at the latest.
export type ShellRun = (shell: string, args: string[], options?: LoginShellOptions) => Promise<string>

// Use a separate session so rc files cannot take over the terminal or keep the probe waiting.
export function runLoginShell(shell: string, args: string[], { cwd, env, timeoutMs = SHELL_TIMEOUT_MS }: LoginShellOptions = {}): Promise<string> {
  return new Promise((resolve) => {
    let stdout = ''
    let drain: NodeJS.Timeout | undefined
    const child = spawn(shell, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'], detached: true })
    const finish = () => {
      clearTimeout(timer)
      clearTimeout(drain)
      child.stdout.destroy()
      resolve(stdout)
    }
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL')
      } catch {
        // Already gone.
      }
      finish()
    }, timeoutMs)
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
    child.on('error', finish)
    child.on('close', finish)
    // Something an rc file left in the background may hold the pipe open long after.
    child.on('exit', () => { drain = setTimeout(finish, DRAIN_MS) })
  })
}

// A shell's rc files may print lines of their own, so the PATH comes between marks.
export function markedPath(stdout: string): string | null {
  const parts = stdout.split(PATH_MARK)
  return parts.length >= 3 ? parts[1] ?? null : null
}

// `interactive` is false when only a login shell alone answered, whose PATH lacks what ~/.zshrc
// or ~/.bashrc adds.
export type LoginShellPath = { path: string; interactive: boolean }

// Interactive, because nvm, bun and the like add themselves in ~/.zshrc or ~/.bashrc, which only
// such a shell reads; a login shell alone when that one fails or hangs. Null when neither answers.
export async function askLoginShellPath(shell: string, env?: NodeJS.ProcessEnv, run: ShellRun = runLoginShell): Promise<LoginShellPath | null> {
  const full = markedPath(await run(shell, ['-i', '-l', '-c', PRINT_PATH], { env }))
  if (full) return { path: full, interactive: true }
  const login = markedPath(await run(shell, ['-l', '-c', PRINT_PATH], { env, timeoutMs: FALLBACK_TIMEOUT_MS }))
  return login ? { path: login, interactive: false } : null
}
