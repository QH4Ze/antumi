import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as gitChanges from './git-changes'
import { clearGitVersionCache } from './git-workspaces'
import { ProjectKeys } from './project-keys'
import { ProjectRegistry } from './project-registry'
import { TaskStore } from './task-store'

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' })
const LONG = 24 * 60 * 60_000

describe('project keys', () => {
  let root: string
  let database: string
  let tasks: TaskStore
  let projects: ProjectRegistry
  let now: number
  const resolveSsh = vi.fn<(alias: string) => Promise<string | null>>()
  const calls = vi.spyOn(gitChanges, 'git')

  const open = () => new ProjectRegistry(database, () => now, new ProjectKeys(() => now, resolveSsh))
  const repository = (name: string, url?: string) => {
    const dir = path.join(root, name)
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    if (url) git(dir, 'remote', 'add', 'origin', url)
    return dir
  }
  const worktree = (dir: string, name: string) => {
    const copy = path.join(root, name)
    git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    git(dir, 'worktree', 'add', '-qb', name, copy)
    return copy
  }
  const keys = async (...paths: string[]) => (await projects.describe(paths)).map((choice) => choice.projectKey)

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-project-keys-')))
    database = path.join(root, 'antumi.db')
    now = 1_000
    // Creates the tables the registry reads.
    tasks = new TaskStore(database)
    resolveSsh.mockReset().mockResolvedValue(null)
    clearGitVersionCache()
    projects = open()
    calls.mockClear()
  })
  afterEach(() => {
    projects.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('gives a worktree the key of its repository', async () => {
    const app = repository('app', 'https://github.com/owner/app.git')
    const copy = worktree(app, 'copy')
    expect(await projects.describe([app, copy])).toEqual([
      { path: app, worktree: false, source: null, branch: null, projectKey: 'github.com/owner/app' },
      { path: copy, worktree: true, source: app, branch: 'copy', projectKey: 'github.com/owner/app' }
    ])
  })

  it('gives one key to a repository cloned over https and over ssh', async () => {
    const [https, ssh] = await keys(repository('a', 'https://github.com/owner/app'), repository('b', 'git@github.com:owner/app.git'))
    expect(https).toBe('github.com/owner/app')
    expect(ssh).toBe(https)
    expect(resolveSsh).not.toHaveBeenCalled()
  })

  it('gives none without a remote, outside a repository, or for a folder inside one', async () => {
    const plain = path.join(root, 'plain')
    const inside = path.join(repository('app', 'https://github.com/owner/app'), 'src')
    mkdirSync(plain)
    mkdirSync(inside)
    const described = await projects.describe([repository('local'), plain, inside, path.join(root, 'missing')])
    expect(described.some((choice) => 'projectKey' in choice && choice.projectKey !== undefined)).toBe(false)
  })

  it('names a remote by the host its ssh alias stands for, asking ssh once', async () => {
    resolveSsh.mockImplementation(async (alias) => alias === 'github-work' ? 'github.com' : null)
    expect(await keys(
      repository('a', 'github-work:owner/a.git'),
      repository('b', 'git@github-work:owner/b.git'),
      repository('c', 'ssh://git@github-work/owner/c.git'),
      repository('d', 'git@unknown:owner/d.git')
    )).toEqual(['github.com/owner/a', 'github.com/owner/b', 'github.com/owner/c', 'unknown/owner/d'])
    now += LONG
    await keys(path.join(root, 'a'))
    expect(resolveSsh.mock.calls.map(([alias]) => alias).sort()).toEqual(['github-work', 'unknown'])
  })

  it('asks ssh again about an alias it said nothing of, once the key expires', async () => {
    const app = repository('app', 'github-work:owner/app.git')
    const other = repository('other', 'github-work:owner/other.git')
    expect(await keys(app)).toEqual(['github-work/owner/app'])
    now += 5 * 60_000
    // Another project in the meantime costs no second question.
    expect(await keys(other)).toEqual(['github-work/owner/other'])
    expect(resolveSsh).toHaveBeenCalledTimes(1)
    resolveSsh.mockResolvedValue('github.com')
    now += 5 * 60_000
    expect(await keys(app)).toEqual(['github.com/owner/app'])
    now += LONG
    expect(await keys(app, other)).toEqual(['github.com/owner/app', 'github.com/owner/other'])
    expect(resolveSsh).toHaveBeenCalledTimes(2)
  })

  it('asks ssh about nothing but a bare ssh host', async () => {
    await keys(...['https://intranet/owner/app', '../sibling/app', 'sibling/app', 'C:/code/app', 'ext::ssh host app', 'git@git.example.com:owner/app']
      .map((url, index) => repository(`r${index}`, url)))
    expect(resolveSsh).not.toHaveBeenCalled()
  })

  it('asks git once for a checkout until the key expires, across restarts', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    expect(await keys(app)).toEqual(['github.com/owner/app'])
    expect(calls).toHaveBeenCalledTimes(1)
    git(app, 'remote', 'set-url', 'origin', 'https://github.com/owner/renamed')
    projects.close()
    projects = open()
    expect(await keys(app)).toEqual(['github.com/owner/app'])
    expect(calls).toHaveBeenCalledTimes(1)
    now += LONG
    expect(await keys(app)).toEqual(['github.com/owner/renamed'])
    expect(calls).toHaveBeenCalledTimes(2)
    git(app, 'remote', 'remove', 'origin')
    now += LONG
    expect(await keys(app)).toEqual([undefined])
  })

  it('remembers that a checkout has no remote', async () => {
    const app = repository('app')
    await keys(app)
    await keys(app)
    expect(calls).toHaveBeenCalledTimes(1)
  })

  it('reads the key again when Git inspects a worktree, once for all of them and for their source', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    const copies = [worktree(app, 'one'), worktree(app, 'two')]
    await keys(app)
    git(app, 'remote', 'set-url', 'origin', 'https://github.com/owner/renamed')
    calls.mockClear()
    expect(await keys(...copies)).toEqual(['github.com/owner/renamed', 'github.com/owner/renamed'])
    // One worktree list for each worktree; git --version is probed once outside gitChanges.git.
    expect(calls.mock.calls.filter(([, args]) => args[0] !== 'config')).toHaveLength(2)
    calls.mockClear()
    expect(await keys(app)).toEqual(['github.com/owner/renamed'])
    expect(calls).not.toHaveBeenCalled()
  })

  it('keeps the key it had when git cannot read the remotes, and tries again', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    await keys(app)
    now += LONG
    calls.mockRejectedValueOnce(new Error('no git'))
    expect(await keys(app)).toEqual(['github.com/owner/app'])
    calls.mockClear()
    expect(await keys(app)).toEqual(['github.com/owner/app'])
    expect(calls).toHaveBeenCalledTimes(1)
  })

  it('gives a suggestion cached before keys its key for the next ask, without waiting for git', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    const cached = { path: app, worktree: false, source: null, branch: null }
    projects.rememberChoices([cached])
    projects.remember([app])
    // As core starts: nobody has asked for a key yet.
    await projects.settle()
    expect(projects.suggestions().choices).toEqual([cached])
    expect(calls).not.toHaveBeenCalled()
    await projects.refreshKeys()
    expect(projects.suggestions().choices).toEqual([{ ...cached, projectKey: 'github.com/owner/app' }])
    await projects.refreshKeys()
    expect(calls).toHaveBeenCalledTimes(1)
  })

  it('reads no remote for a project only remembered', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    projects.remember([app])
    await projects.settle()
    expect(projects.suggestions().choices).toEqual([{ path: app, worktree: false, source: null, branch: null }])
    expect(calls).not.toHaveBeenCalled()
  })

  it('caches when a key was read without telling clients', async () => {
    const app = repository('app', 'https://github.com/owner/app')
    projects.remember([app])
    expect(Object.keys((await projects.describe([app]))[0] ?? {})).not.toContain('keyReadAt')
    expect(Object.keys(projects.suggestions().choices[0] ?? {})).not.toContain('keyReadAt')
    const db = new DatabaseSync(database)
    expect(JSON.parse(String(db.prepare('SELECT data FROM project_choices WHERE path = ?').get(app)?.data))).toMatchObject({ keyReadAt: now })
    db.close()
  })
})
