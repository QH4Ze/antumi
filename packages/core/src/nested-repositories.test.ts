import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nestedRepositories } from './nested-repositories'

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args])

describe('nestedRepositories', () => {
  let root: string
  const init = (...parts: string[]) => {
    const dir = path.join(root, ...parts)
    mkdirSync(dir, { recursive: true })
    git(dir, 'init', '-q', '-b', 'main')
    return dir
  }
  const names = async (...args: Parameters<typeof nestedRepositories>) => (await nestedRepositories(...args)).repositories.map((entry) => entry.name)

  beforeEach(() => { root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-nested-'))) })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('finds repositories two levels down, and nothing deeper or inside another', async () => {
    const web = init('web')
    init('api')
    init('libs', 'ui')
    init('a', 'b', 'deep')
    init('web', 'vendored')
    expect(await names(root)).toEqual(['api', 'libs/ui', 'web'])
    expect((await nestedRepositories(root)).repositories.at(-1)?.path).toBe(web)
  })

  it('answers with nothing for a folder without repositories or one that is gone', async () => {
    mkdirSync(path.join(root, 'plain'))
    expect(await nestedRepositories(root)).toEqual({ repositories: [], truncated: false })
    expect(await nestedRepositories(path.join(root, 'gone'))).toEqual({ repositories: [], truncated: false })
  })

  it('skips hidden folders, node_modules, links and a broken .git', async () => {
    const real = init('real')
    init('.cache', 'one')
    init('node_modules', 'two')
    symlinkSync(real, path.join(root, 'link'), 'junction')
    mkdirSync(path.join(root, 'broken'))
    writeFileSync(path.join(root, 'broken', '.git'), 'gitdir: /nowhere\n')
    expect(await names(root)).toEqual(['real'])
  })

  it('gives a repository once, by its main checkout', async () => {
    const main = init('main')
    git(main, 'commit', '-q', '--allow-empty', '-m', 'one')
    git(main, 'worktree', 'add', '-q', '-b', 'topic', path.join(root, 'a-topic'))
    expect(await names(root)).toEqual(['main'])
  })

  it('stops at its limits and says so', async () => {
    init('one'); init('three'); init('two')
    const limits = { directories: 100, repositories: 100, ms: 60_000 }
    expect(await nestedRepositories(root, { limits: { ...limits, repositories: 2 } })).toMatchObject({ repositories: [{ name: 'one' }, { name: 'three' }], truncated: true })
    expect(await nestedRepositories(root, { limits: { ...limits, directories: 1 } })).toMatchObject({ repositories: [{ name: 'one' }], truncated: true })
    expect(await nestedRepositories(root, { limits: { ...limits, repositories: 3 } })).toMatchObject({ truncated: false })
  })

  it('does not look through the home folder or one above it', async () => {
    init('project')
    expect(await names(root, { home: root })).toEqual([])
    expect(await names(root, { home: path.join(root, 'users', 'me') })).toEqual([])
    expect(await names(root, { home: path.dirname(root) })).toEqual(['project'])
  })
})
