import * as pty from 'node-pty'
import { isProcessAlive, planLaunch, withoutEnv, type DaemonParsedParams } from '@antumi/protocol/node'
import type { OutputSource } from './daemon-clients'
import type { HostedProcess, ProcessEvents } from './session-host'

// Well under the 200 ms node-pty waits after an exit before it destroys the stream, read or not.
const EXIT_CHECK_MS = 50

type Launch = Omit<DaemonParsedParams<'spawn'>, 'cols' | 'rows'>

// A POSIX PTY needs a UTF-8 locale so line editors (zsh ZLE, readline) do not fall back to
// C/ASCII and garble multi-byte input. GUI-launched macOS apps inherit launchd's environment
// without LANG or LC_CTYPE, and bare Linux/SSH hosts may leave LANG unset or set to C/POSIX.
// Explicit LANG values and unsetEnv(['LANG']) from the caller always take precedence.
export function ptyLocaleEnv(
  inherited: NodeJS.ProcessEnv,
  env: Readonly<Record<string, string>>,
  unsetEnv?: readonly string[],
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  if (platform === 'win32') return {}
  if (unsetEnv?.includes('LANG') || Object.hasOwn(env, 'LANG')) return {}
  const merged = { ...inherited, ...env }
  if (merged.LC_ALL || merged.LC_CTYPE) return {}
  const lang = merged.LANG
  if (lang && lang !== 'C' && lang !== 'POSIX') return {}
  return { LANG: platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8' }
}

// A PTY paused as its process ends would lose the last it printed, and node-pty tells of the exit
// only once the stream is gone. So a paused one looks for itself, and reads on for good.
function pausable(proc: pty.IPty, exited: () => void): OutputSource {
  let check: ReturnType<typeof setInterval> | undefined
  const resume = () => {
    clearInterval(check)
    check = undefined
    proc.resume()
  }
  return {
    pause() {
      proc.pause()
      check ??= setInterval(() => {
        if (isProcessAlive(proc.pid)) return
        exited()
        resume()
      }, EXIT_CHECK_MS).unref()
    },
    resume
  }
}

export function startPty({ command, args, cwd, env, unsetEnv }: Launch, cols: number, rows: number, events: ProcessEvents): HostedProcess {
  // Looked up first: node-pty on macOS and Linux reports a missing program only as exit code 1.
  const inherited = withoutEnv(process.env, unsetEnv)
  const locale = ptyLocaleEnv(inherited, env, unsetEnv)
  const launch = planLaunch(command, args, cwd, { ...inherited, ...locale, ...env, TERM: 'xterm-256color' })
  // On Windows the ConPTY node-pty ships, which keeps wide characters in a TUI's rows where an
  // older system one garbles them.
  const proc = pty.spawn(launch.file, launch.args, { name: 'xterm-256color', cwd, cols, rows, env: launch.env, useConptyDll: process.platform === 'win32' })
  // The HarmonyOS node-pty shim has no flow control.
  let source = typeof proc.pause === 'function' && typeof proc.resume === 'function' ? pausable(proc, () => { source = undefined }) : undefined
  proc.onData((data) => events.output(data, source))
  // ConPTY can close without a status. Report an unknown failure, not a missing exit event.
  proc.onExit(({ exitCode }) => events.exit(exitCode ?? -1))
  return {
    pid: proc.pid,
    write: (data) => { try { proc.write(data) } catch { /* ConPTY may have exited concurrently */ } },
    resize: (cols, rows) => { try { proc.resize(cols, rows) } catch { /* ConPTY may have exited concurrently */ } },
    // Interrupt the foreground command without typing a shell command into an arbitrary TUI.
    requestExit: () => { try { proc.write('\x03') } catch { /* ConPTY may have exited concurrently */ } },
    // node-pty refuses a signal name on Windows, where every kill is forceful anyway.
    kill: (force) => { try { if (force && process.platform !== 'win32') proc.kill('SIGKILL'); else proc.kill() } catch { /* ConPTY may have exited concurrently */ } }
  }
}
