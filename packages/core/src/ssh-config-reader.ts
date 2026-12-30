import { readdir, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { SshHostEntry } from '@antumi/protocol'
import { validSshDestination } from '@antumi/protocol/node'

const WILDCARD = /[*?!]/

type MutableHost = {
  host: string
  hostname?: string
  user?: string
  port?: number
}

function splitTokens(line: string): string[] {
  const cleaned = line.replace(/#.*$/, '').trim()
  if (!cleaned) return []
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!
    if (quote) {
      if (ch === quote) quote = null
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s|=/.test(ch)) {
      if (current) { tokens.push(current); current = '' }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

const MAX_INCLUDE_FILES = 64

function globToRegex(glob: string): RegExp {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
  return new RegExp(`^${escaped}$`)
}

async function resolveIncludes(pattern: string, sshDir: string): Promise<string[]> {
  const expanded = pattern.startsWith('~/') ? path.join(os.homedir(), pattern.slice(2)) : pattern
  const resolved = path.isAbsolute(expanded) ? expanded : path.join(sshDir, expanded)
  if (!WILDCARD.test(pattern)) return [resolved]
  const dir = path.dirname(resolved)
  const base = path.basename(resolved)
  if (WILDCARD.test(dir) || base.includes('!')) return []
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const matcher = globToRegex(base)
  return entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && matcher.test(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, MAX_INCLUDE_FILES)
}

async function parseFile(file: string, sshDir: string, seen: Set<string>, out: Map<string, MutableHost>, depth: number): Promise<void> {
  const resolved = path.resolve(file)
  if (seen.has(resolved) || depth > 2) return
  seen.add(resolved)
  const raw = await readFile(resolved, 'utf8').catch(() => null)
  if (!raw) return
  let active: MutableHost[] = []
  for (const line of raw.split(/\r?\n/)) {
    const tokens = splitTokens(line)
    if (tokens.length < 2) continue
    const key = tokens[0]!.toLowerCase()
    const rest = tokens.slice(1)
    if (key === 'include') {
      for (const pattern of rest) {
        for (const included of await resolveIncludes(pattern, sshDir)) {
          await parseFile(included, sshDir, seen, out, depth + 1)
        }
      }
      continue
    }
    if (key === 'match') {
      active = []
      continue
    }
    if (key === 'host') {
      active = []
      for (const alias of rest) {
        if (WILDCARD.test(alias) || !validSshDestination(alias)) continue
        let entry = out.get(alias)
        if (!entry) {
          entry = { host: alias }
          out.set(alias, entry)
        }
        active.push(entry)
      }
      continue
    }
    const value = rest[0]!
    for (const entry of active) {
      if (key === 'hostname' && !entry.hostname) entry.hostname = value
      else if (key === 'user' && !entry.user) entry.user = value
      else if (key === 'port' && entry.port === undefined) {
        const port = Number(value)
        if (Number.isInteger(port) && port > 0 && port <= 65535) entry.port = port
      }
    }
  }
}

export async function readSshConfigHosts(configPath = path.join(os.homedir(), '.ssh', 'config')): Promise<SshHostEntry[]> {
  const out = new Map<string, MutableHost>()
  await parseFile(configPath, path.dirname(configPath), new Set(), out, 0)
  return [...out.values()].map((entry) => ({
    host: entry.host,
    source: 'ssh-config',
    ...(entry.hostname ? { hostname: entry.hostname } : {}),
    ...(entry.user ? { user: entry.user } : {}),
    ...(entry.port ? { port: entry.port } : {})
  }))
}
