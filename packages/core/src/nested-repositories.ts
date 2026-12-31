import { readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { NestedRepositories } from '@antumi/protocol'
import { repositoryKey } from './git-repository'

const MAX_DEPTH = 2
const SKIPPED = new Set(['node_modules'])
const skipped = (name: string) => name.startsWith('.') || SKIPPED.has(name)

export type NestedLimits = { directories: number; repositories: number; ms: number }
const LIMITS: NestedLimits = { directories: 2_000, repositories: 200, ms: 3_000 }

// The home folder or one above it: looking inside reaches Documents, Downloads and the like, which
// macOS asks the user about, and is never one project's folder.
function holdsHome(folder: string, home: string): boolean {
  const relative = path.relative(folder, home)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

// After a truncated search, check just the named checkout. Both paths are real paths.
export async function isNestedRepository(folder: string, target: string): Promise<boolean> {
  const relative = path.relative(folder, target)
  const parts = relative.split(path.sep)
  if (!relative || path.isAbsolute(relative) || parts.length > MAX_DEPTH || parts.some(skipped) || holdsHome(folder, os.homedir())) return false
  let dir = folder
  for (const part of parts) {
    dir = path.join(dir, part)
    const marker = await stat(path.join(dir, '.git')).catch(() => null)
    if (marker) return dir === target && Boolean(await repositoryKey(dir))
  }
  return false
}

// The repositories in a folder that is in none itself, down to two levels, nearest first while
// looking and by name in the answer. A repository is not looked into, links are not followed, and
// one checked out several times here is given once, by its main checkout where that is here too.
export async function nestedRepositories(folder: string, { limits = LIMITS, home = os.homedir() }: { limits?: NestedLimits; home?: string } = {}): Promise<NestedRepositories> {
  if (holdsHome(folder, home)) return { repositories: [], truncated: false }
  const deadline = Date.now() + limits.ms
  const found = new Map<string, { path: string; main: boolean }>()
  const queue = [{ directory: folder, depth: 0 }]
  let seen = 0
  let truncated = false
  search: for (let next = queue.shift(); next; next = queue.shift()) {
    const { directory, depth } = next
    const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || skipped(entry.name)) continue
      if (seen >= limits.directories || found.size >= limits.repositories || Date.now() > deadline) {
        truncated = true
        break search
      }
      seen += 1
      const child = path.join(directory, entry.name)
      const marker = await stat(path.join(child, '.git')).catch(() => null)
      if (marker) {
        const key = await repositoryKey(child)
        if (!key) continue
        // A linked worktree's .git is a file.
        const main = marker.isDirectory()
        const known = found.get(key)
        if (!known || (main && !known.main)) found.set(key, { path: child, main })
      } else if (depth + 1 < MAX_DEPTH) queue.push({ directory: child, depth: depth + 1 })
    }
  }
  const repositories = [...found.values()]
    .map((entry) => ({ path: entry.path, name: path.relative(folder, entry.path).split(path.sep).join('/') }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { repositories, truncated }
}
