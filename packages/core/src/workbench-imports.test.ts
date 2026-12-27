import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ExternalSession } from '@antumi/protocol'
import { ProjectConfigStore } from './project-config'
import { ProjectRegistry } from './project-registry'
import { TaskStore } from './task-store'
import { WorkbenchImports } from './workbench-imports'
import { workbenchSources } from './workbench-sources'

let root: string
let home: string
let tasks: TaskStore
let projects: ProjectRegistry
let configs: ProjectConfigStore
let ran: Array<{ cwd: string; sessionId: string }>
let imports: WorkbenchImports

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { stdio: 'pipe' })
function repo(name: string): string {
  const dir = path.join(root, name)
  mkdirSync(dir)
  git(dir, 'init', '-q')
  git(dir, 'commit', '-qm', 'Initial', '--allow-empty')
  return dir
}

// Stands in for SessionImports: the nearest root holds the session.
const sessions = {
  listWithin: async (roots: ReadonlyMap<string, string>): Promise<ExternalSession[]> => ran.flatMap(({ cwd, sessionId }) => {
    const nearest = [...roots.keys()].filter((each) => cwd === each || cwd.startsWith(each + path.sep)).sort((a, b) => b.length - a.length)[0]
    return nearest === undefined ? [] : [{ agent: 'claude' as const, sessionId, cwd, projectGroupPath: roots.get(nearest), title: sessionId, firstPrompt: '', startedAt: 1, updatedAt: 1, status: 'new' as const, conversationId: null, problem: null }]
  })
}

const orcaDir = () => path.join(home, 'Library', 'Application Support', 'orca')
function orcaDatabase(repos: unknown): string {
  const profile = path.join(orcaDir(), 'profiles', 'local-default')
  mkdirSync(profile, { recursive: true })
  const file = path.join(profile, 'profile-state.db')
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE profile_state_documents (domain TEXT PRIMARY KEY, payload TEXT NOT NULL)')
  db.prepare('INSERT INTO profile_state_documents VALUES (?, ?)').run('repos', JSON.stringify(repos))
  db.close()
  return file
}
function t3Database(rows: Array<{ root: string; title?: string; scripts?: unknown; deleted?: string }>, name = 'statev2.sqlite'): void {
  const folder = path.join(home, '.t3', 'userdata')
  mkdirSync(folder, { recursive: true })
  const db = new DatabaseSync(path.join(folder, name))
  db.exec('CREATE TABLE projection_projects (project_id TEXT, title TEXT, workspace_root TEXT, scripts_json TEXT, updated_at TEXT, deleted_at TEXT)')
  for (const row of rows) db.prepare('INSERT INTO projection_projects VALUES (?, ?, ?, ?, ?, ?)').run(row.root, row.title ?? 'T3', row.root, JSON.stringify(row.scripts ?? []), '2026-12-01T00:00:00.000Z', row.deleted ?? null)
  db.close()
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-workbench-')))
  home = path.join(root, 'home')
  mkdirSync(home)
  const file = path.join(root, 'antumi.db')
  tasks = new TaskStore(file)
  projects = new ProjectRegistry(file)
  configs = new ProjectConfigStore(path.join(root, 'trust.json'))
  ran = []
  imports = new WorkbenchImports(projects, configs, sessions, workbenchSources({ home, env: {}, platform: 'darwin' }))
})
afterEach(() => {
  projects.close()
  tasks.close()
  rmSync(root, { recursive: true, force: true })
})

describe('WorkbenchImports', () => {
  it('finds only the apps that keep data, not a folder left behind', async () => {
    const orca = { id: 'orca', name: 'Orca', directory: orcaDir() }
    mkdirSync(path.join(orcaDir(), 'profiles', 'local-default'), { recursive: true })
    mkdirSync(path.join(home, '.t3', 'userdata'), { recursive: true })
    expect(await imports.detect()).toEqual([])
    orcaDatabase([])
    expect(await imports.detect()).toEqual([orca])
    t3Database([], 'state.sqlite')
    expect(await imports.detect()).toEqual([orca, { id: 't3code', name: 'T3 Code', directory: path.join(home, '.t3', 'userdata') }])
    await expect(imports.preview('nope')).rejects.toThrow('nope')
  })

  it('previews Orca projects with their setup, state and sessions, and leaves nothing beside its database', async () => {
    const [app, known, gone] = [repo('app'), repo('known'), path.join(root, 'gone')]
    const worktree = path.join(root, 'elsewhere', 'app-fix')
    git(app, 'worktree', 'add', '-qb', 'fix', worktree)
    projects.remember([known])
    const file = orcaDatabase([
      { path: app, displayName: 'App', addedAt: 3, hookSettings: { scripts: { setup: 'cp $ORCA_ROOT_PATH/.env .\npnpm i', archive: '' } } },
      { path: known, displayName: 'Known', addedAt: 2 },
      { path: gone, displayName: 'Gone', addedAt: 1 },
      { path: '/srv/remote', displayName: 'Remote', connectionId: 'ssh-1' },
      { path: '/srv/other', displayName: 'Other', executionHostId: 'ssh:box' },
      { nonsense: true }
    ])
    ran = [{ cwd: app, sessionId: 'main' }, { cwd: path.join(worktree, 'src'), sessionId: 'tree' }, { cwd: root, sessionId: 'outside' }]
    const before = readdirSync(path.dirname(file))
    const preview = await imports.preview('orca')
    expect(preview).toMatchObject({ remote: 2, unread: [] })
    expect(preview.projects.map(({ name, status }) => [name, status])).toEqual([['App', 'new'], ['Known', 'added'], ['Gone', 'missing']])
    expect(preview.projects[0]!.setup).toEqual({ command: 'cp $ORCA_ROOT_PATH/.env .\npnpm i', variables: ['ORCA_ROOT_PATH'], problem: null })
    expect(preview.projects[0]!.sessions.map((session) => session.sessionId)).toEqual(['main', 'tree'])
    expect(readdirSync(path.dirname(file))).toEqual(before)
  })

  it('reads what a running app has not yet written back to its database', async () => {
    const app = repo('app')
    const db = new DatabaseSync(orcaDatabase([]))
    db.prepare('UPDATE profile_state_documents SET payload = ?').run(JSON.stringify([{ path: app, displayName: 'App' }]))
    try {
      expect((await imports.preview('orca')).projects.map((project) => project.path)).toEqual([app])
    } finally {
      db.close()
    }
  })

  it('follows the policy that says whose setup Orca runs', async () => {
    const dirs = ['shared', 'local', 'both', 'default'].map(repo)
    for (const dir of dirs) writeFileSync(path.join(dir, 'orca.yaml'), 'scripts:\n  setup: |\n    team\n')
    const hooks = (commandSourcePolicy?: string) => ({ commandSourcePolicy, scripts: { setup: 'mine' } })
    orcaDatabase([
      { path: dirs[0], addedAt: 4, hookSettings: hooks('shared-only') }, { path: dirs[1], addedAt: 3, hookSettings: hooks('local-only') },
      { path: dirs[2], addedAt: 2, hookSettings: hooks('run-both') }, { path: dirs[3], addedAt: 1 }
    ])
    expect((await imports.preview('orca')).projects.map((project) => project.setup?.command)).toEqual(['team', 'mine', 'team\nmine', 'team'])
  })

  it('reads the JSON file of an Orca from before its database, and names a profile it cannot read', async () => {
    const app = repo('app')
    mkdirSync(orcaDir(), { recursive: true })
    writeFileSync(path.join(orcaDir(), 'orca-data.json'), JSON.stringify({ repos: [{ path: app, displayName: 'App' }] }))
    expect((await imports.detect()).map(({ id }) => id)).toEqual(['orca'])
    expect((await imports.preview('orca')).projects.map((project) => project.name)).toEqual(['App'])
    writeFileSync(path.join(orcaDir(), 'orca-data.json'), '{broken')
    expect(await imports.preview('orca')).toEqual({ projects: [], remote: 0, unread: [orcaDir()] })
  })

  it('previews T3 Code projects, without deleted ones or those of the database it replaced', async () => {
    const [app, file] = [repo('app'), repo('file')]
    writeFileSync(path.join(file, 't3.json'), JSON.stringify({ scripts: [{ name: 'Install', command: 'bun i', runOnWorktreeCreate: true }] }))
    t3Database([
      { root: app, title: 'App', scripts: [{ id: 'a', name: 'Dev', command: 'pnpm dev', runOnWorktreeCreate: false }, { id: 'b', name: 'Setup', command: 'pnpm i', runOnWorktreeCreate: true }] },
      { root: file, title: 'File' }, { root: '/old', deleted: '2026-11-01' }
    ])
    t3Database([{ root: '/older' }], 'state.sqlite')
    const { projects: found } = await imports.preview('t3code')
    expect(found.map(({ name, setup }) => [name, setup?.command])).toEqual([['App', 'pnpm i'], ['File', 'bun i']])
  })

  it('says a database whose tables it does not know is unread', async () => {
    const folder = path.join(home, '.t3', 'userdata')
    mkdirSync(folder, { recursive: true })
    new DatabaseSync(path.join(folder, 'statev2.sqlite')).close()
    writeFileSync(path.join(folder, 'statev2.sqlite'), 'not a database at all')
    expect(await imports.preview('t3code')).toMatchObject({ projects: [], unread: [path.join(folder, 'statev2.sqlite')] })
  })

  it('does not take the sessions of a whole repository for a folder inside it', async () => {
    const mono = repo('mono')
    const inner = path.join(mono, 'packages', 'web')
    mkdirSync(inner, { recursive: true })
    orcaDatabase([{ path: inner, displayName: 'web' }])
    ran = [{ cwd: mono, sessionId: 'root' }, { cwd: inner, sessionId: 'web' }]
    expect((await imports.preview('orca')).projects[0]!.sessions.map((session) => session.sessionId)).toEqual(['web'])
  })

  it('offers the chosen projects below the ones in use, and writes setups that still have to be trusted', async () => {
    const [app, full, used] = [repo('app'), repo('full'), repo('used')]
    projects.remember([used])
    mkdirSync(path.join(app, '.antumi'))
    writeFileSync(path.join(app, '.antumi', 'project.json'), JSON.stringify({ copy: ['.env'] }))
    await configs.write(full, { setup: 'own' })
    orcaDatabase([app, full, path.join(root, 'gone')].map((dir, index) => ({ path: dir, addedAt: 10 - index, hookSettings: { scripts: { setup: 'pnpm i' } } })))
    const result = await imports.import('orca', [app, path.join(root, 'gone')], [app, full])
    expect(result).toMatchObject({ projects: [app], setups: [app], failed: [{ path: full }] })
    expect(projects.recent()).toEqual([used, app])
    expect(JSON.parse(readFileSync(path.join(app, '.antumi', 'project.json'), 'utf8'))).toEqual({ copy: ['.env'], setup: 'pnpm i' })
    await expect(configs.requireTrusted([app])).rejects.toMatchObject({ reason: 'project-config-untrusted' })
    expect(await configs.info(full)).toMatchObject({ config: { setup: 'own' }, trusted: true })
    expect((await imports.preview('orca')).projects.map(({ status, setup }) => [status, setup?.problem])).toEqual([['added', 'configured'], ['new', 'configured'], ['missing', undefined]])
  })

  it('refuses a path the app does not have', async () => {
    const stray = repo('stray')
    orcaDatabase([])
    await expect(imports.import('orca', [], [stray])).rejects.toThrow(stray)
    expect(existsSync(path.join(stray, '.antumi'))).toBe(false)
  })
})
