import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as changes from './git-changes'
import * as hiddenExec from './hidden-exec'
import { clearGitVersionCache, gitWorktreeFields, mainCheckout } from './git-workspaces'

afterEach(() => {
  clearGitVersionCache()
  vi.restoreAllMocks()
})

const versionResult = (stdout: string) => ({ stdout, stderr: '' })

describe('Git worktree record formats', () => {
  it.each([
    ['2.34.1', false],
    ['2.35.3', false],
    ['2.36.0', true],
    ['2.39.5 (Apple Git-154)', true],
    ['2.45.1.windows.1', true]
  ] as const)('reads the format supported by Git %s', async (version, nul) => {
    const fields = ['worktree /home/me/项目 with spaces', 'branch refs/heads/main', 'locked "first\\nsecond"', '', '']
    vi.spyOn(hiddenExec, 'execFileAsync').mockResolvedValueOnce(versionResult(`git version ${version}\n`))
    const run = vi.spyOn(changes, 'git').mockResolvedValueOnce(fields.join(nul ? '\0' : '\n'))
    expect(await gitWorktreeFields('/home/me/项目 with spaces')).toEqual(fields)
    expect(run).toHaveBeenLastCalledWith('/home/me/项目 with spaces', ['worktree', 'list', '--porcelain', ...(nul ? ['-z'] : [])])
  })

  it('keeps newlines inside paths with NUL records', async () => {
    const fields = ['worktree /home/me/first\nbranch refs/heads/fake\nsecond', 'branch refs/heads/main', '', '']
    vi.spyOn(hiddenExec, 'execFileAsync').mockResolvedValueOnce(versionResult('git version 2.36.0\n'))
    vi.spyOn(changes, 'git').mockResolvedValueOnce(fields.join('\0'))
    expect(await gitWorktreeFields('/home/me/repo')).toEqual(fields)
  })

  it('reports a failed listing without retrying another format', async () => {
    const error = new Error('git worktree list failed')
    vi.spyOn(hiddenExec, 'execFileAsync').mockResolvedValueOnce(versionResult('git version 2.36.0\n'))
    const run = vi.spyOn(changes, 'git').mockRejectedValueOnce(error)
    await expect(gitWorktreeFields('/home/me/repo')).rejects.toBe(error)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('reports an unrecognized version instead of guessing the format', async () => {
    const probe = vi.spyOn(hiddenExec, 'execFileAsync').mockResolvedValueOnce(versionResult('unexpected version output\n'))
    const run = vi.spyOn(changes, 'git')
    await expect(gitWorktreeFields('/home/me/repo')).rejects.toThrow('Unrecognized Git version: unexpected version output')
    expect(probe).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('caches the git version probe across concurrent and repeated calls, retrying after failures and PATH changes', async () => {
    const fields = ['worktree /home/me/repo', 'branch refs/heads/main', '', '']
    const probe = vi.spyOn(hiddenExec, 'execFileAsync')
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(versionResult('git version 2.43.0\n'))
      .mockResolvedValueOnce(versionResult('git version 2.35.0\n'))
    const run = vi.spyOn(changes, 'git')
      .mockResolvedValueOnce(fields.join('\0'))
      .mockResolvedValueOnce(fields.join('\0'))
      .mockResolvedValueOnce(fields.join('\0'))
      .mockResolvedValueOnce(fields.join('\n'))

    await expect(gitWorktreeFields('/home/me/repo')).rejects.toThrow('temporary failure')
    const [first, second] = await Promise.all([gitWorktreeFields('/home/me/repo'), gitWorktreeFields('/home/me/other')])
    expect(first).toEqual(fields)
    expect(second).toEqual(fields)
    expect(await gitWorktreeFields('/home/me/third')).toEqual(fields)
    expect(probe).toHaveBeenCalledTimes(2)

    const before = process.env.PATH
    process.env.PATH = `${before ?? ''}${path.delimiter}/custom-git-bin`
    try {
      expect(await gitWorktreeFields('/home/me/repo')).toEqual(fields)
      expect(run).toHaveBeenLastCalledWith('/home/me/repo', ['worktree', 'list', '--porcelain'])
    } finally {
      if (before === undefined) delete process.env.PATH
      else process.env.PATH = before
    }
  })

  it('refreshes the cached version and retries without -z if git is downgraded in place', async () => {
    const fields = ['worktree /home/me/repo', 'branch refs/heads/main', '', '']
    const probe = vi.spyOn(hiddenExec, 'execFileAsync')
      .mockResolvedValueOnce(versionResult('git version 2.43.0\n'))
      .mockResolvedValueOnce(versionResult('git version 2.35.0\n'))
    const unsupported = Object.assign(new Error('Command failed'), { code: 129, stderr: "error: unknown switch `z'\n" })
    const run = vi.spyOn(changes, 'git')
      .mockResolvedValueOnce(fields.join('\0'))
      .mockRejectedValueOnce(unsupported)
      .mockResolvedValueOnce(fields.join('\n'))

    expect(await gitWorktreeFields('/home/me/repo')).toEqual(fields)
    expect(await gitWorktreeFields('/home/me/repo')).toEqual(fields)
    expect(probe).toHaveBeenCalledTimes(2)
    expect(run).toHaveBeenLastCalledWith('/home/me/repo', ['worktree', 'list', '--porcelain'])
  })
})

describe('a repository\'s main checkout', () => {
  const dirs: string[] = []
  afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })))
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()

  it('is found from the checkout itself, a folder in it and every worktree of it, and is nothing outside git', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-main-checkout-')))
    dirs.push(root)
    const repo = path.join(root, 'repo with spaces')
    git(root, 'init', '-q', '-b', 'main', repo)
    mkdirSync(path.join(repo, 'packages', 'core'), { recursive: true })
    writeFileSync(path.join(repo, 'packages', 'core', 'a.txt'), 'a')
    git(repo, 'add', '.'); git(repo, 'commit', '-q', '-m', 'a')
    const worktree = path.join(root, 'worktrees', 'feature')
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', worktree)
    const plain = path.join(root, 'notes')
    mkdirSync(plain)
    expect(await mainCheckout(repo)).toBe(repo)
    expect(await mainCheckout(path.join(repo, 'packages', 'core'))).toBe(repo)
    expect(await mainCheckout(worktree)).toBe(repo)
    expect(await mainCheckout(path.join(worktree, 'packages', 'core'))).toBe(repo)
    expect(await mainCheckout(plain)).toBeNull()
    expect(await mainCheckout(path.join(root, 'gone'))).toBeNull()
  })

  it('does not offer a bare repository as a main checkout', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-bare-checkout-')))
    dirs.push(root)
    const source = path.join(root, 'source')
    const repo = path.join(root, 'bare.git')
    const worktree = path.join(root, 'checkout')
    git(root, 'init', '-q', source)
    git(source, 'commit', '-q', '--allow-empty', '-m', 'Initial')
    git(root, 'clone', '-q', '--bare', source, repo)
    git(repo, 'worktree', 'add', '-qb', 'feature', worktree)
    expect(await mainCheckout(worktree)).toBeNull()
  })

  it('does not pass a folder git cannot read for one outside git', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-main-checkout-')))
    dirs.push(root)
    // A worktree whose repository cannot be reached, and a .git that says nothing git understands.
    const stranded = path.join(root, 'stranded')
    mkdirSync(path.join(stranded, 'src'), { recursive: true })
    writeFileSync(path.join(stranded, '.git'), `gitdir: ${path.join(root, 'unmounted', '.git', 'worktrees', 'stranded')}\n`)
    const broken = path.join(root, 'broken')
    mkdirSync(broken)
    writeFileSync(path.join(broken, '.git'), 'not a pointer\n')
    await expect(mainCheckout(stranded)).rejects.toThrow()
    await expect(mainCheckout(path.join(stranded, 'src'))).rejects.toThrow()
    await expect(mainCheckout(broken)).rejects.toThrow()
    // Whatever language git would answer in.
    const language = { LC_ALL: process.env.LC_ALL, LANGUAGE: process.env.LANGUAGE, LANG: process.env.LANG }
    Object.assign(process.env, { LC_ALL: 'zh_CN.UTF-8', LANGUAGE: 'zh_CN', LANG: 'zh_CN.UTF-8' })
    try {
      expect(await mainCheckout(root)).toBeNull()
      await expect(mainCheckout(broken)).rejects.toThrow()
    } finally {
      for (const [name, value] of Object.entries(language)) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  // With only this folder to look for git in.
  async function withPath<T>(bin: string, work: () => Promise<T>): Promise<T> {
    const before = process.env.PATH
    process.env.PATH = bin
    try { return await work() } finally {
      if (before === undefined) delete process.env.PATH
      else process.env.PATH = before
    }
  }

  it('is nothing on a machine without git, where every folder is its own project', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-main-checkout-')))
    dirs.push(root)
    const repo = path.join(root, 'repo')
    git(root, 'init', '-q', '-b', 'main', repo)
    const empty = path.join(root, 'bin')
    mkdirSync(empty)
    expect(await withPath(empty, () => mainCheckout(repo))).toBeNull()
    expect(await withPath(empty, () => mainCheckout(root))).toBeNull()
    expect(await mainCheckout(repo)).toBe(repo)
  })

  it.skipIf(process.platform === 'win32')('takes the stand-in macOS keeps where git would be for no git, and no other failure for it', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-main-checkout-')))
    dirs.push(root)
    const bin = path.join(root, 'bin')
    mkdirSync(bin)
    const says = (stderr: string) => writeFileSync(path.join(bin, 'git'), `#!/bin/sh\necho "${stderr}" >&2\nexit 1\n`, { mode: 0o755 })
    says('xcode-select: note: No developer tools were found, requesting install.')
    const asked = withPath(bin, () => mainCheckout(root))
    if (process.platform === 'darwin') expect(await asked).toBeNull()
    else await expect(asked).rejects.toThrow()
    // A git that is there and fails says nothing of where the folder belongs.
    says('fatal: Unable to create index.lock: File exists.')
    await expect(withPath(bin, () => mainCheckout(root))).rejects.toThrow()
    says("fatal: detected dubious ownership in repository at '/code/app'")
    await expect(withPath(bin, () => mainCheckout(root))).rejects.toThrow()
  })
})
