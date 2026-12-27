import { beforeEach, expect, it } from 'vitest'
import { PullRequestLink, type PullRequestCheck, type PullRequestStatus } from '@antumi/protocol'
import { setLocale } from './i18n'
import { pullRequestHeadline } from './pull-request-headline'
import { pullRequestLine } from './pull-requests'

const check = (state: PullRequestCheck['state'], id = state): PullRequestCheck => ({ id, name: id, state, url: null, completedAt: null })
const link = (status: Partial<PullRequestStatus> | null, fields: Partial<PullRequestLink> = {}): PullRequestLink => PullRequestLink.parse({
  taskId: 't', repoPath: '/r', repo: { host: 'github', owner: 'o', name: 'r' }, number: 782, url: 'https://github.com/o/r/pull/782', headBranch: 'b', base: 'main', problem: null, fetchedAt: 1, refreshing: false,
  status: status && { state: 'open', draft: false, title: 'T', headSha: 'a'.repeat(40), base: 'main', mergeable: 'mergeable', checks: [], reviews: [], comments: [], mergedAt: null, updatedAt: 0, ...status }, ...fields
})
const text = (status: Partial<PullRequestStatus> | null, unpushed = 0) => pullRequestHeadline(link(status), unpushed).text
const idle = { chat: { turn: 'idle' as const }, starting: false, preparing: null }

beforeEach(() => setLocale('zh-CN'))

it('says the one thing most worth knowing', () => {
  const failing = { checks: [check('failure'), check('success'), check('running')] }
  expect(text(failing)).toBe('✗ 1 项没通过')
  // The fix is made but not up there yet: what the checks say is of the commit before it.
  expect(text(failing, 1)).toBe('1 个提交待推送')
  expect(text({ ...failing, mergeable: 'conflicting' })).toBe('有冲突')
  expect(text({ checks: [check('success'), check('queued'), check('skipped')] })).toBe('检查中 1/2')
  expect(text({ reviews: [{ id: 'r', author: 'ann', state: 'changes_requested', body: '', submittedAt: 0 }] })).toBe('要求修改')
  expect(text({ checks: [check('success')] })).toBe('✓ 可以合并')
  expect(text({ draft: true })).toBe('草稿')
  expect(text({ mergeable: 'unknown' })).toBe('开放')
  expect(text({ ...failing, state: 'merged' }, 3)).toBe('已合并')
  expect(text(null)).toBe('开放')
})

it('has a resting chat wait on the checks of its own pull request, not of one its branch merely has', () => {
  const running = { checks: [check('success'), check('running')] }
  expect(pullRequestLine([link(running)], idle)).toEqual({ state: 'waiting', name: '#782', done: 1, total: 2 })
  expect(pullRequestLine([link(running, { found: true })], idle)).toBeUndefined()
  expect(pullRequestLine([link(running)], { ...idle, chat: { turn: 'running' } })).toBeUndefined()
  expect(pullRequestLine([link({ state: 'merged' })], idle)).toEqual({ state: 'merged', name: '#782' })
  expect(pullRequestLine([link({ checks: [check('success')] })], idle)).toBeUndefined()
})

it('says of a watched one what waits on the user before what the host says', () => {
  const watch = { autoPush: false, paused: null, unread: 0, pushError: null }
  const said = (fields: Partial<typeof watch> | { paused: 'fixes' | 'others-pushed' } | { pushError: string }, status: Partial<PullRequestStatus> = { checks: [check('running')] }, unpushed = 0) => pullRequestHeadline(link(status, { watch: { ...watch, ...fields } }), unpushed).text
  expect(said({ paused: 'fixes' }, { checks: [check('failure')] }, 1)).toBe('已暂停，修了 3 次没过')
  expect(said({ paused: 'others-pushed' })).toBe('已暂停，别人推送了提交')
  expect(said({ pushError: 'rejected' }, undefined, 1)).toBe('没能推送')
  expect(said({ unread: 2 })).toBe('2 条新评论')
  expect(said({ unread: 2 }, { checks: [check('failure')] })).toBe('✗ 1 项没通过')
  expect(said({ paused: 'fixes' }, { state: 'merged' })).toBe('已合并')
  expect(pullRequestLine([link({ checks: [check('running')] }, { found: true, watch })], idle)).toMatchObject({ state: 'waiting' })
})
