import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PULL_REQUEST_WATCH_PREFIX, type Conversation, type PullRequestCheck, type PullRequestComment, type PullRequestLink, type PullRequestNote, type PullRequestStatus, type SourceDelivery } from '@antumi/protocol'
import { ConversationStore } from './conversation-store'
import { conversationOwner } from './pull-request-owner'
import { PullRequestStore } from './pull-request-store'
import { PullRequestWatcher, type WatchedPulls } from './pull-request-watcher'
import { Rejection } from './rejection'
import { TaskStore } from './task-store'

const MIN = 60_000
const check = (name: string, state: PullRequestCheck['state']): PullRequestCheck => ({ id: name, name, state, url: null, completedAt: null })
const comment = (id: string, body = 'please rename it', author = 'ana'): PullRequestComment => ({ id, author, path: null, line: null, body, url: 'https://github.com/o/r/pull/7', association: 'MEMBER', resolved: null, createdAt: 1 })
const FAILED = [check('unit', 'failure'), check('lint', 'failure')]

describe('watching a pull request', () => {
  let root: string
  let tasks: TaskStore
  let conversations: ConversationStore
  let store: PullRequestStore
  let watcher: PullRequestWatcher
  let chat: Conversation
  // What the host has, and how the chat is.
  let host: PullRequestStatus
  let idle: boolean
  let allowed: boolean
  let local: string
  let foreign: Set<string>
  let refuse: (() => unknown) | null
  let receipts: Map<string, SourceDelivery['state']>
  let sent: { id: string; text: string; ref: string }[]
  let outside: string[]
  let notes: { id: string; note: PullRequestNote }[]
  let pushed: string[]
  let pushFails: unknown

  const link = (id = chat.id) => store.get(id, root)
  const record = (id = chat.id) => store.watch(id, root)?.record
  const events = () => notes.map(({ note }) => note.paused ?? note.event)
  const put = (id: string, status = host) => store.put({ taskId: id, of: 'conversation', repoPath: root, repo: { host: 'github', owner: 'o', name: 'r' }, number: 7, url: 'https://github.com/o/r/pull/7', headBranch: 'fix/it', base: 'main', status, problem: null, fetchedAt: Date.now(), refreshing: false })
  const flush = () => vi.advanceTimersByTimeAsync(0)
  // The host changes, and core's next poll sees it.
  const poll = async (change: Partial<PullRequestStatus> = {}) => {
    host = { ...host, ...change }
    for (const each of store.all()) { put(each.taskId); const now = link(each.taskId); if (now) watcher.seen(now) }
    await flush()
  }
  const settle = async (ms = 20_000) => { await vi.advanceTimersByTimeAsync(ms) }
  const make = () => {
    const pulls: WatchedPulls = {
      owner: (id) => { const conversation = conversations.get(id); if (!conversation) throw new Rejection('conversation-not-found'); return conversationOwner(conversation) },
      fresh: async (each) => { put(each.taskId); const now = link(each.taskId) ?? each; watcher.seen(now); return now },
      accounts: async () => ['me'],
      failedChecks: async (each, ids) => (each.status?.checks ?? []).filter(({ id }) => ids.has(id)).map((each) => ({ ...each, log: `${each.name}: expected 1` })),
      pushesTo: async () => true,
      same: () => store.all(),
      changed: () => {},
      push: async (_target, branch) => { if (pushFails) throw pushFails; pushed.push(branch); host = { ...host, headSha: local } }
    }
    return new PullRequestWatcher(store, pulls, {
      allowed: () => allowed,
      idle: () => idle,
      outside: (id) => { outside.push(id) },
      wake: async ({ conversationId }, text, ref) => {
        const failure = refuse?.()
        if (failure) throw failure
        sent.push({ id: conversationId ?? '', text, ref })
        receipts.set(ref, 'submitted')
      },
      receipt: (_id, ref) => receipts.get(ref) ?? null,
      note: (id, _item, note) => { notes.push({ id, note }) },
      putText: async () => '/tmp/news.md'
    }, { branchHead: async () => local, contains: async (_dir, _branch, sha) => !foreign.has(sha), branch: async () => 'fix/it', count: async () => 1 })
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000_000 })
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-pr-watch-')))
    const file = path.join(root, 'antumi.db')
    tasks = new TaskStore(file)
    conversations = new ConversationStore(file)
    store = new PullRequestStore(file)
    chat = conversations.create('claude', root, [root])
    host = { state: 'open', draft: false, title: 'Fix it', headSha: 'sha1', base: 'main', mergeable: 'mergeable', checks: [check('unit', 'running')], reviews: [], comments: [], mergedAt: null, updatedAt: 1 }
    idle = allowed = true
    local = 'sha1'
    foreign = new Set()
    refuse = pushFails = null
    receipts = new Map(); sent = []; outside = []; notes = []; pushed = []
    put(chat.id)
    watcher = make()
  })
  afterEach(() => { watcher.stop(); store.close(); conversations.close(); tasks.close(); vi.useRealTimers(); rmSync(root, { recursive: true, force: true }) })

  const start = async (options?: { autoPush?: boolean; byAgent?: boolean }) => { const watched = await watcher.set(chat.id, root, true, options); await flush(); return watched }

  it('is off until turned on, never pushing unless asked to', async () => {
    await poll({ checks: FAILED })
    await settle(10 * MIN)
    expect(sent).toEqual([])
    expect(link()?.watch).toBeUndefined()
    expect((await start()).watch).toEqual({ autoPush: false, paused: null, unread: 0, pushError: null })
  })

  it('wakes once for all the checks that failed, once they are over and stay so', async () => {
    await start()
    await poll({ checks: [check('unit', 'failure'), check('lint', 'running')] })
    await settle(5 * MIN)
    expect(sent).toEqual([])
    await poll({ checks: FAILED })
    expect(sent).toEqual([])
    await settle()
    expect(sent).toHaveLength(1)
    expect(sent[0]?.ref.startsWith(PULL_REQUEST_WATCH_PREFIX)).toBe(true)
    expect(sent[0]?.text).toMatch(/<untrusted-source>[\s\S]*unit: expected 1[\s\S]*lint: expected 1[\s\S]*<\/untrusted-source>/)
    expect(notes[0]?.note).toMatchObject({ event: 'checks-failed', count: 2, names: ['unit', 'lint'] })
    for (let i = 0; i < 5; i++) { await poll(); await settle(2 * MIN) }
    expect(sent).toHaveLength(1)
  })

  it('does not take checks for over when a job comes after those it needs', async () => {
    await start()
    await poll({ checks: [check('unit', 'failure')] })
    await settle(5_000)
    await poll({ checks: [check('unit', 'failure'), check('deploy', 'queued')] })
    await settle(MIN)
    expect(sent).toEqual([])
  })

  it('says nothing to the agent of passing, merging and closing, only in the chat', async () => {
    await start()
    await poll({ checks: [check('unit', 'success')] })
    await poll()
    await poll({ state: 'merged' })
    await settle(10 * MIN)
    expect(sent).toEqual([])
    expect(events()).toEqual(['checks-passed', 'merged'])
    expect(record()).toBeUndefined()
    await poll({ state: 'open' })
    await start()
    await poll({ state: 'closed' })
    expect(events().at(-1)).toBe('closed')
    expect(link()?.watch).toBeUndefined()
  })

  it('gathers comments for a minute after the last, five at most, showing them meanwhile', async () => {
    await start()
    await poll({ comments: [comment('1')] })
    expect(link()?.watch?.unread).toBe(1)
    await settle(50_000)
    await poll({ comments: [comment('1'), comment('2', 'and this', 'bo')] })
    await settle(50_000)
    expect(sent).toEqual([])
    await settle(10_000)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).toContain('and this')
    expect(notes[0]?.note).toMatchObject({ event: 'comments', count: 2, names: ['ana', 'bo'] })
    expect(link()?.watch?.unread).toBe(0)
    const from = Date.now()
    let id = 3
    while (sent.length === 1 && Date.now() - from < 10 * MIN) { await poll({ comments: [...host.comments, comment(String(id++))] }); await settle(30_000) }
    expect(Date.now() - from).toBeLessThanOrEqual(5 * MIN + 30_000)
  })

  it('does not wake for the user\'s own comments', async () => {
    await start()
    await poll({ comments: [comment('1', 'note to self', 'Me')] })
    await settle(10 * MIN)
    expect(sent).toEqual([])
  })

  it('tells of a conflict once', async () => {
    await start()
    await poll({ mergeable: 'conflicting' })
    await poll({ mergeable: 'unknown' })
    await poll({ mergeable: 'conflicting' })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).toContain('origin/main')
    expect(events()).toEqual(['conflict'])
    // All in Antumi's own words, so what the agent remembers from here on is not held.
    expect(outside).toEqual([])
  })

  it('waits for a busy chat, then says all that is new in one message', async () => {
    await start()
    idle = false
    await poll({ checks: FAILED })
    await settle(MIN)
    await poll({ comments: [comment('1')] })
    await settle(2 * MIN)
    await poll({ mergeable: 'conflicting' })
    expect(sent).toEqual([])
    idle = true
    watcher.turnEnded(chat.id, true)
    await flush()
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).toMatch(/2 项检查失败、1 条新的评论或评审、与 main 有冲突/)
    expect(events()).toEqual(['checks-failed', 'comments', 'conflict'])
    expect(outside).toEqual([chat.id])
  })

  it('looks at the host again before it speaks', async () => {
    await start()
    idle = false
    await poll({ checks: FAILED })
    await settle(2 * MIN)
    host = { ...host, headSha: 'sha2', checks: [check('unit', 'running')] }
    idle = true
    watcher.turnEnded(chat.id, true)
    await settle(MIN)
    expect(sent).toEqual([])
  })

  it('pauses after three fixes that still fail, and goes on once the user says something', async () => {
    await start()
    for (const sha of ['a', 'b', 'c', 'd', 'e']) { await poll({ headSha: sha, checks: [check('unit', 'running')] }); await poll({ checks: FAILED }); await settle() }
    expect(sent).toHaveLength(3)
    expect(link()?.watch?.paused).toBe('fixes')
    expect(events().filter((event) => event === 'fixes')).toHaveLength(1)
    watcher.userSpoke(chat.id)
    await settle()
    expect(link()?.watch?.paused).toBeNull()
    expect(sent).toHaveLength(4)
  })

  it('counts fixes anew once the checks pass', async () => {
    await start()
    for (const sha of ['a', 'b', 'c']) { await poll({ headSha: sha, checks: FAILED }); await settle() }
    await poll({ headSha: 'd', checks: [check('unit', 'success')] })
    await poll({ headSha: 'e', checks: FAILED })
    await settle()
    expect(sent).toHaveLength(4)
    expect(link()?.watch?.paused).toBeNull()
  })

  it('pauses after five wake-ups in a row for comments alone', async () => {
    await start()
    for (let i = 1; i <= 7; i++) { await poll({ comments: [...host.comments, comment(String(i))] }); await settle(MIN) }
    expect(sent).toHaveLength(5)
    expect(link()?.watch).toMatchObject({ paused: 'comments', unread: 2 })
    watcher.userSpoke(chat.id)
    await settle(MIN)
    expect(sent).toHaveLength(6)
  })

  it('pauses when somebody else pushed to the branch', async () => {
    await start()
    foreign.add('theirs')
    await poll({ headSha: 'theirs', checks: FAILED })
    await settle(5 * MIN)
    expect(sent).toEqual([])
    expect(events()).toEqual(['others-pushed'])
    watcher.userSpoke(chat.id)
    await settle()
    expect(sent).toHaveLength(1)
  })

  it('stops with the switch, the chat put away or gone, and an agent that may not be woken', async () => {
    await start()
    await watcher.set(chat.id, root, false)
    expect(link()?.watch).toBeUndefined()
    await start()
    watcher.ended(chat.id)
    expect(link()?.watch).toBeUndefined()
    await start()
    allowed = false
    await poll({ checks: FAILED })
    await settle(5 * MIN)
    expect(link()?.watch).toBeUndefined()
    await expect(watcher.set(chat.id, root, true)).rejects.toMatchObject({ reason: 'pull-request-watch-unavailable' })
    expect(sent).toEqual([])
  })

  it('stops for a link replaced by another pull request', async () => {
    await start()
    const before = link()
    if (before) store.put({ ...before, number: 8 })
    expect(link()?.watch).toBeUndefined()
    watcher.turnEnded(chat.id, true)
    await poll({ checks: FAILED })
    await settle(5 * MIN)
    expect(sent).toEqual([])
  })

  it('does not repeat what the user handed over themselves', async () => {
    await start()
    idle = false
    await poll({ checks: FAILED, comments: [comment('1')] })
    watcher.handedOver(chat.id, root, ['unit', 'lint'])
    idle = true
    await settle(2 * MIN)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.text).not.toContain('expected 1')
  })

  it('does not repeat one they handed over before the host told who wrote it', async () => {
    await start()
    const { association: _unsaid, ...unknown } = comment('1')
    await poll({ comments: [unknown] })
    watcher.handedOver(chat.id, root, ['1'])
    await poll({ comments: [comment('1')] })
    await settle(2 * MIN)
    expect(sent).toEqual([])
    await poll({ comments: [comment('1'), comment('2')] })
    await settle(2 * MIN)
    expect(sent).toHaveLength(1)
  })

  it('wakes one of two chats on a pull request; the user\'s switch moves it, the agent\'s does not', async () => {
    const other = conversations.create('claude', root, [root])
    put(other.id)
    await start({ autoPush: true })
    await expect(watcher.set(other.id, root, true, { byAgent: true })).rejects.toMatchObject({ reason: 'pull-request-watched-elsewhere' })
    await poll({ checks: FAILED })
    await settle()
    expect(sent.map(({ id }) => id)).toEqual([chat.id])
    await watcher.set(other.id, root, true)
    expect(link(chat.id)?.watch).toBeUndefined()
    expect(link(other.id)?.watch).toMatchObject({ autoPush: false })
  })

  it('lets no agent turn pushing on', async () => {
    await start({ byAgent: true, autoPush: true })
    expect(link()?.watch?.autoPush).toBe(false)
    await watcher.set(chat.id, root, true, { byAgent: true, autoPush: true })
    expect(link()?.watch?.autoPush).toBe(false)
  })

  describe('across a restart', () => {
    const restart = () => { watcher.stop(); watcher = make(); watcher.start() }

    it('sends what was kept but had not gone out, once', async () => {
      await start()
      refuse = () => { throw new Error('core died') }
      await poll({ checks: FAILED })
      await settle()
      expect(record()?.sending).not.toBeNull()
      const ref = record()?.sending?.ref
      refuse = null
      restart()
      await settle(MIN)
      expect(sent.map((each) => each.ref)).toEqual([ref])
      await poll()
      await settle(5 * MIN)
      expect(sent).toHaveLength(1)
      expect(events()).toEqual(['checks-failed'])
    })

    it('does not send again what did go out', async () => {
      await start()
      // It reached the agent, and core died before it knew.
      refuse = () => new Rejection('chat-busy')
      await poll({ checks: FAILED })
      await settle()
      receipts.set(record()?.sending?.ref ?? '', 'uncertain')
      refuse = null
      restart()
      await settle(5 * MIN)
      expect(sent).toEqual([])
      expect(record()).toMatchObject({ sending: null, fixes: 1, baseline: { failed: ['unit', 'lint'] } })
    })

    it('knows what it told of', async () => {
      await start()
      await poll({ checks: FAILED })
      await settle()
      restart()
      await poll()
      await settle(5 * MIN)
      expect(sent).toHaveLength(1)
    })
  })

  it('pauses when the agent cannot be woken, though not for being out of room', async () => {
    await start()
    refuse = () => new Rejection('agent-capacity')
    await poll({ checks: FAILED })
    await settle(10 * MIN)
    expect(link()?.watch?.paused).toBeNull()
    refuse = () => new Error('no such session')
    await settle(5 * MIN)
    expect(link()?.watch?.paused).toBe('undelivered')
    refuse = null
    watcher.userSpoke(chat.id)
    await settle()
    expect(sent).toHaveLength(1)
  })

  describe('pushing what a turn committed', () => {
    const turn = async (commits: string | null, completed = true) => {
      watcher.turnStarted(chat.id)
      await flush()
      if (commits) local = commits
      watcher.turnEnded(chat.id, completed)
      await flush()
    }

    it('pushes the branch after the turn, says so, and follows the new commit', async () => {
      await start({ autoPush: true })
      await turn('sha2')
      expect(pushed).toEqual(['fix/it'])
      expect(events()).toEqual(['pushed'])
      await poll({ checks: FAILED })
      await settle()
      expect(sent).toHaveLength(1)
    })

    it('pushes the commits of the turn it woke the agent for itself', async () => {
      await start({ autoPush: true })
      await poll({ checks: FAILED })
      await settle()
      local = 'sha2'
      watcher.turnEnded(chat.id, true)
      await flush()
      expect(pushed).toEqual(['fix/it'])
    })

    it('leaves alone what no turn committed, a turn cut short, and all of it while off', async () => {
      await start()
      await turn('sha2')
      await watcher.set(chat.id, root, true, { autoPush: true })
      await turn(null)
      await turn('sha3', false)
      expect(pushed).toEqual([])
    })

    it('shows a push that failed and tries no more until there is another commit', async () => {
      await start({ autoPush: true })
      pushFails = new Error('remote rejected')
      await turn('sha2')
      for (let i = 0; i < 5; i++) { await poll(); await settle(2 * MIN) }
      expect(link()?.watch?.pushError).toBe('remote rejected')
      expect(events()).toEqual(['push-failed'])
      pushFails = null
      await turn('sha3')
      expect(pushed).toEqual(['fix/it'])
      expect(link()?.watch?.pushError).toBeNull()
    })

    it('waits for a repository busy with something else', async () => {
      await start({ autoPush: true })
      pushFails = new Rejection('git-busy')
      await turn('sha2')
      expect(events()).toEqual([])
      pushFails = null
      await settle(30_000)
      expect(pushed).toEqual(['fix/it'])
    })

    it('does not push over commits the branch lacks, nor to one merged meanwhile', async () => {
      await start({ autoPush: true })
      foreign.add('theirs')
      host = { ...host, headSha: 'theirs' }
      await turn('sha2')
      expect(link()?.watch?.pushError).toContain('没有的提交')
      host = { ...host, headSha: 'sha2', state: 'merged' }
      await turn('sha3')
      expect(pushed).toEqual([])
    })
  })
})

describe('what it reads of git', () => {
  it('knows the branch\'s own commits, and only pushes the branch checked out', async () => {
    const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'antumi-pr-git-')))
    const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'fix/it'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@example.com')
    const commit = (name: string) => { writeFileSync(path.join(root, name), name); git('add', '--', name); git('commit', '-q', '-m', name); return git('rev-parse', 'HEAD') }
    const first = commit('a')
    commit('b')
    const file = path.join(root, '.git', 'antumi.db')
    const tasks = new TaskStore(file)
    const conversations = new ConversationStore(file)
    const store = new PullRequestStore(file)
    const chat = conversations.create('claude', root, [root])
    const status: PullRequestStatus = { state: 'open', draft: false, title: 'x', headSha: first, base: 'main', mergeable: 'mergeable', checks: [], reviews: [], comments: [], mergedAt: null, updatedAt: 1 }
    let link: PullRequestLink = { taskId: chat.id, of: 'conversation', repoPath: root, repo: { host: 'github', owner: 'o', name: 'r' }, number: 7, url: 'u', headBranch: 'fix/it', base: 'main', status, problem: null, fetchedAt: Date.now(), refreshing: false }
    store.put(link)
    const push = vi.fn(async () => {})
    const notes: PullRequestNote[] = []
    const watcher = new PullRequestWatcher(store, {
      owner: () => conversationOwner(chat), fresh: async () => store.get(chat.id, root) ?? link, accounts: async () => [], failedChecks: async () => [],
      pushesTo: async () => true, same: () => store.all(), changed: () => {}, push
    }, { allowed: () => true, idle: () => true, outside: () => {}, wake: async () => {}, receipt: () => null, note: (_id, _item, note) => { notes.push(note) }, putText: async () => '' })
    await watcher.set(chat.id, root, true, { autoPush: true })
    const turn = async (work: () => void) => {
      watcher.turnStarted(chat.id)
      await vi.waitFor(() => expect(store.watch(chat.id, root)?.record.turn).not.toBeNull(), { timeout: 10_000 })
      work()
      watcher.turnEnded(chat.id, true)
      await vi.waitFor(() => expect(store.watch(chat.id, root)?.record.turn).toBeNull(), { timeout: 10_000 })
    }
    await turn(() => { git('switch', '-q', '-c', 'other'); commit('c') })
    expect(push).not.toHaveBeenCalled()
    git('switch', '-q', 'fix/it')
    await turn(() => { commit('d') })
    expect(push).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(notes).toMatchObject([{ event: 'pushed', count: 2 }]), { timeout: 10_000 })
    link = { ...link, status: { ...status, headSha: 'f'.repeat(40) } }
    store.put(link)
    watcher.seen(store.get(chat.id, root) ?? link)
    await vi.waitFor(() => expect(notes.at(-1)).toMatchObject({ event: 'paused', paused: 'others-pushed' }), { timeout: 10_000 })
    watcher.stop(); store.close(); conversations.close(); tasks.close()
    rmSync(root, { recursive: true, force: true })
  }, 40_000)
})
