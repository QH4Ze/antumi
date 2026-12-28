import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Task, type Conversation, type PullRequestLink } from '@antumi/protocol'
import { ConversationStore } from './conversation-store'
import { GitFavoriteStore } from './git-favorite-store'
import { GitService } from './git-service'
import { GitHubClient } from './github-client'
import { pullNumberIn } from './pull-request-owner'
import { linksFor } from './pull-request-readers'
import { PullRequestService, type PullRequestChat } from './pull-request-service'
import { PullRequestStore } from './pull-request-store'
import { MIGRATIONS, TaskStore } from './task-store'

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const SHA = 'a'.repeat(40)
const pull = (overrides: Record<string, unknown> = {}) => ({
  number: 7, html_url: 'https://github.com/o/r/pull/7', state: 'open', draft: false, title: 'Fix it',
  head: { sha: SHA, ref: 'fix/it', repo: { owner: { login: 'o' } } }, base: { ref: 'main' },
  mergeable: null, merged_at: null, updated_at: '2026-12-25T10:00:00Z', ...overrides
})
type Call = { path: string; method: string }

describe('pull requests of plain conversations', () => {
  let root: string
  let repo: string
  let tasks: TaskStore
  let conversations: ConversationStore
  let favorites: GitFavoriteStore
  let store: PullRequestStore
  let service: PullRequestService
  let chat: Conversation
  let now: number
  let calls: Call[]
  let pulls: ReturnType<typeof pull>[]
  let task: Task | null
  const sent = vi.fn<PullRequestChat['send']>(async () => {})
  const ready = vi.fn<PullRequestChat['ready']>(async () => {})
  const changed = vi.fn<(owner: string, links: PullRequestLink[]) => void>()

  const commit = (name: string) => { writeFileSync(path.join(repo, name), `${name}\n`); git(repo, 'add', '--', name); git(repo, 'commit', '-q', '-m', name) }
  const lookups = () => calls.filter((call) => call.method === 'GET' && call.path.includes('/pulls?head=')).length

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-pr-conversation-')))
    repo = path.join(root, 'repo')
    const remote = path.join(root, 'origin.git')
    git(root, 'init', '-q', '--bare', '-b', 'main', remote)
    git(root, 'init', '-q', '-b', 'main', repo)
    git(repo, 'config', 'user.name', 'T'); git(repo, 'config', 'user.email', 't@example.com')
    git(repo, 'remote', 'add', 'origin', 'git@github.com:o/r.git')
    git(repo, 'config', `url.${remote}.insteadOf`, 'git@github.com:o/r.git')
    commit('base.txt')
    git(repo, 'push', '-q', '-u', 'origin', 'main')
    const file = path.join(root, 'antumi.db')
    tasks = new TaskStore(file)
    conversations = new ConversationStore(file)
    favorites = new GitFavoriteStore(file)
    store = new PullRequestStore(file)
    chat = conversations.create('claude', repo, [repo])
    task = null
    now = 1_000_000_000
    calls = []
    pulls = [pull()]
    for (const mock of [sent, ready, changed]) mock.mockClear()
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const url = new URL(String(input))
      const call = { path: url.pathname + url.search, method: init?.method ?? 'GET' }
      calls.push(call)
      if (url.pathname === '/repos/o/r') return Response.json({ default_branch: 'main' })
      if (url.pathname.endsWith('/pulls') && call.method === 'POST') return Response.json(pull({ number: 8, html_url: 'https://github.com/o/r/pull/8' }), { status: 201 })
      if (url.pathname.endsWith('/pulls')) return Response.json(pulls)
      if (url.pathname.endsWith('/pulls/7')) return Response.json(pulls[0])
      if (url.pathname.includes('/check-runs')) return Response.json({ check_runs: [{ id: 1, name: 'unit', status: 'completed', conclusion: 'failure', html_url: null, completed_at: null }] })
      if (url.pathname.endsWith('/status')) return Response.json({ statuses: [] })
      return Response.json([])
    }
    const taskService = { get: (id: string) => { if (task?.id !== id) throw new Error('task missing'); return task }, list: () => [], isLaunching: () => false }
    const client = new GitHubClient({ credentialsFor: () => [] }, { ghAccounts: async () => [{ login: null, token: 'fake' }], fetch, now: () => now })
    const gitService = new GitService(taskService, { get: (id) => conversations.get(id)!, listAll: () => conversations.list(), recordGitChange: () => {}, isGitPending: () => false }, favorites)
    service = new PullRequestService(taskService, gitService, store, client, {
      now: () => now, changed, conversation: (id) => conversations.get(id),
      chat: { outside: () => {}, turnOver: () => true, resumeChat: async () => {}, ready, send: sent, putText: async () => '/tmp/x.md' }
    })
  })
  afterEach(() => { service.stop(); store.close(); favorites.close(); conversations.close(); tasks.close(); rmSync(root, { recursive: true, force: true }) })

  it('asks the host nothing on the default branch, nor on one never pushed', async () => {
    await service.discover(chat.id)
    git(repo, 'switch', '-q', '-c', 'fix/it')
    commit('fix.txt')
    await service.discover(chat.id)
    expect(calls).toEqual([])
  })

  it('finds the branch\'s pull request, once per throttle, and after a turn only where the branch moved', async () => {
    pulls = []
    git(repo, 'switch', '-q', '-c', 'fix/it')
    commit('fix.txt')
    git(repo, 'push', '-q', 'origin', 'fix/it')
    await service.discover(chat.id)
    await service.discover(chat.id)
    expect(lookups()).toBe(1)
    now += 3 * 60_000
    await service.discover(chat.id, true)
    expect(lookups()).toBe(1)
    commit('more.txt')
    pulls = [pull()]
    await service.discover(chat.id, true)
    expect(lookups()).toBe(2)
    expect(service.list(chat.id)).toMatchObject([{ taskId: chat.id, of: 'conversation', found: true, number: 7, headBranch: 'fix/it' }])
    // It has one now, so opening the chat again asks nothing more.
    now += 3 * 60_000
    await service.discover(chat.id)
    expect(lookups()).toBe(2)
  })

  it('follows the branch from a found pull request to the next, but keeps one the user added', async () => {
    git(repo, 'switch', '-q', '-c', 'fix/it')
    git(repo, 'push', '-q', 'origin', 'fix/it')
    await service.discover(chat.id)
    git(repo, 'switch', '-q', '-c', 'fix/other')
    git(repo, 'push', '-q', 'origin', 'fix/other')
    pulls = [pull({ number: 9, html_url: 'https://github.com/o/r/pull/9', head: { sha: SHA, ref: 'fix/other', repo: { owner: { login: 'o' } } } })]
    now += 3 * 60_000
    await service.discover(chat.id)
    expect(service.list(chat.id)).toMatchObject([{ number: 9 }])
    pulls = [pull()]
    await service.add(chat.id, 'https://github.com/o/r/pull/7/files')
    now += 3 * 60_000
    const before = lookups()
    await service.discover(chat.id)
    expect(lookups()).toBe(before)
    expect(service.list(chat.id)[0]).toMatchObject({ number: 7 })
    expect(service.list(chat.id)[0]).not.toHaveProperty('found')
  })

  it('never attaches again one the user removed', async () => {
    git(repo, 'switch', '-q', '-c', 'fix/it')
    git(repo, 'push', '-q', 'origin', 'fix/it')
    await service.discover(chat.id)
    service.unlink(chat.id, repo)
    now += 3 * 60_000
    await service.discover(chat.id)
    expect(service.list(chat.id)).toEqual([])
  })

  it('refuses a link to a repo the conversation is not in', async () => {
    await expect(service.add(chat.id, 'https://github.com/o/elsewhere/pull/7')).rejects.toMatchObject({ reason: 'pull-request-link-elsewhere' })
    await expect(service.add(chat.id, 'not a link')).rejects.toMatchObject({ reason: 'pull-request-link-elsewhere' })
    expect(calls).toEqual([])
  })

  it('opens one from the conversation\'s branch, pushing it first', async () => {
    pulls = []
    git(repo, 'switch', '-q', '-c', 'fix/it')
    expect((await service.check(chat.id))[0]).toMatchObject({ blocker: 'no-commits' })
    commit('fix.txt')
    expect((await service.check(chat.id))[0]).toMatchObject({ blocker: null, base: 'main', needsPush: true })
    const link = await service.create({ taskId: chat.id, repoPath: repo, base: 'main', title: 'Fix', body: '', draft: false, from: 'fix/it' })
    expect(link).toMatchObject({ of: 'conversation', number: 8 })
    expect(git(repo, 'rev-parse', 'refs/remotes/origin/fix/it')).toBe(git(repo, 'rev-parse', 'HEAD'))
  })

  it('fetches a pull request two conversations have once, for both', async () => {
    const other = conversations.create('codex', repo, [repo])
    await service.add(chat.id, 'https://github.com/o/r/pull/7')
    await service.add(other.id, 'https://github.com/o/r/pull/7')
    calls = []
    now += 60_000
    await service.refresh(chat.id)
    expect(calls.filter((call) => call.path.endsWith('/pulls/7'))).toHaveLength(1)
    expect(service.list(other.id)[0]?.fetchedAt).toBe(now)
    expect(service.list(chat.id)[0]?.fetchedAt).toBe(now)
  })

  it('asks about a watched pull request more often, and most while its checks run', async () => {
    await service.add(chat.id, 'https://github.com/o/r/pull/7')
    const link = service.list(chat.id)[0]!
    const timers: number[] = []
    const real = globalThis.setTimeout
    const record = { baseline: { sha: SHA, failed: [], passed: false, conflict: false, said: {} }, sending: null, fixes: 0, talks: 0, paused: null, head: SHA, turn: null, unread: 0, autoPush: false, pushFailed: null }
    const spy = () => vi.spyOn(globalThis, 'setTimeout').mockImplementation((run, ms, ...rest) => { timers.push(ms ?? 0); return real(run, ms, ...rest) })
    try {
      const wait = () => { const watching = spy(); service.start(); service.watchChanged(chat.id); service.stop(); watching.mockRestore(); return timers.at(-1) }
      expect(wait()).toBe(5 * 60_000)
      store.putWatch({ owner: chat.id, repoPath: repo, number: 7, record })
      expect(wait()).toBe(2 * 60_000)
      store.put({ ...link, status: { ...link.status!, checks: [{ id: 'run:1', name: 'unit', state: 'running', url: null, completedAt: null }] } })
      expect(wait()).toBe(30_000)
      store.put({ ...link, status: { ...link.status!, state: 'merged' } })
      timers.length = 0
      expect(wait()).toBeUndefined()
    } finally { vi.restoreAllMocks() }
  })

  it('hands failed checks to the conversation\'s agent, readying one that is not running', async () => {
    await service.add(chat.id, 'https://github.com/o/r/pull/7')
    expect(await service.handoff(chat.id, repo, 'checks', ['run:1'])).toBeNull()
    expect(ready).toHaveBeenCalledWith(chat.id)
    expect(sent).toHaveBeenCalledWith(chat.id, expect.stringContaining('- unit'))
  })

  it('gives the task what its conversation had before it became one, and no client that cannot read it a plain one', async () => {
    await service.add(chat.id, 'https://github.com/o/r/pull/7')
    expect(linksFor({ reads: new Set() }, service.listAll())).toEqual([])
    expect(linksFor({ reads: new Set(['pull-request-conversations']) }, service.listAll())).toHaveLength(1)
    task = Task.parse({ ...tasks.create('T'), status: 'running', conversationId: chat.id, repos: [] })
    service.taskChanged(task)
    expect(service.list(task.id)).toMatchObject([{ taskId: task.id, number: 7 }])
    expect(service.list(task.id)[0]).not.toHaveProperty('of')
    expect(store.list(chat.id)).toEqual([])
    expect(linksFor({ reads: new Set() }, service.listAll())).toHaveLength(1)
  })

  it('follows no pull request of a conversation put away', async () => {
    vi.useFakeTimers()
    try {
      await service.add(chat.id, 'https://github.com/o/r/pull/7')
      calls = []
      conversations.setArchived(chat.id, true)
      service.start()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })

  it('refuses one others opened to have work done', () => {
    const helper = conversations.create('claude', repo, [repo], undefined, {}, null, null, null, chat.id)
    expect(() => service.owner(helper.id)).toThrow(expect.objectContaining({ reason: 'pull-request-not-here' }))
    expect(() => service.owner(conversations.create('claude', root, []).id)).toThrow(expect.objectContaining({ reason: 'pull-request-not-here' }))
  })
})

describe('the move to conversation pull requests', () => {
  it('keeps every link and every number cut loose as they were', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-pr-migration-'))
    try {
      const file = path.join(dir, 'antumi.db')
      const index = MIGRATIONS.findIndex((sql) => sql.includes('CREATE TABLE conversation_pull_requests'))
      const db = new DatabaseSync(file)
      new TaskStore(file).close()
      db.exec('DROP TABLE first_use; DROP TABLE pull_request_watches; DROP VIEW owned_pull_requests; DROP TABLE conversation_pull_requests')
      db.exec(`PRAGMA user_version = ${index}`)
      db.prepare("INSERT INTO tasks (id, title, status, agent, created_at, updated_at) VALUES ('t', 'T', 'review', 'claude', 0, 0)").run()
      const link = { taskId: 't', repoPath: '/a', repo: { host: 'github', owner: 'o', name: 'r' }, number: 3, url: 'https://github.com/o/r/pull/3', headBranch: 'b', base: 'main', status: null, problem: null, fetchedAt: null, refreshing: false }
      const insert = db.prepare('INSERT INTO pull_requests (task_id, repo_path, data, suppressed) VALUES (?, ?, ?, ?)')
      insert.run('t', '/a', JSON.stringify(link), '[1,2]')
      insert.run('t', '/b', '', '[4]')
      db.close()
      new TaskStore(file).close()
      const store = new PullRequestStore(file)
      expect(store.list('t')).toEqual([link])
      expect(store.suppressed('t', '/a')).toEqual([1, 2])
      expect(store.suppressed('t', '/b')).toEqual([4])
      store.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})

describe('pullNumberIn', () => {
  const github = { host: 'github', owner: 'o', name: 'r' } as const
  it('reads the number of a link to the repo, on its own host only', () => {
    expect(pullNumberIn(github, 'https://github.com/O/r/pull/12#discussion_r1')).toBe(12)
    expect(pullNumberIn(github, 'https://github.com/o/r/issues/12')).toBeNull()
    expect(pullNumberIn(github, 'https://evil.example/o/r/pull/12')).toBeNull()
    expect(pullNumberIn({ host: 'gitlab', owner: 'g/s', name: 'r', origin: 'https://git.example.com/gitlab' }, 'https://git.example.com/gitlab/g/s/r/-/merge_requests/3/diffs')).toBe(3)
    expect(pullNumberIn({ host: 'cnb', owner: 'g', name: 'r', origin: 'https://cnb.cool' }, 'https://cnb.cool/g/r/-/pulls/4')).toBe(4)
  })
})
