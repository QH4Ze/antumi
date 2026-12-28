import { describe, expect, it, vi } from 'vitest'
import { PLUGIN_LIST_LIMIT, PLUGIN_PULL_REQUEST_FILES_BYTES, PLUGIN_PULL_REQUEST_LIST_BYTES, PLUGIN_PULL_REQUEST_PATCH_LIMIT, PLUGIN_TEXT_LIMIT, pluginJsonBytes, PluginManifest, type PullRequestComment, type PullRequestFailure, type PullRequestRepo } from '@antumi/protocol'
import { CnbClient } from './cnb-client'
import { GitHubClient } from './github-client'
import { GitLabClient } from './gitlab-client'
import { PluginHost } from './plugin-host'
import { newestFitting, pluginPullRequestCheck, pluginPullRequestComment, pluginPullRequestDetail, pluginPullRequestFiles, pluginPullRequestMethods, pluginPullRequestReview, type PluginPullRequestDeps } from './plugin-pull-requests'
import { PLUGIN_RATE_LIMITS, PluginRateLimits } from './plugin-rate-limits'
import { HostError, UNSUPPORTED_REVIEW_CAPABILITIES, type HostInlineComments, type HostPull, type HostPullFiles, type HostReviewCapabilities } from './pull-request-host'
import { PullRequestService } from './pull-request-service'
import { PullRequestStore } from './pull-request-store'

const manifest = (scopes: string[], id = 'acme.review') => PluginManifest.parse({
  id, version: '1.0.0', engines: { antumi: '>=0.1.0' }, entry: { runtime: 'node', main: 'main.mjs' },
  contributes: { sources: [], pages: [{ id: 'p', label: 'P', entry: 'page/index.html' }] }, access: { antumi: scopes.map((scope) => ({ scope })) }
})
const repo: PullRequestRepo = { host: 'gitlab', owner: 'team/sub', name: 'app', origin: 'https://git.example.test/gitlab' }
const url = 'https://git.example.test/gitlab/team/sub/app/-/merge_requests/7'
const pull: HostPull = {
  number: 7, url, state: 'open', draft: false, title: 'Fix', author: 'alice', headSha: 'abc', headRef: 'fix', headOwner: 'someone', base: 'main',
  mergeable: 'mergeable', mergedAt: null, updatedAt: 4, pipeline: 50
}
const comment = (id: number, extra: Partial<PullRequestComment> = {}): PullRequestComment => ({ id: `note:${id}`, author: 'bob', path: null, line: null, body: 'hello', url: `${url}#note_${id}`, resolved: null, createdAt: id, ...extra })
const FULL_CAPS: HostReviewCapabilities = {
  files: true, inlineComments: true, events: ['approve', 'request_changes', 'comment'],
  submitInlineComments: true, multilineComments: true, replyInlineComment: true, issueComment: true
}
const PATCH = '@@ -1,2 +1,3 @@\n line1\n-old\n+new\n+added'

function harness(locate?: PluginPullRequestDeps['locate'], caps: HostReviewCapabilities = FULL_CAPS) {
  const client = {
    pull: vi.fn(async () => pull),
    checks: vi.fn(async () => [{ id: 'job:1', name: 'test', state: 'failure' as const, url: null, completedAt: 5, conclusion: 'failure' }]),
    reviews: vi.fn(async () => [{ id: 'approval:2', author: 'bob', state: 'approved' as const, body: 'lgtm', submittedAt: 0, association: 'MEMBER' }]),
    comments: vi.fn(async () => [comment(2), comment(1), comment(3, { path: 'a.ts', line: 1 }), comment(4, { reviewId: 'review:1' })]),
    reviewCapabilities: vi.fn(() => caps),
    actingAccount: vi.fn(async () => 'bob'),
    files: vi.fn(async (): Promise<HostPullFiles> => ({ files: [{ filename: 'src/a.ts', previousFilename: null, status: 'modified', additions: 2, deletions: 1, changes: 3, patch: PATCH }], truncated: false })),
    inlineComments: vi.fn(async (): Promise<HostInlineComments> => ({
      comments: [{
        id: 'diff:9', author: 'bob', path: 'src/a.ts', line: 2, originalLine: 2, startLine: null, side: 'RIGHT', startSide: null,
        body: 'check this', url: `${url}#discussion_r9`, resolved: null, createdAt: 9, reviewId: 'review:2', inReplyToId: null, commitId: 'abc'
      }],
      truncated: false
    })),
    submitReview: vi.fn(async () => ({ id: 'review:99', url: `${url}#pullrequestreview-99` })),
    replyInlineComment: vi.fn(async () => ({ id: 'diff:10', url: `${url}#discussion_r10` })),
    createComment: vi.fn(async () => ({ id: 'issue:11', url: `${url}#issuecomment-11` }))
  }
  const host = new PluginHost()
  const located = vi.fn(locate ?? (async () => ({ repo, number: 7, host: client })))
  host.register(pluginPullRequestMethods({ locate: located, limits: new PluginRateLimits() }))
  const call = (method: string, params: unknown = { url }, scopes = ['pullRequests:read'], id?: string) => host.call({ manifest: manifest(scopes, id), signal: AbortSignal.timeout(5000) }, method, params)
  return { client, host, located, call }
}
const READ_METHODS = ['pullRequests.get', 'pullRequests.checks', 'pullRequests.reviews', 'pullRequests.comments', 'pullRequests.files', 'pullRequests.diffComments']
const REVIEW_METHODS = ['pullRequests.reviewCapabilities', 'pullRequests.submitReview', 'pullRequests.replyComment', 'pullRequests.comment']
const METHODS = [...READ_METHODS, ...REVIEW_METHODS]

describe('plugin pull request records', () => {
  it('maps a pull request without who opened it or how Antumi reached it, unknowns as null', () => {
    expect(pluginPullRequestDetail(repo, pull)).toEqual({
      host: 'gitlab', repository: 'team/sub/app', number: 7, url, state: 'open', draft: false, title: 'Fix', headBranch: 'fix', headSha: 'abc', base: 'main', mergeable: 'mergeable', mergedAt: null, updatedAt: 4
    })
    expect(pluginPullRequestDetail(repo, { ...pull, title: 'x'.repeat(600), headSha: '', updatedAt: 0 })).toMatchObject({ title: 'x'.repeat(500), headSha: null, updatedAt: null })
  })

  it('clips text and names, and drops an address too long rather than cutting it', () => {
    const long = 'x'.repeat(PLUGIN_TEXT_LIMIT + 1)
    expect(pluginPullRequestCheck({ id: '1', name: long, state: 'queued', url: `https://ci.test/${long}`, completedAt: null })).toEqual({ id: '1', name: 'x'.repeat(200), state: 'queued', conclusion: null, url: null, completedAt: null })
    const review = pluginPullRequestReview({ id: '1', author: long, state: 'commented', body: long, submittedAt: 0, association: 'OWNER' })
    expect(review).toEqual({ id: '1', author: 'x'.repeat(100), state: 'commented', text: long.slice(1), truncated: true, submittedAt: null })
    expect(pluginPullRequestComment(comment(1, { body: long }))).toEqual({ id: 'note:1', author: 'bob', text: long.slice(1), truncated: true, url: `${url}#note_1`, createdAt: 1 })
  })

  it('keeps the newest that fit, newest last', () => {
    const at = (item: { at: number }) => item.at
    expect(newestFitting([{ at: 2 }, { at: 1 }], at)).toEqual({ items: [{ at: 1 }, { at: 2 }], truncated: false })
    const many = newestFitting(Array.from({ length: PLUGIN_LIST_LIMIT + 5 }, (_, index) => ({ at: index })), at)
    expect(many).toMatchObject({ truncated: true })
    expect([many.items.length, many.items[0]]).toEqual([PLUGIN_LIST_LIMIT, { at: 5 }])
    const heavy = newestFitting(Array.from({ length: 100 }, (_, index) => ({ at: index, text: '界'.repeat(PLUGIN_TEXT_LIMIT) })), at)
    expect(heavy.truncated).toBe(true)
    expect(heavy.items.at(-1)?.at).toBe(99)
    expect(heavy.items.reduce((size, item) => size + pluginJsonBytes(item), 0)).toBeLessThanOrEqual(PLUGIN_PULL_REQUEST_LIST_BYTES)
  })

  it('clips oversized patches and drops later patches past the byte budget while keeping file entries', () => {
    const huge = 'a'.repeat(PLUGIN_PULL_REQUEST_PATCH_LIMIT + 10)
    const many = Array.from({ length: 12 }, (_, i) => ({ filename: `src/f${i}.ts`, previousFilename: null, status: 'modified' as const, additions: 1, deletions: 0, changes: 1, patch: huge }))
    const fitted = pluginPullRequestFiles({ files: many, truncated: false })
    expect(fitted.truncated).toBe(true)
    expect(fitted.files).toHaveLength(12)
    expect(fitted.files[0]?.patch?.length).toBe(PLUGIN_PULL_REQUEST_PATCH_LIMIT)
    expect(fitted.files[0]?.patchTruncated).toBe(true)
    expect(fitted.files.at(-1)).toMatchObject({ path: 'src/f11.ts', patch: null, patchTruncated: true })
    expect(pluginJsonBytes(fitted.files)).toBeLessThanOrEqual(PLUGIN_PULL_REQUEST_FILES_BYTES)
  })
})

describe('plugin pull request methods', () => {
  it('answers each read method from the host, comments without those on the diff', async () => {
    const { call, client } = harness()
    expect(await call('pullRequests.get')).toMatchObject({ result: { pullRequest: { number: 7, repository: 'team/sub/app' } } })
    expect(await call('pullRequests.checks')).toEqual({ result: { headSha: 'abc', checks: [{ id: 'job:1', name: 'test', state: 'failure', conclusion: 'failure', url: null, completedAt: 5 }], truncated: false } })
    // GitLab's checks are its head pipeline's, which only the pull request names.
    expect(client.checks).toHaveBeenCalledWith(repo, pull)
    expect(await call('pullRequests.reviews')).toEqual({ result: { reviews: [{ id: 'approval:2', author: 'bob', state: 'approved', text: 'lgtm', truncated: false, submittedAt: null }], truncated: false } })
    expect(await call('pullRequests.comments')).toMatchObject({ result: { comments: [{ id: 'note:1' }, { id: 'note:2' }], truncated: false } })
    expect(await call('pullRequests.files')).toMatchObject({ result: { headSha: 'abc', files: [{ path: 'src/a.ts', patch: PATCH, patchTruncated: false }], truncated: false } })
    expect(await call('pullRequests.diffComments')).toMatchObject({ result: { comments: [{ id: 'diff:9', path: 'src/a.ts', line: 2, reviewId: 'review:2' }], truncated: false } })
  })

  it('serves none of them without the right scope, and asks nothing', async () => {
    const { call, host, located } = harness()
    expect(host.methods).toEqual(METHODS)
    for (const method of READ_METHODS) expect(await call(method, { url }, ['pullRequests:review'])).toMatchObject({ error: { code: 'access-denied' } })
    for (const method of REVIEW_METHODS) expect(await call(method, { url }, ['pullRequests:read'])).toMatchObject({ error: { code: 'access-denied' } })
    expect(located).not.toHaveBeenCalled()
  })

  it('reports capabilities, enforces head/self-review/diff guards on submitReview, and supports replies and comments', async () => {
    const { call, client } = harness()
    const reviewScope = ['pullRequests:review']
    expect(await call('pullRequests.reviewCapabilities', { url }, reviewScope)).toEqual({
      result: { capabilities: { host: 'gitlab', ...FULL_CAPS, account: 'bob', selfAuthored: false } }
    })

    // Refuses head drift without posting to the host.
    expect(await call('pullRequests.submitReview', { url, commitId: 'stale', event: 'approve', body: '' }, reviewScope)).toEqual({
      result: { ok: false, reason: 'head-moved', message: expect.stringContaining('新的提交') }
    })
    // Refuses self-approval / self-request-changes, while allowing self-comment.
    client.actingAccount.mockResolvedValueOnce('ALICE')
    expect(await call('pullRequests.submitReview', { url, commitId: 'abc', event: 'approve', body: '' }, reviewScope)).toEqual({
      result: { ok: false, reason: 'self-review', message: expect.stringContaining('comment') }
    })
    // Refuses inline comment outside diff hunks without posting to the host.
    expect(await call('pullRequests.submitReview', {
      url, commitId: 'abc', event: 'comment', body: '', comments: [{ path: 'src/a.ts', line: 99, side: 'RIGHT', body: 'bad line' }]
    }, reviewScope)).toEqual({
      result: { ok: false, reason: 'invalid-diff-line', message: expect.stringContaining('src/a.ts') }
    })
    // Refuses closed/merged PR.
    client.pull.mockResolvedValueOnce({ ...pull, state: 'merged' })
    expect(await call('pullRequests.submitReview', { url, commitId: 'abc', event: 'approve', body: '' }, reviewScope)).toEqual({
      result: { ok: false, reason: 'not-open', message: expect.stringContaining('合并或关闭') }
    })
    expect(client.submitReview).not.toHaveBeenCalled()

    // Accepts a valid review with in-diff inline comment.
    expect(await call('pullRequests.submitReview', {
      url, commitId: 'abc', event: 'request_changes', body: 'Fix null',
      comments: [{ path: 'src/a.ts', line: 3, side: 'RIGHT', startLine: 2, startSide: 'RIGHT', body: 'guard here' }]
    }, reviewScope)).toEqual({ result: { ok: true, id: 'review:99', url: `${url}#pullrequestreview-99` } })
    expect(await call('pullRequests.replyComment', { url, commentId: 'diff:9', body: 'Done' }, reviewScope)).toEqual({
      result: { ok: true, id: 'diff:10', url: `${url}#discussion_r10` }
    })
    expect(await call('pullRequests.comment', { url, body: 'Summary' }, reviewScope)).toEqual({
      result: { ok: true, id: 'issue:11', url: `${url}#issuecomment-11` }
    })
    // Rejects startSide without startLine and strips non-http(s) URLs.
    expect(await call('pullRequests.submitReview', {
      url, commitId: 'abc', event: 'comment', body: '', comments: [{ path: 'src/a.ts', line: 2, side: 'RIGHT', startSide: 'LEFT', body: 'bad' }]
    }, reviewScope)).toMatchObject({ error: { code: 'invalid-params' } })
    client.createComment.mockResolvedValueOnce({ id: 'issue:12', url: 'javascript:alert(1)' })
    expect(await call('pullRequests.comment', { url, body: 'Clean url' }, reviewScope)).toEqual({
      result: { ok: true, id: 'issue:12', url: null }
    })

    // Unsupported host refuses writes cleanly and fails reads with a clear message.
    const unsupported = harness(undefined, UNSUPPORTED_REVIEW_CAPABILITIES)
    expect(await unsupported.call('pullRequests.files')).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('暂不支持') } })
    expect(await unsupported.call('pullRequests.submitReview', { url, commitId: 'abc', event: 'approve', body: '' }, reviewScope)).toMatchObject({
      result: { ok: false, reason: 'unsupported' }
    })
  })

  it('reads pull before files in pullRequests.files so headSha is never newer than the fetched diff', async () => {
    const order: string[] = []
    const { call, client } = harness()
    client.pull.mockImplementation(async () => {
      order.push('pull:start')
      await Promise.resolve()
      order.push('pull:end')
      return pull
    })
    client.files.mockImplementation(async () => {
      order.push('files:start')
      return { files: [], truncated: false }
    })
    expect(await call('pullRequests.files')).toEqual({ result: { headSha: 'abc', files: [], truncated: false } })
    expect(order).toEqual(['pull:start', 'pull:end', 'files:start'])
  })

  it('separates 422 rejection from uncertain POST failures across submitReview, replyComment, and comment without leaking host text', async () => {
    const { call, client } = harness()
    const reviewScope = ['pullRequests:review']
    const cases = [
      { method: 'pullRequests.submitReview', params: { url, commitId: 'abc', event: 'approve', body: '' }, fn: client.submitReview },
      { method: 'pullRequests.replyComment', params: { url, commentId: 'diff:9', body: 'hi' }, fn: client.replyInlineComment },
      { method: 'pullRequests.comment', params: { url, body: 'hi' }, fn: client.createComment }
    ]
    for (const c of cases) {
      c.fn.mockRejectedValueOnce(new HostError('request-failed', 'raw-422-secret', { status: 422 }))
      const rejected = await call(c.method, c.params, reviewScope)
      expect(rejected).toEqual({ result: { ok: false, reason: 'rejected', message: expect.stringContaining('拒绝了本次提交') } })
      expect(JSON.stringify(rejected)).not.toContain('raw-422-secret')

      c.fn.mockRejectedValueOnce(new HostError('request-failed', 'raw-timeout-secret', { uncertain: true }))
      const uncertain = await call(c.method, c.params, reviewScope)
      expect(uncertain).toMatchObject({ error: { code: 'failed', message: expect.stringContaining('可能已经提交，请先到 PR 页面确认') } })
      expect(JSON.stringify(uncertain)).not.toContain('raw-timeout-secret')
    }
  })

  it('refuses an address of no pull request Antumi reaches', async () => {
    const { call } = harness(async () => null)
    expect(await call('pullRequests.get')).toMatchObject({ error: { code: 'invalid-params', message: expect.stringContaining('github.com') } })
    expect(await call('pullRequests.get', {})).toMatchObject({ error: { code: 'invalid-params' } })
  })

  it.each<[PullRequestFailure, string, string]>([
    ['auth-failed', 'failed', '登录'], ['forbidden', 'failed', '权限'], ['not-found', 'not-found', 'team/sub/app'], ['rate-limited', 'rate-limited', '额度'], ['request-failed', 'failed', '失败']
  ])('says %s in its own words, never the host\'s', async (failure, code, said) => {
    const { call, client } = harness()
    client.pull.mockRejectedValue(new HostError(failure, 'raw glpat-secret answer'))
    const answer = await call('pullRequests.get')
    expect(answer).toMatchObject({ error: { code, message: expect.stringContaining(said) } })
    expect(answer).toMatchObject({ error: { message: expect.stringContaining('GitLab（git.example.test）') } })
    expect(JSON.stringify(answer)).not.toContain('glpat-secret')
  })

  it('reads any other failure as failed, without its text', async () => {
    const { call, client } = harness()
    client.comments.mockRejectedValue(new Error('glpat-secret'))
    const answer = await call('pullRequests.comments')
    expect(answer).toMatchObject({ error: { code: 'failed' } })
    expect(JSON.stringify(answer)).not.toContain('glpat-secret')
  })

  it('holds reads and writes to separate hourly limits, each plugin apart', async () => {
    const { call, located } = harness()
    for (let index = 0; index < PLUGIN_RATE_LIMITS.pullRequestRead; index++) await call(READ_METHODS[index % READ_METHODS.length] ?? '')
    located.mockClear()
    for (const method of READ_METHODS) expect(await call(method)).toMatchObject({ error: { code: 'rate-limited' } })
    expect(located).not.toHaveBeenCalled()
    expect(await call('pullRequests.get', { url }, ['pullRequests:read'], 'acme.other')).toMatchObject({ result: {} })

    for (let index = 0; index < PLUGIN_RATE_LIMITS.pullRequestWrite; index++) {
      expect(await call('pullRequests.comment', { url, body: `m${index}` }, ['pullRequests:review'])).toMatchObject({ result: { ok: true } })
    }
    expect(await call('pullRequests.comment', { url, body: 'over' }, ['pullRequests:review'])).toMatchObject({ error: { code: 'rate-limited' } })
  })
})

describe('locating a pull request by its page', () => {
  const GITLAB = 'https://git.example.test/gitlab'
  const CNB = 'https://cnb.internal:8443'
  // Real clients on a fetch that records: an address alone must ask nothing of any host.
  const service = (accounts: Record<string, { token: string; settings: Record<string, string> }> = {}) => {
    const asked = vi.fn<typeof fetch>(async () => { throw new Error('offline') })
    const sources = {
      credentialsFor: (id: string) => { const found = accounts[id]; return found ? [{ instance: 'work', credential: { kind: 'token', payload: { ...found.settings, token: found.token } } }] : [] },
      instanceSettings: (id: string) => accounts[id]?.settings ?? {}
    }
    const unused = async () => { throw new Error('unused') }
    const pullRequests = new PullRequestService({ get: () => { throw new Error('unused') } }, { status: unused, execute: unused }, new PullRequestStore(':memory:'),
      new GitHubClient(sources, { ghAccounts: async () => [], fetch: asked }),
      { gitlab: new GitLabClient(sources, { glab: async () => null, fetch: asked }), cnb: new CnbClient(sources, { fetch: asked }) })
    return { pullRequests, asked }
  }
  const signedIn = { gitlab: { token: 'gl-secret', settings: { baseUrl: GITLAB } }, cnb: { token: 'cnb-secret', settings: { baseUrl: CNB, apiBaseUrl: 'https://api.internal' } } }

  it.each<[string, PullRequestRepo, number]>([
    ['https://github.com/flyhero/antumi/pull/12', { host: 'github', owner: 'flyhero', name: 'antumi' }, 12],
    ['https://github.com/flyhero/antumi/pull/12/files?w=1#diff-1', { host: 'github', owner: 'flyhero', name: 'antumi' }, 12],
    ['https://gitlab.com/group/sub/app/-/merge_requests/3#note_9', { host: 'gitlab', owner: 'group/sub', name: 'app' }, 3],
    ['https://gitlab.com/group/app/merge_requests/3', { host: 'gitlab', owner: 'group', name: 'app' }, 3],
    [`${GITLAB}/team/sub/app/-/merge_requests/7/diffs`, { host: 'gitlab', owner: 'team/sub', name: 'app', origin: GITLAB }, 7],
    ['https://cnb.cool/team/sub/app/-/pulls/5', { host: 'cnb', owner: 'team/sub', name: 'app' }, 5],
    [`${CNB}/team/app/-/pulls/5`, { host: 'cnb', owner: 'team', name: 'app', origin: CNB }, 5]
  ])('reads %s', async (address, expected, number) => {
    const { pullRequests, asked } = service(signedIn)
    expect(await pullRequests.locate(address)).toMatchObject({ repo: expected, number })
    expect(asked).not.toHaveBeenCalled()
  })

  it.each([
    'https://github.com/flyhero/antumi/issues/12', 'https://github.com/flyhero/antumi/pull/0', 'https://github.com/flyhero/antumi/pull/12x', 'https://github.example.test/o/r/pull/1',
    'https://gitlab.com/group/app/-/pulls/3', 'https://other.example.test/team/app/-/merge_requests/7', 'https://git.example.test/team/app/-/merge_requests/7',
    'https://git.example.test:8443/gitlab/team/app/-/merge_requests/7', 'https://user:pass@github.com/o/r/pull/1', 'ssh://git@github.com/o/r/pull/1', 'not an address', ''
  ])('refuses %s', async (address) => {
    const { pullRequests, asked } = service(signedIn)
    expect(await pullRequests.locate(address)).toBeNull()
    expect(asked).not.toHaveBeenCalled()
  })

  it('says sign-in is missing for a host nobody signed in to', async () => {
    const { pullRequests, asked } = service()
    const { call } = harness((address) => pullRequests.locate(address))
    for (const [address, name] of [['https://github.com/o/r/pull/1', 'GitHub'], ['https://gitlab.com/o/r/-/merge_requests/1', 'GitLab'], ['https://cnb.cool/o/r/-/pulls/1', 'CNB']]) {
      expect(await call('pullRequests.get', { url: address })).toMatchObject({ error: { code: 'failed', message: expect.stringContaining(`${name} 登录`) } })
    }
    expect(await call('pullRequests.get', { url: `${GITLAB}/team/app/-/merge_requests/7` })).toMatchObject({ error: { code: 'invalid-params' } })
    expect(asked).not.toHaveBeenCalled()
  })
})
