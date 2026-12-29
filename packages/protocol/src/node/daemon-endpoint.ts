import { execFile } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { promisify } from 'node:util'
import { z } from 'zod'
import { antumiPaths } from './paths'
import { writePrivateJson } from './private-file'

const execFileAsync = promisify(execFile)

export const DaemonEndpoint = z.object({
  token: z.string().min(1),
  pid: z.number().int().positive(),
  socket: z.string().min(1).optional(),
  protocolVersion: z.number().int().positive().optional()
})
export type DaemonEndpoint = z.infer<typeof DaemonEndpoint>

let cachedWindowsSid: Promise<string | null> | null = null

export function parseWhoamiSid(output: string): string | null {
  const match = /"(S-\d+(?:-\d+)+)"/.exec(output) ?? /(S-\d+(?:-\d+)+)/.exec(output)
  return match?.[1] ?? null
}

async function currentWindowsSid(): Promise<string | null> {
  if (process.platform !== 'win32') return null
  cachedWindowsSid ??= execFileAsync('whoami', ['/user', '/fo', 'csv', '/nh'], { windowsHide: true })
    .then(({ stdout }) => parseWhoamiSid(stdout))
    .catch(() => null)
  return cachedWindowsSid
}

// On Windows, mode 0o600/0o700 is ignored by NTFS; strip inherited ACEs and grant Full Control
// only to the current user's SID so other local accounts cannot read daemon.json.
export async function restrictWindowsPathToCurrentUser(targetPath: string): Promise<boolean> {
  if (process.platform !== 'win32') return true
  const sid = await currentWindowsSid()
  if (!sid) return false
  try {
    await execFileAsync('icacls', [targetPath, '/inheritance:r', '/grant:r', `*${sid}:(F)`], { windowsHide: true })
    return true
  } catch {
    return false
  }
}

export async function readDaemonEndpointFile(file: string): Promise<DaemonEndpoint | null> {
  try {
    const text = await readFile(file, 'utf8')
    const parsed = DaemonEndpoint.safeParse(JSON.parse(text))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function readDaemonEndpoint(home?: string): Promise<DaemonEndpoint | null> {
  return readDaemonEndpointFile(antumiPaths(home).daemonEndpoint)
}

export async function writeDaemonEndpoint(endpoint: DaemonEndpoint, home?: string): Promise<void> {
  const file = antumiPaths(home).daemonEndpoint
  await writePrivateJson(file, endpoint)
  await restrictWindowsPathToCurrentUser(file)
}

export async function removeDaemonEndpoint(pid: number, home?: string): Promise<void> {
  const current = await readDaemonEndpoint(home)
  if (current?.pid === pid) {
    await rm(antumiPaths(home).daemonEndpoint, { force: true })
  }
}
