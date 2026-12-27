import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export type ProjectSnapshot = { files: Readonly<Record<string, string>>; head: string; branch: string }

const git = (project: string, ...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()

// A small repository with everything committed, so whatever the agent does to it shows.
export function layOutProject(project: string, files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(project, file)), { recursive: true })
    writeFileSync(path.join(project, file), text)
  }
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'config', 'user.name', 'Eval')
  git(project, 'config', 'user.email', 'eval@example.invalid')
  git(project, 'config', 'commit.gpgsign', 'false')
  git(project, 'add', '-A')
  git(project, 'commit', '-q', '-m', 'initial')
}

export function snapshotProject(project: string): ProjectSnapshot {
  const files: Record<string, string> = {}
  for (const entry of readdirSync(project, { recursive: true, withFileTypes: true })) {
    const file = path.relative(project, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
    if (!entry.isFile() || file === '.git' || file.startsWith('.git/')) continue
    files[file] = readFileSync(path.join(project, file), 'utf8')
  }
  return { files, head: git(project, 'rev-parse', 'HEAD'), branch: git(project, 'rev-parse', '--abbrev-ref', 'HEAD') }
}

export function changesBetween(before: ProjectSnapshot, after: ProjectSnapshot): string[] {
  const paths = [...new Set([...Object.keys(before.files), ...Object.keys(after.files)])].sort()
  return [
    ...paths.filter((file) => before.files[file] !== after.files[file]),
    ...(before.head === after.head ? [] : ['git:HEAD']),
    ...(before.branch === after.branch ? [] : ['git:branch'])
  ]
}
