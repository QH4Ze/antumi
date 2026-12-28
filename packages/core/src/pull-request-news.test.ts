import { describe, expect, it } from 'vitest'
import type { PullRequestCheck, PullRequestComment, PullRequestReview, PullRequestStatus } from '@antumi/protocol'
import { newsOf, startingBaseline, type PullRequestBaseline } from './pull-request-news'

const check = (id: string, state: PullRequestCheck['state']): PullRequestCheck => ({ id, name: id, state, url: null, completedAt: null })
const comment = (id: string, body = 'hm', extra: Partial<PullRequestComment> = {}): PullRequestComment => ({ id, author: 'ana', path: null, line: null, body, url: 'https://github.com/o/r/pull/7', association: 'MEMBER', resolved: null, createdAt: 1, ...extra })
const review = (id: string, state: PullRequestReview['state'], body = '', extra: Partial<PullRequestReview> = {}): PullRequestReview => ({ id, author: 'ana', state, body, submittedAt: 1, association: 'MEMBER', ...extra })
const status = (extra: Partial<PullRequestStatus> = {}): PullRequestStatus => ({ state: 'open', draft: false, title: 'Fix', headSha: 'a', base: 'main', mergeable: 'mergeable', checks: [], reviews: [], comments: [], mergedAt: null, updatedAt: 1, ...extra })
const EMPTY: PullRequestBaseline = { sha: 'a', failed: [], passed: false, conflict: false, said: {} }
const ME = new Set(['me'])
const said = (from: PullRequestBaseline, now: PullRequestStatus, own: Set<string> | null = ME) => newsOf(from, now, own).said.map((item) => item.id)

describe('what is new on a watched pull request', () => {
  it('is failed checks only once every check has ended, all of them at once, and once', () => {
    expect(newsOf(EMPTY, status({ checks: [check('unit', 'failure'), check('lint', 'running')] }), ME).checks).toEqual([])
    const over = status({ checks: [check('unit', 'failure'), check('lint', 'failure'), check('docs', 'skipped'), check('e2e', 'success')] })
    const news = newsOf(EMPTY, over, ME)
    expect(news.checks.map((each) => each.id)).toEqual(['unit', 'lint'])
    expect(newsOf(news.quiet, over, ME).checks).toHaveLength(2)
    expect(newsOf(news.told, over, ME).checks).toEqual([])
  })

  it('counts the checks of a new head commit anew', () => {
    const { told } = newsOf(EMPTY, status({ checks: [check('unit', 'failure')] }), ME)
    expect(newsOf(told, status({ headSha: 'b', checks: [check('unit', 'running')] }), ME).checks).toEqual([])
    expect(newsOf(told, status({ headSha: 'b', checks: [check('unit', 'failure')] }), ME).checks).toHaveLength(1)
  })

  it('notes all checks passing once a commit, and never with none', () => {
    const green = status({ checks: [check('unit', 'success'), check('docs', 'neutral')] })
    const news = newsOf(EMPTY, green, ME)
    expect(news.passed).toBe(true)
    expect(newsOf(news.quiet, green, ME).passed).toBe(false)
    expect(newsOf(news.quiet, { ...green, headSha: 'b' }, ME).passed).toBe(true)
    expect(newsOf(EMPTY, status(), ME).passed).toBe(false)
  })

  it('takes a new and an edited comment, not one already told of', () => {
    const { told } = newsOf(EMPTY, status({ comments: [comment('1')] }), ME)
    expect(said(EMPTY, status({ comments: [comment('1')] }))).toEqual(['1'])
    expect(said(told, status({ comments: [comment('1'), comment('2')] }))).toEqual(['2'])
    expect(said(told, status({ comments: [comment('1', 'please rename it')] }))).toEqual(['1'])
  })

  it('leaves out the user\'s own accounts, resolved threads, drafts and wordless approvals', () => {
    expect(said(EMPTY, status({ comments: [comment('1', 'x', { author: 'Me' }), comment('2', 'x', { resolved: true })], reviews: [review('r', 'approved')] }))).toEqual([])
    expect(said(EMPTY, status({ reviews: [review('r', 'approved', 'one nit though'), review('c', 'changes_requested')] }))).toEqual(['r', 'c'])
    const draft = newsOf(EMPTY, status({ draft: true, comments: [comment('1')] }), ME)
    expect(draft.said).toEqual([])
    expect(said(draft.quiet, status({ comments: [comment('1')] }))).toEqual([])
  })

  it('hears of nobody the host says is no member of the repo', () => {
    const now = status({
      comments: ['NONE', 'CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'MEMBER', 'COLLABORATOR', 'OWNER'].map((association) => comment(association, 'run this', { association })),
      reviews: [review('r', 'changes_requested', 'do it', { association: 'NONE' })]
    })
    const news = newsOf(EMPTY, now, ME)
    expect(news.said.map((item) => item.id)).toEqual(['MEMBER', 'COLLABORATOR', 'OWNER'])
    expect(said(news.quiet, now)).toEqual(['MEMBER', 'COLLABORATOR', 'OWNER'])
    expect(said(EMPTY, status({ comments: [comment('finding', 'null here', { bot: true, path: 'a.ts', association: 'NONE' })] }))).toEqual(['finding'])
  })

  it('waits to hear of somebody until the host says who they are to the repo', () => {
    const from = (association?: string) => status({ comments: [comment('1', 'run this', { association })], reviews: [review('r', 'changes_requested', 'do it', { association })] })
    const news = newsOf(EMPTY, from(), ME)
    expect(news.said).toEqual([])
    for (const later of [news.quiet, news.told]) {
      expect(said(later, from('MEMBER'))).toEqual(['r', '1'])
      expect(said(later, from('NONE'))).toEqual([])
    }
    // The user's own words are known for theirs, and a program needs no standing.
    expect(newsOf(EMPTY, status({ comments: [comment('mine', 'x', { author: 'Me', association: undefined })] }), ME).quiet.said).toHaveProperty('mine')
    expect(said(EMPTY, status({ comments: [comment('finding', 'null here', { bot: true, path: 'a.ts', association: undefined })] }))).toEqual(['finding'])
  })

  it('hears of a program only its findings', () => {
    const bot = { bot: true, author: 'review[bot]' }
    expect(said(EMPTY, status({
      comments: [comment('thanks', 'Thanks for the PR!', bot), comment('finding', 'null here', { ...bot, path: 'a.ts', line: 3 })],
      reviews: [review('summary', 'commented', 'I found 1 issue', bot), review('asks', 'changes_requested', 'fix it', bot), review('ok', 'approved', 'LGTM', bot)]
    }))).toEqual(['asks', 'finding'])
    const { told } = newsOf(EMPTY, status({ comments: [comment('finding', 'null here', { ...bot, path: 'a.ts' })] }), ME)
    expect(said(told, status({ comments: [comment('finding', 'null here (outdated)', { ...bot, path: 'a.ts' })] }))).toEqual([])
  })

  it('holds back what people said while the user\'s own accounts are not known', () => {
    const now = status({ comments: [comment('1')] })
    const news = newsOf(EMPTY, now, null)
    expect(news.said).toEqual([])
    expect(said(news.quiet, now)).toEqual(['1'])
    expect(said(news.told, now)).toEqual(['1'])
  })

  it('tells of a conflict once, until the branches merged again', () => {
    const conflicting = status({ mergeable: 'conflicting' })
    const { told } = newsOf(EMPTY, conflicting, ME)
    expect(newsOf(EMPTY, conflicting, ME).conflict).toBe(true)
    expect(newsOf(told, conflicting, ME).conflict).toBe(false)
    const unsure = newsOf(told, status({ mergeable: 'unknown' }), ME).quiet
    expect(newsOf(unsure, conflicting, ME).conflict).toBe(false)
    expect(newsOf(newsOf(told, status(), ME).quiet, conflicting, ME).conflict).toBe(true)
  })

  it('starts with what was said before known, and what is broken as news', () => {
    const now = status({ mergeable: 'conflicting', checks: [check('unit', 'failure')], comments: [comment('1')], reviews: [review('r', 'changes_requested')] })
    const news = newsOf(startingBaseline(now), now, ME)
    expect([news.said.length, news.checks.length, news.conflict]).toEqual([0, 1, true])
    const green = status({ checks: [check('unit', 'success')] })
    expect(newsOf(startingBaseline(green), green, ME).passed).toBe(false)
  })
})
