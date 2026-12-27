import { access, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { GitCommit, ChangedFile, FileDiff } from '@antumi/protocol'
import { git, gitOrNull } from './git-changes'
import { Rejection } from './rejection'
import { execFileAsync } from './hidden-exec'
import { gitMissing } from './git-workspaces'

export const GIT_MISSING_DETAIL = '没有找到 Git，请先安装 Git。'

export type GitLayout = {
  topLevel: string
  gitDir: string
  commonDir: string
}

export type ResolvedGitLayout = {
  topLevel: string | null
  gitDir: string | null
  commonDir: string | null
  // True when git itself confirmed the layout (or the path is plainly outside any repository).
  verified: boolean
}

export type GitOperationState = {
  operation: 'merge' | 'other' | null
  rebase: boolean
  picking: 'cherry-pick' | 'revert' | undefined
}

function hasGitDiscoveryEnv(): boolean {
  return Boolean(process.env.GIT_DIR || process.env.GIT_WORK_TREE || process.env.GIT_COMMON_DIR)
}

async function isValidHead(file: string): Promise<boolean> {
  const head = await readFile(file, 'utf8').catch(() => '')
  return /^ref:[ \t]+refs\//.test(head) || /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(head.trim())
}

// Resolves a repository's shared directory from a plain .git directory or linked worktree's
// commondir file; undefined leaves unusual or damaged layouts to git.
async function commonDirOf(resolvedGitDir: string): Promise<string | undefined> {
  try {
    const pointer = (await readFile(path.join(resolvedGitDir, 'commondir'), 'utf8')).trim()
    if (!pointer) return undefined
    const resolved = path.resolve(resolvedGitDir, pointer)
    if (!await exists(path.join(resolved, 'objects')) || !await exists(path.join(resolved, 'refs'))) return undefined
    return await realpath(resolved).catch(() => undefined)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) return undefined
    return await exists(path.join(resolvedGitDir, 'objects')) && await exists(path.join(resolvedGitDir, 'refs'))
      ? resolvedGitDir
      : undefined
  }
}

// The checkout, gitdir and common gitdir read from the files git itself would find, without
// starting git: status refreshes and panels resolve many paths at once. null means outside any
// repository; undefined leaves bare repos, folders inside .git, broken pointers and GIT_*
// environment overrides to git.
async function resolvePlainLayout(real: string): Promise<GitLayout | null | undefined> {
  if (hasGitDiscoveryEnv()) return undefined
  for (let dir = real; ; dir = path.dirname(dir)) {
    if (path.basename(dir) === '.git' || (await exists(path.join(dir, 'HEAD')) && await exists(path.join(dir, 'objects')))) return undefined
    const dotGit = path.join(dir, '.git')
    const entry = await stat(dotGit).catch(() => null)
    if (entry?.isDirectory()) {
      if (!await isValidHead(path.join(dotGit, 'HEAD'))) return undefined
      const resolvedGitDir = await realpath(dotGit).catch(() => null)
      if (!resolvedGitDir) return undefined
      const commonDir = await commonDirOf(resolvedGitDir)
      return commonDir ? { topLevel: dir, gitDir: resolvedGitDir, commonDir } : undefined
    }
    if (entry?.isFile()) {
      const pointer = /^gitdir: ([^\r\n]+)/.exec(await readFile(dotGit, 'utf8').catch(() => ''))?.[1]?.trim()
      if (!pointer) return undefined
      const rawGitDir = path.resolve(dir, pointer)
      if (!await isValidHead(path.join(rawGitDir, 'HEAD'))) return undefined
      const resolvedGitDir = await realpath(rawGitDir).catch(() => null)
      if (!resolvedGitDir) return undefined
      const commonDir = await commonDirOf(resolvedGitDir)
      return commonDir ? { topLevel: dir, gitDir: resolvedGitDir, commonDir } : undefined
    }
    if (entry) return undefined
    if (path.dirname(dir) === dir) return null
  }
}

export async function gitLayout(dir: string): Promise<GitLayout | null | undefined> {
  const real = await realpath(dir).catch(() => null)
  if (!real) return null
  return resolvePlainLayout(real)
}

// Resolves topLevel, gitDir and commonDir in one pass, falling back to git once when the layout
// is not plain.
export async function resolveGitLayout(dir: string): Promise<ResolvedGitLayout> {
  const layout = await gitLayout(dir)
  if (layout) return { ...layout, verified: false }
  if (layout === null) return { topLevel: null, gitDir: null, commonDir: null, verified: true }
  const base = await realpath(dir).catch(() => dir)
  const [common, foundDir, top] = await Promise.all([
    gitOrNull(dir, ['rev-parse', '--git-common-dir']),
    gitOrNull(dir, ['rev-parse', '--git-dir']),
    gitOrNull(dir, ['rev-parse', '--show-toplevel'])
  ])
  const [commonDir, topLevel] = await Promise.all([
    common ? realpath(path.resolve(base, common)).catch(() => null) : null,
    top ? realpath(top.trim()).catch(() => null) : null
  ])
  return {
    topLevel,
    gitDir: foundDir ? path.resolve(base, foundDir) : null,
    commonDir,
    verified: true
  }
}

export async function repositoryKey(dir: string): Promise<string | null> {
  const layout = await gitLayout(dir)
  if (layout !== undefined) return layout?.commonDir ?? null
  const common = await gitOrNull(dir, ['rev-parse', '--git-common-dir'])
  if (!common) return null
  const base = await realpath(dir).catch(() => dir)
  return realpath(path.resolve(base, common)).catch(() => null)
}

// One working tree of a repository: its own HEAD, branch and index, which another worktree's agent
// does not touch.
export async function checkoutKey(dir: string): Promise<string | null> {
  const layout = await gitLayout(dir)
  if (layout !== undefined) return layout?.topLevel ?? null
  const top = await gitOrNull(dir, ['rev-parse', '--show-toplevel'])
  return top ? realpath(top.trim()).catch(() => null) : null
}

// The checkout's own .git directory (per-worktree in linked worktrees), where operation markers
// (MERGE_HEAD, rebase-merge, CHERRY_PICK_HEAD, etc.) live.
export async function gitDir(dir: string): Promise<string | null> {
  const layout = await gitLayout(dir)
  if (layout !== undefined) return layout?.gitDir ?? null
  const found = await gitOrNull(dir, ['rev-parse', '--git-dir'])
  if (!found) return null
  const base = await realpath(dir).catch(() => dir)
  return path.resolve(base, found)
}

const exists = (file: string) => access(file).then(() => true, () => false)

// Each distinct path resolved once and all together: hundreds of conversations name the same few projects.
export async function checkoutKeys(paths: Iterable<string>): Promise<Map<string, string | null>> {
  const unique = [...new Set(paths)]
  const keys = await Promise.all(unique.map(checkoutKey))
  return new Map(unique.map((dir, index) => [dir, keys[index] ?? null]))
}

export async function writeGit(dir: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', dir, ...args], {
      timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
      // Git's editor.c treats ':' as a no-op on every platform: no shell or 'true' on PATH.
      // Override inherited editors and config (including VISUAL/EDITOR) for non-interactive writes.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_MERGE_AUTOEDIT: 'no', GIT_EDITOR: ':', GIT_SEQUENCE_EDITOR: ':' }
    })
    return stdout.trim()
  } catch (error) {
    if (gitMissing(error)) throw new Rejection('git-operation-failed', GIT_MISSING_DETAIL)
    const message = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : String(error)
    throw new Rejection('git-operation-failed', message || 'Git 操作失败或超时，请刷新检查仓库状态。')
  }
}

export async function commitRef(dir: string, ref: string): Promise<string> {
  if (!(ref === 'HEAD' || /^refs\/(heads|remotes|tags)\/[^\s]+$/.test(ref) || /^[0-9a-f]{40,64}$/.test(ref))) {
    throw new Rejection('branch-not-found', '无效的 Git 引用。')
  }
  const sha = await gitOrNull(dir, ['rev-parse', '--verify', `${ref}^{commit}`])
  if (!sha) throw new Rejection('branch-not-found', '引用已不存在，请刷新分支列表。')
  return sha
}

export async function existingGitMarkers(dir: string, names: readonly string[], resolvedGitDir?: string | null): Promise<Set<string>> {
  const root = resolvedGitDir !== undefined ? resolvedGitDir : await gitDir(dir)
  if (!root) return new Set()
  const found = await Promise.all(names.map(async (name) => await exists(path.join(root, name)) ? name : null))
  return new Set(found.filter((name): name is string => name !== null))
}

// Reads all in-progress operation markers in one filesystem pass against gitDir,
// avoiding sequential `git rev-parse --git-path` subprocesses on every status refresh.
export async function gitOperationState(dir: string, resolvedGitDir?: string | null): Promise<GitOperationState> {
  const markers = await existingGitMarkers(
    dir,
    ['MERGE_HEAD', 'rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'],
    resolvedGitDir
  )
  const rebase = markers.has('rebase-merge') || markers.has('rebase-apply')
  const operation = markers.has('MERGE_HEAD') ? 'merge' : markers.size > 0 ? 'other' : null
  return {
    operation,
    rebase: operation === 'other' && rebase,
    picking: operation === 'other' ? (markers.has('CHERRY_PICK_HEAD') ? 'cherry-pick' : markers.has('REVERT_HEAD') ? 'revert' : undefined) : undefined
  }
}

export async function gitOperation(dir: string): Promise<'merge' | 'other' | null> {
  return (await gitOperationState(dir)).operation
}

// Which of the picking operations stopped part way, carried on and aborted by its own command.
export async function picking(dir: string): Promise<'cherry-pick' | 'revert' | undefined> {
  const markers = await existingGitMarkers(dir, ['CHERRY_PICK_HEAD', 'REVERT_HEAD'])
  return markers.has('CHERRY_PICK_HEAD') ? 'cherry-pick' : markers.has('REVERT_HEAD') ? 'revert' : undefined
}

export async function conflictFiles(dir: string): Promise<string[]> {
  const output = await git(dir, ['ls-files', '--unmerged', '-z'])
  return [...new Set(output.split('\0').filter(Boolean).map((entry) => entry.slice(entry.indexOf('\t') + 1)))]
}

export async function logCommits(dir: string, revisions: string[], offset = 0): Promise<GitCommit[]> {
  const args = ['log', '--topo-order', '--no-show-signature', '--no-color', '--format=%H%x00%P%x00%s%x00%an%x00%aI%x00%D%x00', `--skip=${offset}`, '--max-count=101']
  const output = await git(dir, [...args, ...revisions, '--'])
  return parseLog(output)
}

export function parseLog(output: string): GitCommit[] {
  const fields = output.split('\0')
  const commits: GitCommit[] = []
  for (let i = 0; i + 5 < fields.length; i += 6) {
    const sha = fields[i]?.trim() ?? ''
    if (!sha) continue
    commits.push({ sha, parents: (fields[i + 1] ?? '').split(' ').filter(Boolean), subject: fields[i + 2] ?? '', author: fields[i + 3] ?? '', date: fields[i + 4] ?? '', refs: (fields[i + 5] ?? '').split(', ').filter(Boolean) })
  }
  return commits
}

export async function filesBetween(dir: string, base: string | null, sha: string): Promise<ChangedFile[]> {
  const args = base ? ['diff', base, sha] : ['diff-tree', '--root', '--no-commit-id', '-r', sha]
  const [names, stats] = await Promise.all([
    git(dir, [...args, '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', '--']),
    git(dir, [...args, '--no-ext-diff', '--no-textconv', '-M', '--numstat', '-z', '--'])
  ])
  const counts = new Map<string, { additions: number | null; deletions: number | null }>()
  const tokens = stats.split('\0')
  for (let i = 0; i < tokens.length; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(tokens[i] ?? '')
    if (!match) continue
    const file = match[3] || tokens[(i += 2)] || ''
    counts.set(file, { additions: match[1] === '-' ? null : Number(match[1]), deletions: match[2] === '-' ? null : Number(match[2]) })
  }
  const fields = names.split('\0')
  const files: ChangedFile[] = []
  for (let i = 0; i < fields.length - 1;) {
    const status = fields[i++] ?? ''
    const oldPath = status.startsWith('R') ? fields[i++] ?? null : null
    const file = fields[i++] ?? ''
    const kind = status.startsWith('R') ? 'renamed' : status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified'
    files.push({ path: file, oldPath, kind, ...counts.get(file) ?? { additions: null, deletions: null } })
  }
  return files
}

export async function committedDiff(dir: string, base: string | null, sha: string, file: string): Promise<FileDiff> {
  const entry = (await filesBetween(dir, base, sha)).find((entry) => entry.path === file)
  if (!entry) throw new Rejection('file-not-changed', '文件不在这次比较的改动中。')
  const args = base ? ['diff', base, sha] : ['diff-tree', '--root', '--no-commit-id', '-r', sha]
  const diff = await git(dir, [...args, '--no-ext-diff', '--no-textconv', '-M', '-p', '--', ...(entry.oldPath ? [entry.oldPath] : []), entry.path])
  return { diff: diff.slice(0, 256 * 1024), truncated: diff.length > 256 * 1024 }
}
