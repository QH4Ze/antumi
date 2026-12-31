import { execFile } from 'node:child_process'
import { createDecipheriv } from 'node:crypto'
import { access, readdir, readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import type { AccountAuthCommand } from '../../agent-command'

// Doubao CLI stores its PC login session under doubao-cli-pc-login (`%LOCALAPPDATA%\doubao_cli` on
// Windows, `${XDG_DATA_HOME:-~/.local/share}/doubao_cli` on Linux): `device` and `<user_id>/session`
// use fixed JSON additional entropy. Windows containers are `DCSW1` + DPAPI ciphertext; Linux
// containers are `DCSL2` + AES-256-GCM, with 32-byte local keys beside the login folder in `keys/`.
// Antumi reads these files strictly read-only and keeps decrypted cookies in memory alone.

const CLI_AID = '1072024'
const DCSW1_PREFIX = Buffer.from('DCSW1', 'ascii')
const DCSL2_PREFIX = Buffer.from('DCSL2', 'ascii')
const DCSL2_NONCE_BYTES = 12
const DCSL2_TAG_BYTES = 16
// Well above what sign-ins leave behind: a key past the limit would never be tried.
const MAX_LOCAL_KEY_FILES = 256
const DPAPI_TIMEOUT_MS = 10_000
const DPAPI_MAX_BUFFER = 2 * 1024 * 1024

const AccountMeta = z.looseObject({
  user_id: z.union([z.string(), z.number()]).transform((value) => String(value).trim()).optional()
})

export type DoubaoCliSession = {
  userId: string
  deviceId: string
  cookies: Record<string, string>
  cookieHeader: string
  // Stable per login session (changes when the user signs in again), used to track status cache.
  sessionToken: string
}

export type DoubaoAuthDeps = {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  home?: string
  loginRoot?: string
  keysRoot?: string
  unprotect?: (cipher: Buffer, entropy: string) => Promise<Buffer>
}

export function doubaoCliLoginRoot(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string {
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local')
    return path.win32.join(base, 'doubao_cli', 'doubao-cli-pc-login')
  }
  if (platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'doubao_cli', 'doubao-cli-pc-login')
  }
  const base = env.XDG_DATA_HOME || path.join(home, '.local', 'share')
  return path.join(base, 'doubao_cli', 'doubao-cli-pc-login')
}

export function deviceEntropy(aid = CLI_AID): string {
  return JSON.stringify({
    aid,
    environment: 'production',
    format: 1,
    product: 'doubao-cli',
    purpose: 'cli-device-identity',
    scope: 'doubao-cli-pc-login'
  })
}

export function sessionEntropy(deviceId: string, userId: string, aid = CLI_AID): string {
  return JSON.stringify({
    aid,
    did: deviceId,
    environment: 'production',
    format: 1,
    iid: '',
    product: 'doubao-cli',
    scope: 'doubao-cli-pc-login',
    user_id: userId
  })
}

export function unprotectDcsw1(raw: Buffer, entropy: string, unprotect: (cipher: Buffer, entropy: string) => Promise<Buffer>): Promise<Buffer> {
  if (raw.length <= DCSW1_PREFIX.length || !raw.subarray(0, DCSW1_PREFIX.length).equals(DCSW1_PREFIX)) {
    return Promise.reject(new Error('Invalid Doubao CLI credential container'))
  }
  return unprotect(raw.subarray(DCSW1_PREFIX.length), entropy)
}

// Linux `DCSL2` container: magic (5B) || nonce (12B) || ciphertext || tag (16B), AAD = entropy JSON.
// A container does not name its key file, so authenticated decryption tries the local keys.
export function unprotectDcsl2(raw: Buffer, entropy: string, keys: readonly Buffer[]): Buffer {
  const minLength = DCSL2_PREFIX.length + DCSL2_NONCE_BYTES + DCSL2_TAG_BYTES
  if (raw.length < minLength || !raw.subarray(0, DCSL2_PREFIX.length).equals(DCSL2_PREFIX)) {
    throw new Error('Invalid Doubao CLI Linux credential container')
  }
  const nonce = raw.subarray(DCSL2_PREFIX.length, DCSL2_PREFIX.length + DCSL2_NONCE_BYTES)
  const cipher = raw.subarray(DCSL2_PREFIX.length + DCSL2_NONCE_BYTES, raw.length - DCSL2_TAG_BYTES)
  const tag = raw.subarray(raw.length - DCSL2_TAG_BYTES)
  const aad = Buffer.from(entropy, 'utf8')
  for (const key of keys) {
    if (key.length !== 32) continue
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, nonce)
      decipher.setAAD(aad)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(cipher), decipher.final()])
    } catch {
      // This key did not seal the container; try the next one.
    }
  }
  throw new Error('Doubao CLI Linux credential decryption failed')
}

async function readLocalKeys(keysRoot: string): Promise<Buffer[]> {
  const entries = await readdir(keysRoot).catch(() => [] as string[])
  const names = entries.filter((name) => /^[0-9a-f]{64}\.key$/i.test(name)).sort().slice(0, MAX_LOCAL_KEY_FILES)
  const loaded = await Promise.all(names.map((name) => readFile(path.join(keysRoot, name)).catch(() => null)))
  const keys: Buffer[] = []
  for (const key of loaded) {
    if (key !== null && key.length === 32) keys.push(key)
  }
  return keys
}

// Decrypted `device` payload layout: u32 totalLen, u32 fieldCount, followed by 4-byte aligned
// length-prefixed ASCII fields; the first field is the CLI device id (`did`).
export function parseDeviceId(plain: Buffer): string {
  let offset = 8
  const items: string[] = []
  while (offset + 4 <= plain.length && items.length < 4) {
    const len = plain.readUInt32LE(offset)
    offset += 4
    if (len === 0 || len > 128 || offset + len > plain.length) break
    items.push(plain.subarray(offset, offset + len).toString('ascii'))
    offset += (len + 3) & ~3
  }
  const deviceId = items[0]?.trim() ?? ''
  if (!deviceId) throw new Error('Unable to parse Doubao CLI device id')
  return deviceId
}

function isPrintableAscii(buf: Buffer): boolean {
  for (let i = 0; i < buf.length; i++) {
    const code = buf[i]!
    if (code < 32 || code >= 127) return false
  }
  return true
}

// Decrypted `session` payload contains 4-byte aligned (name, value, domain) records.
export function parseCookieJar(plain: Buffer): Record<string, string> {
  const cookies: Record<string, string> = {}
  let i = 0
  const n = plain.length
  while (i + 4 <= n) {
    const nameLen = plain.readUInt32LE(i)
    if (nameLen >= 1 && nameLen <= 40 && i + 4 + nameLen <= n) {
      const nameBuf = plain.subarray(i + 4, i + 4 + nameLen)
      const name = nameBuf.toString('ascii')
      if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name)) {
        const j = i + 4 + ((nameLen + 3) & ~3)
        if (j + 4 <= n) {
          const valLen = plain.readUInt32LE(j)
          if (valLen <= 4096 && j + 4 + valLen <= n) {
            const valBuf = plain.subarray(j + 4, j + 4 + valLen)
            if (valLen === 0 || isPrintableAscii(valBuf)) {
              const k = j + 4 + ((valLen + 3) & ~3)
              if (k + 4 <= n) {
                const domLen = plain.readUInt32LE(k)
                if (domLen >= 1 && domLen <= 64 && k + 4 + domLen <= n) {
                  const domBuf = plain.subarray(k + 4, k + 4 + domLen)
                  if (domBuf.includes(46) && isPrintableAscii(domBuf)) {
                    if (!(name in cookies)) cookies[name] = valBuf.toString('ascii')
                    i = k + 4 + ((domLen + 3) & ~3)
                    continue
                  }
                }
              }
            }
          }
        }
      }
    }
    i += 1
  }
  return cookies
}

const DPAPI_PS_SCRIPT = [
  'Add-Type -AssemblyName System.Security',
  '$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json',
  '$cipher = [Convert]::FromBase64String($payload.c)',
  '$entropy = [System.Text.Encoding]::UTF8.GetBytes($payload.e)',
  '$plain = [System.Security.Cryptography.ProtectedData]::Unprotect($cipher, $entropy, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
  '[Console]::Out.Write([Convert]::ToBase64String($plain))'
].join('; ')

function windowsPowerShell(env: NodeJS.ProcessEnv = process.env): string {
  const root = env.SystemRoot || env.SYSTEMROOT
  return root ? path.win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe'
}

// Runs .NET ProtectedData::Unprotect in a short-lived PowerShell child with ciphertext and entropy
// passed over stdin (never argv) so core stays free of native modules and Python.
export function dpapiUnprotectWindows(cipher: Buffer, entropy: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      windowsPowerShell(),
      ['-NoProfile', '-NonInteractive', '-Command', DPAPI_PS_SCRIPT],
      { encoding: 'utf8', windowsHide: true, timeout: DPAPI_TIMEOUT_MS, maxBuffer: DPAPI_MAX_BUFFER },
      (error, stdout) => {
        if (error) {
          reject(new Error('Windows DPAPI decryption failed'))
          return
        }
        const trimmed = stdout.trim()
        if (!trimmed) {
          reject(new Error('Windows DPAPI returned empty output'))
          return
        }
        resolve(Buffer.from(trimmed, 'base64'))
      }
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify({ c: cipher.toString('base64'), e: entropy }))
  })
}

async function fileExists(target: string): Promise<boolean> {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

export async function resolveActiveDoubaoUserId(loginRoot: string): Promise<string | null> {
  const rawAccount = await readFile(path.join(loginRoot, 'account'), 'utf8').catch(() => null)
  if (rawAccount !== null) {
    try {
      const parsed = AccountMeta.safeParse(JSON.parse(rawAccount))
      const uid = parsed.success ? parsed.data.user_id : undefined
      if (uid && /^\d+$/.test(uid) && await fileExists(path.join(loginRoot, uid, 'session'))) {
        return uid
      }
    } catch {
      // Fall through to directory scan when account metadata is malformed.
    }
  }
  const entries = await readdir(loginRoot, { withFileTypes: true }).catch(() => [])
  const candidates: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue
    if (await fileExists(path.join(loginRoot, entry.name, 'session'))) candidates.push(entry.name)
  }
  return candidates.length === 1 ? candidates[0]! : null
}

// Fast, non-decrypting sign-in presence check for environment checks and the Accounts page.
export async function hasDoubaoCredentials(deps: Pick<DoubaoAuthDeps, 'platform' | 'env' | 'home' | 'loginRoot'> = {}): Promise<boolean | null> {
  const platform = deps.platform ?? process.platform
  const root = deps.loginRoot ?? doubaoCliLoginRoot(deps.env, platform, deps.home)
  const uid = await resolveActiveDoubaoUserId(root)
  if (uid) return true
  // On macOS, Doubao CLI may keep credentials outside this folder; return null rather than falsely claiming signed out.
  return platform === 'win32' || platform === 'linux' ? false : null
}

export async function doubaoLoginCommand(): Promise<AccountAuthCommand> {
  return { command: 'doubao', args: ['login'], env: { DOUBAO_CLI_NO_UPDATE_CHECK: '1' } }
}

type SessionCacheEntry = {
  root: string
  userId: string
  deviceKey: string
  sessionKey: string
  session: DoubaoCliSession
}

// Usage and check-in status poll every so often: decrypt again only when the CLI rewrote device or session.
type Unprotect = (cipher: Buffer, entropy: string) => Promise<Buffer>
const sessionCaches = new WeakMap<Unprotect, SessionCacheEntry>()
// Linux decryption needs no PowerShell callback; a sentinel shares the same mtime/size cache map.
const linuxCacheKey: Unprotect = async (cipher) => cipher

function fileKey(info: { mtimeMs: number; size: number }): string {
  return `${info.mtimeMs}:${info.size}`
}

export async function readDoubaoCliSession(deps: DoubaoAuthDeps = {}): Promise<DoubaoCliSession | 'unsupported-sign-in' | null> {
  const platform = deps.platform ?? process.platform
  if (platform !== 'win32' && platform !== 'linux') return 'unsupported-sign-in'
  const root = deps.loginRoot ?? doubaoCliLoginRoot(deps.env, platform, deps.home)
  const userId = await resolveActiveDoubaoUserId(root)
  if (!userId) return null
  const devicePath = path.join(root, 'device')
  const sessionPath = path.join(root, userId, 'session')
  const [deviceStat, sessionStat] = await Promise.all([stat(devicePath).catch(() => null), stat(sessionPath).catch(() => null)])
  if (!deviceStat || !sessionStat) return null
  const deviceKey = fileKey(deviceStat)
  const sessionKey = fileKey(sessionStat)
  const unprotect = deps.unprotect ?? dpapiUnprotectWindows
  const cacheSlot = platform === 'linux' ? linuxCacheKey : unprotect
  const cached = sessionCaches.get(cacheSlot)
  if (cached && cached.root === root && cached.userId === userId && cached.deviceKey === deviceKey && cached.sessionKey === sessionKey) {
    return cached.session
  }
  const [deviceRaw, sessionRaw] = await Promise.all([readFile(devicePath).catch(() => null), readFile(sessionPath).catch(() => null)])
  if (!deviceRaw || !sessionRaw) return null
  let devicePlain: Buffer
  let sessionPlain: Buffer
  if (platform === 'linux') {
    const keys = await readLocalKeys(deps.keysRoot ?? path.join(path.dirname(root), 'keys'))
    devicePlain = unprotectDcsl2(deviceRaw, deviceEntropy(), keys)
    sessionPlain = unprotectDcsl2(sessionRaw, sessionEntropy(parseDeviceId(devicePlain), userId), keys)
  } else {
    devicePlain = await unprotectDcsw1(deviceRaw, deviceEntropy(), unprotect)
    sessionPlain = await unprotectDcsw1(sessionRaw, sessionEntropy(parseDeviceId(devicePlain), userId), unprotect)
  }
  const deviceId = parseDeviceId(devicePlain)
  const cookies = parseCookieJar(sessionPlain)
  const sessionToken = cookies.sessionid || cookies.sessionid_ss || ''
  if (!sessionToken) return null
  const cookieHeader = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
  const session: DoubaoCliSession = { userId, deviceId, cookies, cookieHeader, sessionToken }
  sessionCaches.set(cacheSlot, { root, userId, deviceKey, sessionKey, session })
  return session
}
