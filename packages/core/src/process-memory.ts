import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TIMEOUT_MS = 5000

// What a process holds in memory, in bytes, as the system says; null when it does not.
export async function processMemory(pid: number): Promise<number | null> {
  try {
    const { stdout } = process.platform === 'win32'
      ? await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).WorkingSet64`], { timeout: TIMEOUT_MS, windowsHide: true })
      : await run('ps', ['-o', 'rss=', '-p', String(pid)], { timeout: TIMEOUT_MS })
    const value = Number(stdout.trim())
    if (!Number.isFinite(value) || value <= 0) return null
    return process.platform === 'win32' ? value : value * 1024
  } catch { return null }
}
