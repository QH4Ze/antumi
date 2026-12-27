import type { BigIntStats, Dirent } from 'node:fs'
import { lstat, readdir, realpath, rmdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { checkCleanWorktree, shortTaskId, type Conversation, type ManagedWorktree, type PullRequestLink, type Task, type WorktreeBranchKeep, type WorktreeCleanResult } from '@antumi/protocol'
import { gitOrNull } from './git-changes'
import { Rejection } from './rejection'
import { originDefault } from './task-start'
import { worktreeOwner } from './worktree-owner'
import { keptLeftovers } from './worktree-leftovers'
import { gitWorkspaces, removeGitWorktree } from './git-workspaces'
import { externalWorktrees, systemTempDirs, type ExternalWorktree } from './external-worktrees'
import { within } from './delegation-scope'
import { gitTopLevel } from './workspace'
import { deleteProvenWorktreeBranch, proveWorktreeBranch, sameWorktreePath } from './worktree-branch-clean'
import type { CleanedWorktree } from './conversation-store'
import { SHORT_ID, worktreeRoots, type WorktreeRoots, type WorktreeRootsInput } from './worktree-roots'


// Sizes are counted again once this old: a worktree grows as its task builds and installs.
const SIZE_TTL_MS = 10 * 60 * 1000
// Ones Antumi did not lay out mostly lie untouched, and there may be dozens: hours will do.
const EXTERNAL_SIZE_TTL_MS = 6 * 60 * 60 * 1000
// How often a long count says what it has so far.
const SIZE_NOTICE_MS = 10 * 1000
const PLANNING = '.planning'

// What cleaning needs of the tasks: who owns a worktree, and letting go of it.
export type WorktreeTasks = {
  list(): Task[]
  // Tasks whose agent is open in their worktrees: a terminal still running, or a chat mid-turn.
  inUse(): Promise<ReadonlySet<string>>
  // Stops the task's idle chat agent, whose folder is about to go; refuses one at work.
  releaseAgent(taskId: string): Promise<void>
  // The task no longer has the worktree; running it again lays it out anew from its branch.
  forgetWorktree(taskId: string, worktreePath: string): void
}

// The conversations outside any task, whose projects may be worktrees Antumi laid out for them;
// a delegated member's among them, whose worktree is the call's while that is open. Letting go of
// a call's worktree tells the call, which then knows not to look for it.
export type WorktreeConversations = {
  list(): Pick<Conversation, 'id' | 'taskId' | 'projectPaths' | 'chat' | 'agentCallId' | 'parentConversationId' | 'archivedAt' | 'updatedAt'>[]
  // Each delegation's worktree as the call records it: the member's conversation may not exist yet.
  callWorktrees?(): CallWorktree[]
  // Refuses, in the call's own order, if it was taken up since the list was read.
  confirmCallClosed?(callId: string): Promise<void>
  // Told once the folder is actually gone, never before.
  worktreeRemoved?(callId: string): Promise<void>
  // Every conversation, group members and squads' included, by the folders it works in.
  all?(): Pick<Conversation, 'id' | 'taskId' | 'agentCallId' | 'squadRunId' | 'projectPaths' | 'archivedAt'>[]
  // An archived conversation's worktree is gone; taking a conversation that worked there out lays it out again.
  worktreeCleaned?(worktree: CleanedWorktree): void
  // Whether an archived conversation would lay a worktree out again on this branch of `repo`.
  archivedWorktrees?(repo: string, branch: string): boolean
}

// endedAt: when the call last changed, once it is over.
export type CallWorktree = { dir: string; id: string; parentId: string; conversationId: string; open: boolean; endedAt: number }

// The projects whose repositories are looked through for worktrees Antumi did not lay out.
export type WorktreeProjects = { recent(): readonly string[]; tempDirs?: readonly string[] }

type Folder = { dir: string; shortId: string; planning: boolean; external?: ExternalWorktree }

// A linked worktree has a .git file pointing into its repo, where a repo has a .git folder.
async function isWorktree(dir: string): Promise<boolean> {
  try {
    return (await stat(path.join(dir, '.git'))).isFile()
  } catch {
    return false
  }
}

async function entries(dir: string): Promise<string[]> {
  return readdir(dir).catch(() => [])
}

// Antumi lays worktrees out as <root>/<task>/<project>, planning checkouts as
// <root>/<task>/.planning/<project>; a task folder that is itself a worktree is the older layout.
// In a strict root, a folder the user picked that may hold more, only folders named by a short id
// are Antumi's: a worktree of the user's own there is never listed, nor ever cleaned.
async function folders(root: string, strict: boolean): Promise<Folder[]> {
  const found: Folder[] = []
  for (const shortId of await entries(root)) {
    if (strict && !SHORT_ID.test(shortId)) continue
    const taskDir = path.join(root, shortId)
    if (await isWorktree(taskDir)) {
      found.push({ dir: taskDir, shortId, planning: false })
      continue
    }
    for (const name of await entries(taskDir)) {
      const dir = path.join(taskDir, name)
      if (name !== PLANNING) {
        if (await isWorktree(dir)) found.push({ dir, shortId, planning: false })
        continue
      }
      for (const project of await entries(dir)) {
        if (await isWorktree(path.join(dir, project))) found.push({ dir: path.join(dir, project), shortId, planning: true })
      }
    }
  }
  return found
}

async function mtime(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs
  } catch {
    return null
  }
}

const WALK_CONCURRENCY = 32

// Bytes removing this worktree actually frees: files with a single link, plus any hardlinked inode
// whose links all lie inside this folder. External hardlinks (such as pnpm's store) stay on disk
// when a worktree goes, so counting them would overstate both usage and what cleaning frees. Uses
// bigint lstat so 64-bit NTFS/APFS inode numbers do not lose precision.
async function diskUsage(root: string): Promise<number | null> {
  let first: Dirent[]
  try {
    first = await readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  let total = 0n
  const linked = new Map<string, { size: bigint; nlink: bigint; seen: bigint }>()
  const dirs: string[] = []
  const files: string[] = []
  const queue = (dir: string, list: readonly Dirent[]) => {
    for (const entry of list) {
      if (entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) dirs.push(full)
      else files.push(full)
    }
  }
  queue(root, first)

  const record = (st: BigIntStats) => {
    if (!st.isFile()) return
    // Blocks allocated, as du counts them; a file with none (resident in NTFS's MFT, or a file
    // system that reports none) goes by its length.
    const bytes = st.blocks > 0n ? st.blocks * 512n : st.size
    if (st.nlink <= 1n || st.ino === 0n) {
      total += bytes
      return
    }
    const key = `${st.dev}:${st.ino}`
    const prev = linked.get(key)
    if (prev) {
      prev.seen += 1n
      // Track latest nlink in case external links change during the walk.
      prev.nlink = st.nlink
    } else {
      linked.set(key, { size: bytes, nlink: st.nlink, seen: 1n })
    }
  }

  let active = 0
  await new Promise<void>((resolve) => {
    const settle = () => {
      active -= 1
      pump()
      if (active === 0 && dirs.length === 0 && files.length === 0) resolve()
    }
    const pump = () => {
      while (active < WALK_CONCURRENCY) {
        const file = files.pop()
        if (file !== undefined) {
          active += 1
          void lstat(file, { bigint: true }).then((st) => {
            if (st.isSymbolicLink()) return
            if (st.isDirectory()) dirs.push(file)
            else record(st)
          }, () => {}).finally(settle)
          continue
        }
        const dir = dirs.pop()
        if (dir !== undefined) {
          active += 1
          void readdir(dir, { withFileTypes: true }).then((list) => queue(dir, list), () => {}).finally(settle)
          continue
        }
        break
      }
    }
    pump()
    if (active === 0) resolve()
  })

  for (const entry of linked.values()) {
    if (entry.seen >= entry.nlink) total += entry.size
  }
  return Number(total)
}

// Whether a branch other than the worktree's own, here or on a remote, has the commit it has out:
// the caller merged it, or there was nothing to merge.
async function heldElsewhere({ path: dir, branch }: ManagedWorktree): Promise<boolean> {
  const refs = await gitOrNull(dir, ['for-each-ref', '--contains', 'HEAD', '--format=%(refname)', 'refs/heads', 'refs/remotes'])
  return refs?.split('\n').some((ref) => !branch || (ref !== `refs/heads/${branch}` && ref.replace(/^refs\/remotes\/[^/]+\//, '') !== branch)) ?? false
}

export class WorktreeService {
  private readonly sizes = new Map<string, { bytes: number; at: number }>()
  private counting = false
  private gitRemoval: (<T>(dirs: readonly string[], run: () => Promise<T>) => Promise<T>) | null = null
  setGitRemoval(remove: <T>(dirs: readonly string[], run: () => Promise<T>) => Promise<T>): void { this.gitRemoval = remove }

  private readonly roots: WorktreeRoots

  constructor(
    root: WorktreeRootsInput,
    private readonly tasks: WorktreeTasks,
    private readonly changed: () => void,
    private readonly conversations: WorktreeConversations = { list: () => [] },
    private readonly now: () => number = Date.now,
    // The task's pull requests, for a worktree whose branch was merged on the host.
    private readonly pullRequests: (taskId: string) => readonly PullRequestLink[] = () => [],
    private readonly projects: WorktreeProjects = { recent: () => [] }
  ) {
    this.roots = worktreeRoots(root)
  }

  // Where worktrees go while the user has picked no folder.
  defaultRoot(): string {
    return this.roots.defaultRoot
  }

  // What git says of each worktree now; sizes are the last counted, and any missing or stale are
  // counted in the background, which says when it is done. With `conversationIds`, only theirs,
  // and no count is started: that is a quick look before archiving or deleting them. With
  // `external`, those of the user's projects that Antumi did not lay out as well.
  async list(conversationIds?: readonly string[], external = false): Promise<ManagedWorktree[]> {
    if (conversationIds) {
      const ids = new Set(conversationIds)
      return this.inspectAll((each) => each.conversationId !== null && ids.has(each.conversationId))
    }
    const own = await this.allFolders()
    const worktrees = await this.inspectAll(undefined, external ? [...own, ...await this.externalFolders(own)] : own)
    // A squash changes commit IDs. Compare snapshots only for display, once per repo per list.
    const histories = new Map<string, Promise<string | null>>()
    await Promise.all(worktrees.map(async (worktree) => {
      const { unmerged, repo, path: dir } = worktree
      if (!unmerged?.count || !repo || worktree.changes !== 0 || worktree.planning || worktree.locked ||
          worktree.inUse || worktree.alone || worktree.pullRequest?.state === 'merged') return
      const history = histories.get(repo) ?? gitOrNull(dir, [
        'log', '--first-parent', '-128', '--no-show-signature', '--format=%T %H', `refs/remotes/${unmerged.into}`, '--'
      ])
      histories.set(repo, history)
      const tree = await gitOrNull(dir, ['rev-parse', 'HEAD^{tree}'])
      if (!tree) return
      const match = (await history)?.split('\n').find((line) => line.startsWith(tree + ' '))
      if (match) unmerged.matchingCommit = match.slice(tree.length + 1)
    }))
    this.countSizes(worktrees)
    return worktrees
  }

  // Each is looked at again as it stands, so nothing that changed since the list was read goes.
  async clean(paths: readonly string[], deleteBranch = false): Promise<WorktreeCleanResult[]> {
    const asked = new Set([...paths.map((each) => path.normalize(each)), ...await Promise.all(paths.map((each) => realpath(each).catch(() => path.normalize(each))))])
    const wanted = (each: { dir: string; real: string }) => asked.has(each.dir) || asked.has(each.real)
    const own = await this.allFolders()
    const found = await this.inspectAll(wanted, own)
    if (found.length < paths.length) found.push(...await this.inspectAll(wanted, await this.externalFolders(own)))
    const current = new Map(found.map((worktree) => [worktree.path, worktree]))
    // A folder as git lists it may go by its real path, through a link in the worktrees root's.
    const byReal = new Map(await Promise.all([...current.values()].map(async (worktree) => [await realpath(worktree.path).catch(() => worktree.path), worktree] as const)))
    const tasks = new Map(this.tasks.list().map((task) => [task.id, task]))
    const results: WorktreeCleanResult[] = []
    for (const requested of paths) {
      // Only a linked worktree the list gives, Antumi's or one of the user's projects', is ever removed.
      const worktree = current.get(path.normalize(requested)) ?? byReal.get(await realpath(requested).catch(() => path.normalize(requested)))
      if (!worktree) {
        results.push({ path: requested, removed: false, reason: 'worktree-not-found' })
        continue
      }
      const task = worktree.taskId ? (tasks.get(worktree.taskId) ?? null) : null
      const blocker = checkCleanWorktree(worktree, task)
      if (blocker) {
        results.push({ path: worktree.path, removed: false, reason: blocker })
        continue
      }
      try {
        // The call is asked once more, in its own order, in case it was taken up since the list was read.
        if (worktree.agentCall && this.conversations.confirmCallClosed) await this.conversations.confirmCallClosed(worktree.agentCall.id)
        results.push(this.gitRemoval ? await this.gitRemoval([worktree.path], () => this.remove(worktree, task, deleteBranch)) : await this.remove(worktree, task, deleteBranch))
      } catch (error) {
        results.push({ path: worktree.path, removed: false, reason: error instanceof Rejection ? error.reason : 'worktree-failed' })
      }
    }
    this.changed()
    return results
  }

  private async remove(worktree: ManagedWorktree, task: Task | null, deleteBranch: boolean): Promise<WorktreeCleanResult> {
    // Where an archived conversation's worktree stood and what it had out, read before it goes.
    const kept = worktree.conversationArchived && worktree.conversationId && !worktree.agentCall && worktree.repo
      ? await this.cleanedRecord(worktree, worktree.repo) : null
    const { branch, repo } = worktree
    // Only a finished task's own branch, in the repo the task works in, is ever a candidate.
    const project = deleteBranch && branch && repo && task && !worktree.planning && !worktree.agentCall
      ? task.repos.find((p) => !p.reference && p.branch === branch && p.worktreePath && sameWorktreePath(p.worktreePath, worktree.path)) : undefined
    const realWorktree = project ? await realpath(worktree.path).catch(() => worktree.path) : worktree.path
    const retain = (): WorktreeBranchKeep | null => {
      if (!task || !project || !branch || !repo) return null
      if (this.conversations.archivedWorktrees?.(repo, branch) ||
        (this.conversations.all?.() ?? this.conversations.list()).some((c) => c.archivedAt != null && c.projectPaths.some((dir) => sameWorktreePath(dir, realWorktree)))) return 'archived'
      const latest = this.tasks.list()
      const owner = latest.find((entry) => entry.id === task.id)
      if (owner?.status !== 'done' && owner?.status !== 'abandoned') return 'task-active'
      return latest.some((entry) => entry.id !== task.id && entry.status !== 'done' && entry.status !== 'abandoned' &&
        entry.repos.some((member) => !member.reference && sameWorktreePath(member.path, project.path) &&
          (member.startRef === `refs/heads/${branch}` || (member.startRef == null && entry.dependsOn.includes(task.id)))))
        ? 'task-dependency' : null
    }
    let proof: Awaited<ReturnType<typeof proveWorktreeBranch>> | undefined
    try {
      if (task) await this.tasks.releaseAgent(task.id)
      if (task && project && branch && repo) {
        // A project may be a folder inside the repo, so its top level is what the worktree's repo is.
        const top = await gitTopLevel(project.path)
        const retained = retain()
        proof = !top || !sameWorktreePath(await realpath(repo).catch(() => repo), await realpath(top).catch(() => top))
          ? { name: branch, deleted: false, reason: 'branch-check-failed' }
          : retained ? { name: branch, deleted: false, reason: retained }
          : await proveWorktreeBranch(worktree.path, branch, project.start, project.startRef,
            this.pullRequests(task.id).filter((link) => sameWorktreePath(link.repoPath, project.path)))
      }
      // Without force: git refuses, again, a worktree that holds changes after all.
      await removeGitWorktree(worktree.path)
    } catch (error) {
      const reason = error instanceof Rejection ? error.reason : 'worktree-failed'
      return { path: worktree.path, removed: false, reason }
    }
    if (task) this.tasks.forgetWorktree(task.id, worktree.path)
    if (worktree.agentCall) await this.conversations.worktreeRemoved?.(worktree.agentCall.id).catch(() => {})
    if (kept) this.conversations.worktreeCleaned?.(kept)
    this.sizes.delete(worktree.path)
    // Folders Antumi made for it go when nothing else is left in them; the root it is under stays.
    const root = await this.roots.rootOf(worktree.path)
    for (let dir = path.dirname(worktree.path); root && dir.startsWith(root + path.sep); dir = path.dirname(dir)) {
      if (await rmdir(dir).then(() => false, () => true)) break
    }
    const result: WorktreeCleanResult = { path: worktree.path, removed: true, reason: null }
    if (proof && branch && repo) {
      result.branch = 'deleted' in proof ? proof : await deleteProvenWorktreeBranch(repo, branch, proof, retain)
        .catch(() => ({ name: branch, deleted: false, reason: 'branch-check-failed' }))
    }
    return result
  }

  // By the real path, as the conversation keeps its projects.
  private async cleanedRecord(worktree: ManagedWorktree, repo: string): Promise<CleanedWorktree | null> {
    const head = await gitOrNull(worktree.path, ['rev-parse', 'HEAD'])
    return head ? { dir: await realpath(worktree.path).catch(() => worktree.path), repo, branch: worktree.branch, head } : null
  }

  // The worktrees to clean of Antumi's own accord, untouched since `before`: an archived
  // conversation's, one left by a deleted task or conversation, and a finished task's or an ended
  // delegation's once its work is merged. Only if it provably holds nothing, ignored files included;
  // never a planning checkout, nor one Antumi did not lay out.
  async idle(before: number): Promise<string[]> {
    const archivedAt = new Map(this.conversations.list().map((conversation) => [conversation.id, conversation.archivedAt]))
    const all = this.conversations.all?.() ?? this.conversations.list().map((conversation) => ({ ...conversation, squadRunId: null }))
    const tasks = this.tasks.list()
    const calls = new Map((this.conversations.callWorktrees?.() ?? []).map((call) => [call.id, call]))
    const idle: string[] = []
    for (const worktree of await this.inspectAll()) {
      if (worktree.planning) continue
      const task = worktree.taskId ? tasks.find((each) => each.id === worktree.taskId) ?? null : null
      const call = worktree.agentCall ? calls.get(worktree.agentCall.id) : undefined
      if ((worktree.taskId && !task) || (worktree.agentCall && !call)) continue
      const since = task || call ? Math.max(task?.updatedAt ?? 0, call?.endedAt ?? 0, worktree.touchedAt)
        : worktree.conversationId ? (worktree.conversationArchived ? archivedAt.get(worktree.conversationId) : null) : worktree.touchedAt
      if (since == null || since > before || checkCleanWorktree(worktree, task)) continue
      // Nor one a conversation the list leaves out still works in. The finished work's own does not
      // count, nor does a member another conversation manages: cleaning refuses while either is at work.
      const real = await realpath(worktree.path).catch(() => worktree.path)
      const finished = (conversation: (typeof all)[number]) => call ? conversation.id === call.conversationId
        : task !== null && (conversation.taskId === task.id || Boolean(conversation.agentCallId || conversation.squadRunId))
      if (all.some((conversation) => conversation.archivedAt == null && conversation.projectPaths.includes(real) && !finished(conversation))) continue
      if (task && !(await this.taskMerged(worktree, task, tasks))) continue
      if (call && !(await heldElsewhere(worktree))) continue
      if ((await keptLeftovers(worktree.path, worktree.repo))?.length !== 0) continue
      idle.push(worktree.path)
    }
    return idle
  }

  // Whether a finished task's work in this worktree went in: into the branch it started from, by its
  // pull request, or into origin's default branch. Not while a pull request of it is open, or a task
  // still to do builds on it.
  private async taskMerged(worktree: ManagedWorktree, task: Task, tasks: readonly Task[]): Promise<boolean> {
    const { branch } = worktree
    const project = task.repos.find((repo) => !repo.reference && repo.branch === branch && repo.worktreePath && sameWorktreePath(repo.worktreePath, worktree.path))
    if (!branch || !project) return false
    if (tasks.some((each) => each.status !== 'done' && each.status !== 'abandoned' && each.dependsOn.includes(task.id))) return false
    const links = this.pullRequests(task.id).filter((link) => sameWorktreePath(link.repoPath, project.path) && link.headBranch === branch)
    if (links.some((link) => link.status?.state !== 'merged' && link.status?.state !== 'closed')) return false
    if (worktree.unmerged?.count === 0) return true
    return !('deleted' in await proveWorktreeBranch(worktree.path, branch, project.start, project.startRef, links))
  }

  // `wanted` picks by what is known before git is asked, as asking git of every worktree is slow.
  private async inspectAll(wanted?: (owned: { dir: string; real: string; conversationId: string | null }) => boolean, folders?: readonly Folder[]): Promise<ManagedWorktree[]> {
    const tasks = this.tasks.list()
    const listing = new Map(tasks.flatMap((task) => task.repos.flatMap((repo) => (repo.worktreePath ? [[repo.worktreePath, { taskId: task.id, repoPath: repo.path }] as const] : []))))
    const byShortId = new Map(tasks.map((task) => [shortTaskId(task.id), task.id]))
    // Conversations keep their projects by real path, and so do delegations their worktrees.
    const conversations = this.conversations.list()
    const calls = this.conversations.callWorktrees?.() ?? []
    const [found, busy] = await Promise.all([folders ?? this.allFolders(), this.tasks.inUse()])
    const owned = await Promise.all(found.map(async (folder) => {
      const real = folder.external?.real ?? await realpath(folder.dir).catch(() => folder.dir)
      const entry = listing.get(folder.dir)
      const taskId = entry?.taskId ?? byShortId.get(folder.shortId) ?? null
      const call = taskId ? undefined : calls.find((each) => each.dir === real)
      const conversation = taskId ? undefined : worktreeOwner(conversations.filter((each) => folder.external ? each.projectPaths.some((project) => within(real, project)) : each.projectPaths.includes(real)), folder.shortId) ?? (call ? conversations.find((each) => each.id === call.conversationId) : undefined)
      const agentCall = call ? { id: call.id, parentId: call.parentId, open: call.open } : null
      // A member's worktree is in use for as long as its call is open: its setup may be running there.
      const inUse = taskId !== null ? busy.has(taskId) : agentCall ? agentCall.open : conversation?.chat?.turn === 'running'
      const conversationArchived = !agentCall && conversation?.archivedAt != null
      return { folder, taskId, repoPath: entry?.repoPath, real, owner: { conversationId: conversation?.id ?? call?.conversationId ?? null, conversationArchived, agentCall, inUse } }
    }))
    // The worktrees there are of each repository, asked once for them all.
    const listed = new Map<string, Promise<string[]>>()
    const linked = (repo: string) => {
      const known = listed.get(repo) ?? gitWorkspaces(repo).then((entries) =>
        Promise.all(entries.slice(1).filter((entry) => !entry.missing).map((entry) => realpath(entry.path).catch(() => entry.path))), () => [])
      listed.set(repo, known)
      return known
    }
    return Promise.all(owned.filter(({ folder, real, owner }) => !wanted || wanted({ dir: folder.dir, real, conversationId: owner.conversationId }))
      .map(async ({ folder, real, taskId, repoPath, owner }) => {
        const worktree = await this.inspect(folder, taskId, repoPath)
        const nested = worktree.repo ? (await linked(worktree.repo)).filter((dir) => dir !== real && within(real, dir)).length : 0
        return { ...worktree, ...(nested ? { nested } : {}), ...owner }
      }))
  }

  private async externalFolders(own: readonly Folder[]): Promise<Folder[]> {
    const known = new Set(await Promise.all(own.map(({ dir }) => realpath(dir).catch(() => dir))))
    const found = await externalWorktrees(this.projects.recent(), known, this.roots.all(), this.projects.tempDirs ?? await systemTempDirs())
    return found.map((external) => ({ dir: external.dir, shortId: '', planning: false, external }))
  }

  // Every root's, each looked in once however it is reached; one that is missing or unreadable, as
  // on a disk not mounted, shows nothing and loses nothing.
  private async allFolders(): Promise<Folder[]> {
    const seen = new Set<string>()
    const found: Folder[] = []
    for (const root of this.roots.all()) {
      const real = await realpath(root).catch(() => null)
      if (real === null || seen.has(real)) continue
      seen.add(real)
      found.push(...await folders(root, this.roots.strict(root)))
    }
    return found
  }

  private async inspect({ dir, planning, external }: Folder, taskId: string | null, repoPath: string | undefined): Promise<ManagedWorktree> {
    const [status, commonDir, gitDir] = await Promise.all([
      gitOrNull(dir, ['status', '--porcelain=v2', '--branch']),
      gitOrNull(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
      gitOrNull(dir, ['rev-parse', '--absolute-git-dir'])
    ])
    const lines = status?.split('\n') ?? []
    const head = lines.find((line) => line.startsWith('# branch.head '))?.slice('# branch.head '.length) ?? null
    const branch = head === '(detached)' ? null : head
    const [into, contained, locked, index, folder] = await Promise.all([
      originDefault(dir),
      branch ? Promise.resolve('branch') : gitOrNull(dir, ['for-each-ref', '--contains', 'HEAD', '--count=1', '--format=%(refname)']),
      gitDir ? mtime(path.join(gitDir, 'locked')).then((at) => at !== null) : Promise.resolve(false),
      gitDir ? mtime(path.join(gitDir, 'index')) : Promise.resolve(null),
      mtime(dir)
    ])
    const count = into ? await gitOrNull(dir, ['rev-list', '--count', `${into}..HEAD`]) : null
    const repo = commonDir ? path.normalize(path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir) : null
    const oid = lines.find((line) => line.startsWith('# branch.oid '))?.slice('# branch.oid '.length)
    const pull = taskId && branch ? this.pullRequests(taskId).find((link) => link.repoPath === (repoPath ?? repo) &&
      link.headBranch === branch && link.status &&
      (link.status.state !== 'merged' || link.status.headSha === oid)) : undefined
    return {
      path: dir,
      ...(external ? { place: external.place } : {}),
      repo,
      branch,
      taskId,
      planning,
      changes: status === null ? null : lines.filter((line) => line && !line.startsWith('#')).length,
      unmerged: into && count !== null ? { count: Number(count), into: into.replace(/^refs\/remotes\//, '') } : null,
      pullRequest: pull?.status ? { number: pull.number, url: pull.url, state: pull.status.state } : null,
      alone: status !== null && contained === null,
      inUse: false,
      locked,
      touchedAt: index ?? folder ?? this.now(),
      size: this.sizes.get(dir)?.bytes ?? null
    }
  }

  // One count at a time; a list read meanwhile gets the sizes known so far.
  private countSizes(worktrees: readonly Pick<ManagedWorktree, 'path' | 'place'>[]): void {
    const stale = worktrees.filter(({ path: dir, place }) => {
      const known = this.sizes.get(dir)
      return !known || this.now() - known.at > (place ? EXTERNAL_SIZE_TTL_MS : SIZE_TTL_MS)
    })
    if (this.counting || stale.length === 0) return
    this.counting = true
    void (async () => {
      let told = Date.now()
      for (const { path: dir } of stale) {
        const bytes = await diskUsage(dir)
        if (bytes !== null) this.sizes.set(dir, { bytes, at: this.now() })
        if (Date.now() - told < SIZE_NOTICE_MS) continue
        told = Date.now()
        this.changed()
      }
    })().finally(() => {
      this.counting = false
      this.changed()
    })
  }
}
