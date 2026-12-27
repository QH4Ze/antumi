import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as hiddenExec from './hidden-exec'
import { checkoutKey, checkoutKeys, GIT_MISSING_DETAIL, gitDir, gitLayout, gitOperation, gitOperationState, picking, repositoryKey, writeGit } from './git-repository'
import { rebasing } from './git-update'

vi.mock('node:fs/promises', async (importOriginal) => {
  const { withoutTempAncestorGit } = await import('./git-fixtures')
  return withoutTempAncestorGit(await importOriginal<typeof import('node:fs/promises')>())
})

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const gitTop = (dir: string) => { try { return realpathSync(git(dir, 'rev-parse', '--show-toplevel')) } catch { return null } }
const gitCommon = (dir: string) => { try { return realpathSync(path.resolve(realpathSync(dir), git(dir, 'rev-parse', '--git-common-dir'))) } catch { return null } }
const gitDirRef = (dir: string) => { try { return realpathSync(path.resolve(realpathSync(dir), git(dir, 'rev-parse', '--git-dir'))) } catch { return null } }

afterEach(() => vi.restoreAllMocks())

describe('checkoutKey, repositoryKey and gitDir', () => {
  let root: string
  beforeEach(() => { root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-checkout-key-'))) })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  it('finds checkout, common dir and gitdir matching git across plain, worktree, submodule, bare and broken layouts', async () => {
    const repo = path.join(root, 'repo')
    git(root, 'init', '-q', '-b', 'main', repo)
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'initial')
    const worktree = path.join(root, 'linked worktree')
    git(repo, 'worktree', 'add', '-q', '-b', 'topic', worktree)
    const bare = path.join(root, 'origin.git')
    git(root, 'clone', '-q', '--bare', repo, bare)
    const bareWorktree = path.join(root, 'bare-worktree')
    git(bare, 'worktree', 'add', '-q', '-b', 'from-bare', bareWorktree)
    const subSource = path.join(root, 'sub-source')
    git(root, 'init', '-q', '-b', 'main', subSource)
    git(subSource, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'sub')
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSource, 'deps/sub')
    const submodule = path.join(repo, 'deps', 'sub')
    const broken = path.join(root, 'broken')
    mkdirSync(broken); writeFileSync(path.join(broken, '.git'), 'gitdir: ./nowhere\n')
    const plain = path.join(root, 'plain')
    for (const dir of [path.join(repo, 'nested', 'deep'), path.join(worktree, 'nested'), plain]) mkdirSync(dir, { recursive: true })
    symlinkSync(path.join(repo, 'nested'), path.join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir')

    const dirs = [
      repo, path.join(repo, 'nested', 'deep'), path.join(repo, '.git'), path.join(repo, '.git', 'refs'),
      worktree, path.join(worktree, 'nested'), bare, bareWorktree, submodule, broken, plain, root, path.join(root, 'link')
    ]
    for (const dir of dirs) {
      expect(await checkoutKey(dir), `checkoutKey(${dir})`).toBe(gitTop(dir))
      expect(await repositoryKey(dir), `repositoryKey(${dir})`).toBe(gitCommon(dir))
      const foundDir = await gitDir(dir)
      expect(foundDir ? realpathSync(foundDir) : null, `gitDir(${dir})`).toBe(gitDirRef(dir))
    }
    expect(await checkoutKey(path.join(root, 'missing'))).toBeNull()
    expect(await repositoryKey(path.join(root, 'missing'))).toBeNull()
    expect(await gitDir(path.join(root, 'missing'))).toBeNull()
    expect(await checkoutKeys([repo, path.join(repo, 'nested'), worktree, repo])).toEqual(new Map([[repo, repo], [path.join(repo, 'nested'), repo], [worktree, worktree]]))

    // Plain repo, linked worktree, worktree of a bare repo, submodule and non-git paths need no git subprocess.
    const spy = vi.spyOn(hiddenExec, 'execFileAsync')
    for (const dir of [repo, path.join(repo, 'nested', 'deep'), worktree, bareWorktree, submodule, plain]) {
      await repositoryKey(dir)
      await checkoutKey(dir)
      await gitDir(dir)
    }
    expect(spy).not.toHaveBeenCalled()
  })

  it('defers to git when GIT_DIR overrides discovery', async () => {
    const repo = path.join(root, 'repo')
    const other = path.join(root, 'other')
    git(root, 'init', '-q', '-b', 'main', repo)
    mkdirSync(other)
    const before = process.env.GIT_DIR
    process.env.GIT_DIR = path.join(repo, '.git')
    try {
      expect(await gitLayout(other)).toBeUndefined()
      expect(await repositoryKey(other)).toBe(realpathSync(path.join(repo, '.git')))
    } finally {
      if (before === undefined) delete process.env.GIT_DIR
      else process.env.GIT_DIR = before
    }
  })

  it('falls back to git for damaged nested .git directories and non-standard gitfiles', async () => {
    const repo = path.join(root, 'repo')
    git(root, 'init', '-q', '-b', 'main', repo)
    const fakeNoRefs = path.join(repo, 'fake-no-refs')
    mkdirSync(path.join(fakeNoRefs, '.git', 'objects'), { recursive: true })
    writeFileSync(path.join(fakeNoRefs, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    const fakeBadHead = path.join(repo, 'fake-bad-head')
    mkdirSync(path.join(fakeBadHead, '.git', 'objects'), { recursive: true })
    mkdirSync(path.join(fakeBadHead, '.git', 'refs'), { recursive: true })
    writeFileSync(path.join(fakeBadHead, '.git', 'HEAD'), 'not a valid head\n')
    const fakeTabGitfile = path.join(root, 'fake-tab')
    mkdirSync(fakeTabGitfile)
    writeFileSync(path.join(fakeTabGitfile, '.git'), `gitdir:\t${path.join(repo, '.git')}\n`)
    const fakeSecondLine = path.join(root, 'fake-second-line')
    mkdirSync(fakeSecondLine)
    writeFileSync(path.join(fakeSecondLine, '.git'), `comment\ngitdir: ${path.join(repo, '.git')}\n`)

    for (const dir of [fakeNoRefs, fakeBadHead, fakeTabGitfile, fakeSecondLine]) {
      expect(await gitLayout(dir), dir).toBeUndefined()
      expect(await repositoryKey(dir), `repositoryKey(${dir})`).toBe(gitCommon(dir))
      expect(await checkoutKey(dir), `checkoutKey(${dir})`).toBe(gitTop(dir))
    }
  })

  it('reads operation markers per worktree without spawning git', async () => {
    const repo = path.join(root, 'repo')
    git(root, 'init', '-q', '-b', 'main', repo)
    git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'initial')
    const worktree = path.join(root, 'wt')
    git(repo, 'worktree', 'add', '-q', '-b', 'topic', worktree)
    const wtGitDir = (await gitDir(worktree))!

    const spy = vi.spyOn(hiddenExec, 'execFileAsync')
    expect(await gitOperationState(worktree)).toEqual({ operation: null, rebase: false, picking: undefined })
    expect(await rebasing(worktree)).toBe(false)
    expect(await picking(worktree)).toBeUndefined()

    const marker = (name: string) => path.join(wtGitDir, name)
    writeFileSync(marker('MERGE_HEAD'), '0'.repeat(40))
    expect(await gitOperationState(worktree)).toEqual({ operation: 'merge', rebase: false, picking: undefined })
    expect(await gitOperation(repo)).toBeNull()
    rmSync(marker('MERGE_HEAD'))

    mkdirSync(marker('rebase-merge'))
    expect(await gitOperationState(worktree)).toEqual({ operation: 'other', rebase: true, picking: undefined })
    expect(await rebasing(worktree)).toBe(true)
    expect(await rebasing(repo)).toBe(false)
    rmSync(marker('rebase-merge'), { recursive: true })

    writeFileSync(marker('CHERRY_PICK_HEAD'), '0'.repeat(40))
    expect(await gitOperationState(worktree)).toEqual({ operation: 'other', rebase: false, picking: 'cherry-pick' })
    expect(await picking(worktree)).toBe('cherry-pick')
    rmSync(marker('CHERRY_PICK_HEAD'))

    writeFileSync(marker('REVERT_HEAD'), '0'.repeat(40))
    expect(await gitOperationState(worktree)).toEqual({ operation: 'other', rebase: false, picking: 'revert' })
    expect(await picking(worktree)).toBe('revert')
    rmSync(marker('REVERT_HEAD'))

    writeFileSync(marker('BISECT_LOG'), '')
    expect(await gitOperationState(worktree)).toEqual({ operation: 'other', rebase: false, picking: undefined })
    rmSync(marker('BISECT_LOG'))

    expect(spy).not.toHaveBeenCalled()
  })
})

describe('writing with git', () => {
  it('says git is not installed when there is none to run', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'antumi-no-git-'))
    const before = process.env.PATH
    process.env.PATH = path.join(root, 'empty')
    try {
      await expect(writeGit(root, ['init'])).rejects.toMatchObject({ reason: 'git-operation-failed', message: GIT_MISSING_DETAIL })
    } finally {
      process.env.PATH = before
      rmSync(root, { recursive: true, force: true })
    }
  })
})
