import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { WorktreeRoots } from './worktree-roots'

describe('WorktreeRoots', () => {
  let dir: string
  let home: string
  let fallback: string
  let file: string
  let picked: string | null
  const id = (prefix: string) => `${prefix.padEnd(8, '0')}-0000-4000-8000-000000000000`
  const roots = () => new WorktreeRoots(fallback, { picked: () => picked, file, home })

  beforeEach(() => {
    dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-roots-')))
    home = path.join(dir, 'home')
    fallback = path.join(home, 'worktrees')
    file = path.join(home, 'worktree-roots.json')
    mkdirSync(fallback, { recursive: true })
    picked = null
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('takes a folder outside Antumi\'s home and any git checkout, making it if missing', async () => {
    const made = path.join(dir, 'disk', 'worktrees')
    expect(await roots().check(`${made}${path.sep}`)).toBe(made)
    expect(existsSync(made)).toBe(true)
    // The default itself, by any path, is kept as no pick at all.
    expect(await roots().check(fallback)).toBeNull()
    expect(await roots().check(path.join(home, '.', 'worktrees'))).toBeNull()
  })

  it('refuses a relative path, a file, Antumi\'s home and a folder in a git checkout, making nothing', async () => {
    writeFileSync(path.join(dir, 'file'), '')
    const repo = path.join(dir, 'repo')
    execFileSync('git', ['init', '-q', repo])
    const refusals = [
      ['worktrees', 'worktree-root-not-absolute'],
      [path.join(dir, 'file'), 'worktree-root-not-directory'],
      [path.join(dir, 'file', 'below'), 'worktree-root-not-directory'],
      [home, 'worktree-root-in-home'],
      [path.join(home, 'sessions'), 'worktree-root-in-home'],
      [path.join(fallback, 'inner'), 'worktree-root-in-home'],
      [path.join(repo, 'worktrees'), 'worktree-root-in-git']
    ] as const
    for (const [input, reason] of refusals) await expect(roots().check(input), input).rejects.toMatchObject({ reason })
    expect([path.join(home, 'sessions'), path.join(repo, 'worktrees')].map(existsSync)).toEqual([false, false])
  })

  it('remembers every root it took or laid out under, across a restart', async () => {
    const first = path.join(dir, 'first')
    const second = path.join(dir, 'second')
    mkdirSync(second)
    const before = roots()
    await before.load()
    await before.check(first)
    picked = second
    await before.forId(id('a'))
    picked = null
    const after = roots()
    await after.load()
    expect(after.all()).toEqual([fallback, first, second])
    expect(after.current()).toBe(fallback)
  })

  it('lays a project\'s worktrees under its own root, even inside an ignored folder of the repo', async () => {
    const repo = path.join(dir, 'repo')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    writeFileSync(path.join(repo, '.gitignore'), '.antumi/worktrees/\n')
    let projects: Record<string, string> = {}
    const roots = new WorktreeRoots(fallback, { picked: () => picked, projectRoots: () => projects, file, home })
    await roots.load()
    const root = await roots.check('.antumi/worktrees', repo)
    expect(root).toBe(path.join(repo, '.antumi', 'worktrees'))
    expect(existsSync(root ?? '')).toBe(true)
    projects = { [repo]: root ?? '' }
    const global = path.join(dir, 'global')
    mkdirSync(global)
    picked = global
    // The project's own root wins over the global one, and another project keeps using the global.
    expect(await roots.forId(id('a'), [], repo)).toBe(root)
    const other = path.join(dir, 'other')
    mkdirSync(other)
    expect(await roots.forId(id('b'), [], other)).toBe(global)
    expect(roots.all()).toEqual(expect.arrayContaining([fallback, global, root]))
    // An explicit project pick of the default folder overrides a global pick too.
    projects = { [repo]: fallback }
    expect(await roots.forId(id('c'), [], repo)).toBe(fallback)
    // A project root once used stays among the roots looked in after the project changes or restarts.
    const restarted = new WorktreeRoots(fallback, { picked: () => picked, projectRoots: () => ({}), file, home })
    await restarted.load()
    expect(restarted.all()).toEqual(expect.arrayContaining([root]))
  })

  it('refuses a project root inside its repo unless Git ignores it, or inside .git or a linked worktree', async () => {
    const repo = path.join(dir, 'repo')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    writeFileSync(path.join(repo, '.gitignore'), '')
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.gitignore'])
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init'])
    await expect(roots().check('worktrees', repo)).rejects.toMatchObject({ reason: 'worktree-root-not-ignored' })
    expect(existsSync(path.join(repo, 'worktrees'))).toBe(false)
    await expect(roots().check('.', repo)).rejects.toMatchObject({ reason: 'worktree-root-in-git' })
    await expect(roots().check('.git', repo)).rejects.toMatchObject({ reason: 'worktree-root-in-git' })
    // A plain directory pattern and one with a trailing slash both count when the folder is not there yet.
    writeFileSync(path.join(repo, '.gitignore'), 'worktrees\n.antumi/worktrees/\n')
    expect(await roots().check('worktrees', repo)).toBe(path.join(repo, 'worktrees'))
    expect(await roots().check('.antumi/worktrees', repo)).toBe(path.join(repo, '.antumi', 'worktrees'))
    // A folder outside the repo, beside it as ../app.worktrees, is just a global-style folder.
    expect(await roots().check('../app.worktrees', repo)).toBe(path.join(dir, 'app.worktrees'))
    // A linked worktree of the repository is never a place to put another worktree root.
    const linked = path.join(dir, 'linked')
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'worktree', 'add', '-q', linked, '-b', 'wt'])
    await expect(roots().check(path.join(linked, 'worktrees'), repo)).rejects.toMatchObject({ reason: 'worktree-root-in-worktree' })
    // Inside another repository Antumi does not own, even an ignored folder is refused.
    const other = path.join(dir, 'other')
    mkdirSync(other)
    execFileSync('git', ['init', '-q', other])
    writeFileSync(path.join(other, '.gitignore'), 'worktrees\n')
    await expect(roots().check(path.join(other, 'worktrees'), repo)).rejects.toMatchObject({ reason: 'worktree-root-in-git' })
    // Relative paths are read from the project, and absolute ones are kept as they are.
    const absolute = path.join(dir, 'absolute-worktrees')
    expect(await roots().check(absolute, repo)).toBe(absolute)
  })

  it('takes a folder whose contents alone are ignored, as by a .gitignore of its own', async () => {
    const repo = path.join(dir, 'repo')
    mkdirSync(path.join(repo, 'trees'), { recursive: true })
    execFileSync('git', ['init', '-q', repo])
    writeFileSync(path.join(repo, 'trees', '.gitignore'), '*\n')
    expect(await roots().check('trees', repo)).toBe(path.join(repo, 'trees'))
  })

  it('makes a root inside its project anew when it went, as git clean takes it, but never one elsewhere', async () => {
    const repo = path.join(dir, 'repo')
    mkdirSync(repo)
    execFileSync('git', ['init', '-q', repo])
    const own = path.join(repo, '.antumi', 'worktrees')
    const away = path.join(dir, 'unmounted', 'worktrees')
    let root = own
    const known = new WorktreeRoots(fallback, { projectRoots: () => ({ [repo]: root }), home })
    expect(await known.forId(id('a'), [], repo)).toBe(own)
    expect(existsSync(own)).toBe(true)
    root = away
    await expect(known.forId(id('b'), [], repo)).rejects.toMatchObject({ reason: 'worktree-root-unavailable' })
    expect(existsSync(away)).toBe(false)
    // With the project itself gone, nothing is made in its place.
    root = own
    rmSync(repo, { recursive: true })
    await expect(known.forId(id('c'), [], repo)).rejects.toMatchObject({ reason: 'worktree-root-unavailable' })
  })

  it('takes a folder under a picked root as Antumi\'s only when it is laid out by id', async () => {
    const code = path.join(dir, 'code')
    const known = new WorktreeRoots(fallback, { projectRoots: () => ({ [path.join(code, 'app')]: code }), home })
    expect(await known.rootOf(path.join(code, 'app'))).toBeNull()
    expect(await known.rootOf(path.join(code, id('a').slice(0, 8), 'app'))).toBe(code)
  })

  it('goes by the first of a caller\'s folders that has a root of its own', async () => {
    const main = path.join(dir, 'main')
    const own = path.join(dir, 'own')
    mkdirSync(own)
    const known = new WorktreeRoots(fallback, { projectRoots: () => ({ [main]: own }), home })
    expect(await known.forId(id('a'), [], path.join(dir, 'linked'), main)).toBe(own)
  })

  it('lays an id out where it already has worktrees, else under the current root, refusing one that is not there', async () => {
    const old = path.join(dir, 'old')
    const current = path.join(dir, 'current')
    mkdirSync(path.join(old, id('a').slice(0, 8)), { recursive: true })
    mkdirSync(current)
    const known = roots()
    picked = old
    await known.forId(id('z'))
    picked = current
    // Its folder in a root it used before, or a worktree it recorded there, wins over the current root.
    expect(await known.forId(id('a'))).toBe(old)
    expect(await known.forId(id('b'), [null, path.join(fallback, id('b').slice(0, 8), 'app')])).toBe(fallback)
    expect(await known.forId(id('c'))).toBe(current)
    picked = path.join(dir, 'unmounted')
    await expect(known.forId(id('d'))).rejects.toMatchObject({ reason: 'worktree-root-unavailable' })
    expect(existsSync(picked)).toBe(false)
  })
})
