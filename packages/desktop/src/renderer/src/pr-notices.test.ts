import { describe, expect, it } from 'vitest'
import type { PullRequestLink, PullRequestStatus } from '@antumi/protocol'
import { prNoticesBetween } from './pr-notices'

const status = (overrides: Partial<PullRequestStatus> = {}): PullRequestStatus => ({
  state: 'open', draft: false, title: 'T', headSha: 'a'.repeat(40), base: 'main', mergeable: 'unknown', checks: [], reviews: [], comments: [], mergedAt: null, updatedAt: 0, ...overrides
})
const link = (status: PullRequestStatus | null, number = 7): PullRequestLink => ({
  taskId: 'task', repoPath: '/repo', repo: { host: 'github', owner: 'o', name: 'r' }, number, url: `https://github.com/o/r/pull/${number}`, headBranch: 'b', base: 'main', status, problem: null, fetchedAt: 1, refreshing: false
})
const tasks = { task: { title: 'Add PRs' } }
const failing = status({ checks: [{ id: 'run:1', name: 'test', state: 'failure', url: null, completedAt: null }] })

describe('prNoticesBetween', () => {
  it('tells of checks that start failing, once', () => {
    expect(prNoticesBetween({ task: [link(status())] }, { task: [link(failing)] }, tasks)).toEqual([{ title: 'Add PRs', body: 'PR #7 的检查失败', target: { kind: 'pullRequest', taskId: 'task' } }])
    expect(prNoticesBetween({ task: [link(failing)] }, { task: [link(failing)] }, tasks)).toEqual([])
    expect(prNoticesBetween({ task: [link(failing)] }, { task: [link(status({ checks: [{ id: 'run:1', name: 'test', state: 'failure', url: null, completedAt: null }, { id: 'run:2', name: 'lint', state: 'failure', url: null, completedAt: null }] }))] }, tasks)).toEqual([])
  })

  it('tells of a reviewer asking for changes, and of a merge', () => {
    const asked = status({ reviews: [{ id: 'review:1', author: 'ann', state: 'changes_requested', body: '', submittedAt: 0 }] })
    expect(prNoticesBetween({ task: [link(status())] }, { task: [link(asked)] }, tasks).map((notice) => notice.body)).toEqual(['ann 要求修改 PR #7'])
    expect(prNoticesBetween({ task: [link(asked)] }, { task: [link(status({ state: 'merged', mergedAt: 1 }))] }, tasks).map((notice) => notice.body)).toEqual(['PR #7 已合并'])
  })

  it('is silent for a pull request just linked, never fetched, or whose task is gone', () => {
    expect(prNoticesBetween({}, { task: [link(failing)] }, tasks)).toEqual([])
    expect(prNoticesBetween({ task: [link(null)] }, { task: [link(failing)] }, tasks)).toEqual([])
    expect(prNoticesBetween({ task: [link(status())] }, { task: [link(failing, 8)] }, tasks)).toEqual([])
    expect(prNoticesBetween({ task: [link(status())] }, { task: [link(failing)] }, {})).toEqual([])
  })

  it('tells of a watched one what its agent is not woken for, and of a plain conversation\'s only then', () => {
    const watch = { autoPush: false, paused: null, unread: 0, pushError: null }
    const passing = status({ checks: [{ id: 'run:1', name: 'test', state: 'success', url: null, completedAt: null }] })
    const chat = (state: PullRequestStatus, watched = true, paused: 'fixes' | null = null): PullRequestLink => ({ ...link(state), taskId: 'chat', of: 'conversation', ...(watched ? { watch: { ...watch, paused } } : {}) })
    const told = (before: PullRequestLink, after: PullRequestLink) => prNoticesBetween({ chat: [before] }, { chat: [after] }, tasks, { chat: { title: 'Fix it' } }).map((notice) => notice.body)
    expect(told(chat(status()), chat(failing))).toEqual([])
    expect(told(chat(status()), chat(passing))).toEqual(['#7 的检查全部通过'])
    expect(told(chat(failing), chat(failing, true, 'fixes'))).toEqual(['#7 已暂停，修了 3 次没过'])
    expect(told(chat(status()), chat(status({ state: 'closed' })))).toEqual(['#7 已关闭'])
    expect(told(chat(status()), chat(status({ state: 'merged', mergedAt: 1 }), false))).toEqual(['PR #7 已合并'])
    expect(told(chat(status(), false), chat(status({ state: 'merged', mergedAt: 1 }), false))).toEqual([])
  })
})
