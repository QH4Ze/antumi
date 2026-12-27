import { access, constants, mkdir, realpath, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { shortTaskId } from '@antumi/protocol'
import { readJsonIfExists, writePrivateJson } from '@antumi/protocol/node'
import { linkedWorktree } from './delegation-scope'
import { execFileAsync } from './hidden-exec'
import { Rejection } from './rejection'
import { gitTopLevel } from './workspace'

const Saved = z.object({ roots: z.array(z.string()).catch([]) }).catch({ roots: [] })

async function isDirectory(dir: string): Promise<boolean> {
  return stat(dir).then((found) => found.isDirectory(), () => false)
}

const inside = (dir: string, parent: string) => dir === parent || dir.startsWith(parent + path.sep)

// Under a folder the user picked, which may hold more, only what is named by a short id is Antumi's.
export const SHORT_ID = /^[0-9a-f]{8}$/i

// Whether Git ignores the directory at `relative` in `repo`. A pattern with a trailing slash
// matches the folder's contents, so the folder itself is asked for with a slash to match it too.
async function ignoredByGit(repo: string, relative: string): Promise<boolean> {
  const target = `${relative.split(path.sep).join('/').replace(/\/+$/, '')}/`
  try {
    await execFileAsync('git', ['--no-optional-locks', '-C', repo, 'check-ignore', '-q', '--', target], { timeout: 15_000 })
    return true
  } catch {
    return false
  }
}

// Where worktrees are laid out: a folder the user picked for the project (ChatSettings.
// projectWorktreeRoots), else the global pick (ChatSettings.worktreeRoot), else the default under
// Antumi's home. Every root anything was laid out under is remembered, so what was made before a
// change is still found, listed and cleaned where it is; nothing is ever moved.
export class WorktreeRoots {
  private readonly known: string[]
  private saving: Promise<void> = Promise.resolve()

  constructor(
    readonly defaultRoot: string,
    private readonly options: {
      picked?: () => string | null | undefined
      projectRoots?: () => Readonly<Record<string, string>>
      file?: string
      home?: string
    } = {}
  ) {
    this.known = [defaultRoot]
  }

  // A file it cannot read leaves only the default and the current pick, rather than keeping core from starting.
  async load(): Promise<void> {
    if (!this.options.file) return
    const saved = Saved.parse(await readJsonIfExists(this.options.file).catch((error: unknown) => {
      console.error('[antumi-core] unreadable worktree roots', error)
      return undefined
    }))
    for (const root of saved.roots) if (path.isAbsolute(root) && !this.known.includes(root)) this.known.push(root)
    await this.remember(this.current())
  }

  current(): string {
    return this.options.picked?.() ?? this.defaultRoot
  }

  // Every root to look in, the default first.
  all(): string[] {
    const current = this.current()
    const roots = [...this.known]
    if (!roots.includes(current)) roots.push(current)
    for (const root of Object.values(this.options.projectRoots?.() ?? {})) {
      if (root && !roots.includes(root)) roots.push(root)
    }
    return roots
  }

  // Strict roots hold nothing but what Antumi laid out by id; the default has always been read as a whole.
  strict(root: string): boolean {
    return root !== this.defaultRoot
  }

  // The known root `dir` was laid out under, by the path as given or as the root really is. A
  // picked root may hold the user's own folders too, the project itself among them.
  async rootOf(dir: string): Promise<string | null> {
    const target = path.resolve(dir)
    const matches: string[] = []
    for (const root of this.all()) {
      const real = await realpath(root).catch(() => root)
      const under = [root, real].find((each) => inside(target, each))
      if (under === undefined) continue
      const [first = ''] = path.relative(under, target).split(path.sep)
      if (!this.strict(root) || SHORT_ID.test(first)) matches.push(root)
    }
    return matches.sort((a, b) => b.length - a.length)[0] ?? null
  }

  // The root `id`'s worktrees go under: the one its recorded worktrees are in, else one already
  // holding its folder, else the project's own pick, else the global one, so a task or
  // conversation never ends up split across two. Of several `projects`, the first with a pick
  // counts. Refused when a picked root is not there, as when its disk is not mounted: making it
  // anew would lay worktrees out where the user never meant them.
  async forId(id: string, recorded: readonly (string | null | undefined)[] = [], ...projects: (string | undefined)[]): Promise<string> {
    let root: string | null = null
    for (const dir of recorded) {
      root = dir ? await this.rootOf(dir) : null
      if (root) break
    }
    if (!root) {
      for (const each of this.all()) {
        if (await isDirectory(path.join(each, shortTaskId(id)))) {
          root = each
          break
        }
      }
    }
    for (const project of projects) root ??= await this.projectRoot(project)
    root ??= this.current()
    // The default is made as a worktree is laid out, as it always was.
    if (root !== this.defaultRoot && !(await isDirectory(root)) && !(await this.madeInRepo(root, projects))) throw new Rejection('worktree-root-unavailable', `worktree 存放位置不可用，磁盘可能没有连接：${root}`)
    await this.remember(root)
    return root
  }

  // A root inside its project's repository goes with a `git clean -x`, and no disk can be missing
  // while the repository is there, so it is made anew.
  private async madeInRepo(root: string, projects: readonly (string | undefined)[]): Promise<boolean> {
    for (const project of projects) {
      const top = project ? await gitTopLevel(project) : null
      if (top && inside(root, top)) return mkdir(root, { recursive: true }).then(() => true, () => false)
    }
    return false
  }

  // The project's own root from ChatSettings.projectWorktreeRoots, matched by the project path as
  // given or as it really is.
  private async projectRoot(project: string | undefined): Promise<string | null> {
    if (!project) return null
    const entries = Object.entries(this.options.projectRoots?.() ?? {})
    if (entries.length === 0) return null
    const wanted = path.resolve(project)
    const direct = entries.find(([each]) => path.resolve(each) === wanted)
    if (direct?.[1]) return direct[1]
    const real = await realpath(wanted).catch(() => wanted)
    for (const [each, root] of entries) {
      if (!root) continue
      if (await realpath(each).catch(() => path.resolve(each)) === real) return root
    }
    return null
  }

  // A folder the user picks for new worktrees, made if missing: null when it is the default and
  // chosen globally. With `project`, a relative path is read from the project and a folder inside
  // that project's own repository is taken when Git ignores it.
  // Refused inside Antumi's home, where its own data is, and inside a git checkout (unless it is
  // ignored by the project's own repository), which would show every worktree as an untracked folder.
  async check(input: string, project?: string): Promise<string | null> {
    const expanded = input === '~' || /^~[\\/]/.test(input) ? path.join(os.homedir(), input.slice(1)) : input
    let root: string
    let projectTop: string | null = null
    if (project !== undefined) {
      if (!path.isAbsolute(project)) throw new Rejection('worktree-root-not-absolute', input)
      if (!(await isDirectory(project))) throw new Rejection('worktree-root-not-directory', project)
      const base = await realpath(project).catch(() => path.resolve(project))
      root = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(base, expanded)
      projectTop = await gitTopLevel(project)
    } else {
      if (!path.isAbsolute(expanded)) throw new Rejection('worktree-root-not-absolute', input)
      root = path.resolve(expanded)
    }
    let existing = root
    while (!(await stat(existing).then(() => true, () => false))) {
      const parent = path.dirname(existing)
      if (parent === existing) break
      existing = parent
    }
    const real = path.join(await realpath(existing).catch(() => existing), path.relative(existing, root))
    const realDefault = await realpath(this.defaultRoot).catch(() => this.defaultRoot)
    if (root === this.defaultRoot || real === realDefault) return project === undefined ? null : this.defaultRoot
    const home = this.options.home ?? path.dirname(this.defaultRoot)
    const realHome = await realpath(home).catch(() => home)
    if (inside(root, home) || inside(real, realHome)) throw new Rejection('worktree-root-in-home', root)
    if (!(await isDirectory(existing))) throw new Rejection('worktree-root-not-directory', existing)
    if (real.split(path.sep).some((part) => part.toLowerCase() === '.git')) throw new Rejection('worktree-root-in-git', root)
    const projectReal = projectTop ? await realpath(projectTop).catch(() => path.resolve(projectTop)) : null
    if (projectReal && (inside(real, path.join(projectReal, '.git')) || inside(root, path.join(projectTop ?? '', '.git')))) {
      throw new Rejection('worktree-root-in-git', projectTop ?? root)
    }
    const repo = await gitTopLevel(existing)
    if (repo) {
      const repoReal = await realpath(repo).catch(() => path.resolve(repo))
      if (linkedWorktree(repoReal)) throw new Rejection('worktree-root-in-worktree', repo)
      if (!project || !projectReal || repoReal !== projectReal) throw new Rejection('worktree-root-in-git', repo)
      if (root === repo || real === repoReal || root === projectTop) throw new Rejection('worktree-root-in-git', repo)
      const relative = path.relative(repoReal, real)
      if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Rejection('worktree-root-in-git', repo)
      }
      if (!(await ignoredByGit(repoReal, relative))) throw new Rejection('worktree-root-not-ignored', root)
    }
    try {
      await mkdir(root, { recursive: true })
      await access(root, constants.W_OK)
    } catch (error) {
      throw new Rejection('worktree-root-unwritable', error instanceof Error ? error.message : root)
    }
    await this.remember(root)
    return root
  }

  private async remember(root: string): Promise<void> {
    if (this.known.includes(root)) return
    this.known.push(root)
    const { file } = this.options
    if (!file) return
    const roots = [...this.known]
    this.saving = this.saving.then(() => writePrivateJson(file, { version: 1, roots })).catch((error: unknown) => console.error('[antumi-core] cannot save worktree roots', error))
    await this.saving
  }
}

export type WorktreeRootsInput = string | WorktreeRoots

// A bare folder is the one root, as before anything else could be picked.
export function worktreeRoots(input: WorktreeRootsInput): WorktreeRoots {
  return typeof input === 'string' ? new WorktreeRoots(input) : input
}
