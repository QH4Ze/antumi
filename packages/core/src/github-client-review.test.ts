import { describe, expect, it, vi } from 'vitest'
import type { PullRequestRepo } from '@antumi/protocol'
import { CnbClient } from './cnb-client'
import { GitHubClient, type GhAccount } from './github-client'
import { GitLabClient } from './gitlab-client'
import { UNSUPPORTED_REVIEW_CAPABILITIES } from './pull-request-host'

const repo: PullRequestRepo = { host: 'github', owner: 'flyhero', name: 'antumi' }

function makeGitHub(
  reply: (path: string, method: string, body: unknown, token: string) => Response,
  { accounts = [{ login: 'QH4Ze', token: 'tok-1' }], pluginToken }: { accounts?: GhAccount[]; pluginToken?: string } = {}
) {
  const calls: { path: string; method: string; body: unknown; token: string }[] = []
  const client = new GitHubClient(
    { credentialsFor: vi.fn(() => (pluginToken ? [{ instance: 'default', credential: { kind: 'token', payload: { token: pluginToken } } }] : [])) },
    {
      ghAccounts: vi.fn(async () => accounts),
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const path = url.pathname + url.search
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        const token = new Headers(init?.headers).get('authorization') ?? ''
        calls.push({ path, method, body, token })
        if (path === '/repos/flyhero/antumi') return Response.json({ default_branch: 'main', permissions: { push: true, pull: true } })
        return reply(path, method, body, token)
      }
    }
  )
  return { client, calls }
}

describe('GitHubClient review capabilities on PullRequestHost', () => {
  it('declares full review capabilities and resolves actingAccount with cache for plugin tokens', async () => {
    const gh = makeGitHub(() => Response.json({ login: 'unused' }))
    expect(gh.client.reviewCapabilities()).toEqual({
      files: true, inlineComments: true, events: ['approve', 'request_changes', 'comment'],
      submitInlineComments: true, multilineComments: true, replyInlineComment: true, issueComment: true
    })
    expect(await gh.client.actingAccount(repo)).toBe('QH4Ze')
    expect(gh.calls.some((call) => call.path === '/user')).toBe(false)

    const plugin = makeGitHub((path) => path === '/user' ? Response.json({ login: 'plugin-user' }) : Response.json([]), { accounts: [], pluginToken: 'pat-1' })
    expect(await plugin.client.actingAccount(repo)).toBe('plugin-user')
    expect(plugin.client.accountFor(repo)).toBe('plugin-user')
    expect(await plugin.client.actingAccount(repo)).toBe('plugin-user')
    expect(plugin.calls.filter((call) => call.path === '/user')).toHaveLength(1)
  })

  it('paginates changed files and uses the Link header to detect truncation', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({ filename: `src/f${i}.ts`, status: 'modified', additions: 1, deletions: 0, changes: 1, patch: '@@ -1 +1 @@\n+x' }))
    const page2 = [{ filename: 'src/last.ts', previous_filename: 'src/old.ts', status: 'renamed', additions: 0, deletions: 0, changes: 0, patch: null }]
    const { client } = makeGitHub((path) => {
      if (path.endsWith('&page=1')) return new Response(JSON.stringify(page1), { headers: { 'content-type': 'application/json', link: '<https://api.github.com/next>; rel="next"' } })
      return Response.json(page2)
    })
    const result = await client.files(repo, 761)
    expect(result.files).toHaveLength(101)
    expect(result.files.at(-1)).toMatchObject({ filename: 'src/last.ts', previousFilename: 'src/old.ts', status: 'renamed', patch: null })
    expect(result.truncated).toBe(false)

    const exact = makeGitHub((path) => new Response(JSON.stringify(page1), {
      headers: { 'content-type': 'application/json', link: path.endsWith('&page=3') ? '<https://api.github.com/prev>; rel="prev"' : '<https://api.github.com/next>; rel="next"' }
    }))
    const exactResult = await exact.client.files(repo, 761)
    expect(exactResult.files).toHaveLength(300)
    expect(exactResult.truncated).toBe(false)

    const capped = makeGitHub(() => new Response(JSON.stringify(page1), { headers: { 'content-type': 'application/json', link: '<https://api.github.com/next>; rel="next"' } }))
    const full = await capped.client.files(repo, 761)
    expect(full.files).toHaveLength(300)
    expect(full.truncated).toBe(true)
  })

  it('reads inline diff comments preserving outdated line distinction and thread links', async () => {
    const { client } = makeGitHub(() => Response.json([
      {
        id: 10, user: { login: 'flyhero' }, path: 'src/a.ts', line: null, original_line: 42, start_line: null, side: 'RIGHT',
        body: 'Outdated note', html_url: 'https://github.com/flyhero/antumi/pull/761#discussion_r10', created_at: '2026-12-25T00:00:00Z',
        pull_request_review_id: 5, commit_id: 'abc123', author_association: 'OWNER'
      },
      {
        id: 11, user: { login: 'QH4Ze' }, path: 'src/a.ts', line: 15, original_line: 15, start_line: 12, side: 'RIGHT', start_side: 'LEFT',
        body: 'Reply', html_url: 'https://github.com/flyhero/antumi/pull/761#discussion_r11', created_at: '2026-12-25T01:00:00Z',
        in_reply_to_id: 10, commit_id: 'def456'
      }
    ]))
    const result = await client.inlineComments(repo, 761)
    expect(result.truncated).toBe(false)
    expect(result.comments).toEqual([
      expect.objectContaining({ id: 'diff:10', line: null, originalLine: 42, side: 'RIGHT', reviewId: 'review:5', inReplyToId: null, commitId: 'abc123', association: 'OWNER' }),
      expect.objectContaining({ id: 'diff:11', line: 15, startLine: 12, side: 'RIGHT', startSide: 'LEFT', inReplyToId: 'diff:10', commitId: 'def456' })
    ])
  })

  it('submits reviews, replies to inline comments, and posts issue comments', async () => {
    const { client, calls } = makeGitHub((path, method) => {
      if (path === '/repos/flyhero/antumi/pulls/761/reviews' && method === 'POST') return Response.json({ id: 99, html_url: 'https://github.com/r/99' })
      if (path === '/repos/flyhero/antumi/pulls/761/comments/10/replies' && method === 'POST') return Response.json({ id: 100, html_url: 'https://github.com/c/100' })
      if (path === '/repos/flyhero/antumi/issues/761/comments' && method === 'POST') return Response.json({ id: 101, html_url: 'https://github.com/i/101' })
      return Response.json([])
    })
    const review = await client.submitReview(repo, 761, {
      commitId: 'a'.repeat(40),
      event: 'request_changes',
      body: 'Please guard null',
      comments: [
        { path: 'src/a.ts', line: 12, side: 'RIGHT', body: 'single' },
        { path: 'src/a.ts', line: 20, side: 'RIGHT', startLine: 18, startSide: 'RIGHT', body: 'multi' }
      ]
    })
    expect(review).toEqual({ id: 'review:99', url: 'https://github.com/r/99' })
    expect(calls.find((c) => c.path.endsWith('/reviews'))?.body).toEqual({
      commit_id: 'a'.repeat(40),
      event: 'REQUEST_CHANGES',
      body: 'Please guard null',
      comments: [
        { path: 'src/a.ts', line: 12, side: 'RIGHT', body: 'single' },
        { path: 'src/a.ts', line: 20, side: 'RIGHT', start_line: 18, start_side: 'RIGHT', body: 'multi' }
      ]
    })
    expect(await client.replyInlineComment(repo, 761, 'diff:10', 'Fixed')).toEqual({ id: 'diff:100', url: 'https://github.com/c/100' })
    await expect(client.replyInlineComment(repo, 761, 'note:bad', 'x')).rejects.toMatchObject({ code: 'request-failed' })
    expect(await client.createComment(repo, 761, 'Looks good')).toEqual({ id: 'issue:101', url: 'https://github.com/i/101' })
  })

  it('tracks x-ratelimit-resource buckets separately so non-core headers do not block core calls', async () => {
    const reset = String(Math.floor(Date.now() / 1000) + 120)
    const { client } = makeGitHub((path) => {
      if (path.endsWith('/pulls/761/files?per_page=100&page=1')) {
        return new Response(JSON.stringify([]), {
          headers: { 'content-type': 'application/json', 'x-ratelimit-resource': 'search', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset }
        })
      }
      return Response.json({
        number: 761, html_url: 'https://github.com/flyhero/antumi/pull/761', state: 'open', draft: false, title: 'Review',
        user: { login: 'QH4Ze' }, head: { sha: 'a'.repeat(40), ref: 'feat/code-review', repo: { owner: { login: 'QH4Ze' } } },
        base: { ref: 'main' }, mergeable: true, merged_at: null, updated_at: '2026-12-25T00:00:00Z'
      })
    })
    await client.files(repo, 761)
    const pull = await client.pull(repo, 761)
    expect(pull).toMatchObject({ number: 761, author: 'QH4Ze' })
  })
})

describe('GitLab and CNB report unsupported review capabilities cleanly', () => {
  const emptySources = { credentialsFor: () => [], instanceSettings: () => ({}) }

  it('returns UNSUPPORTED_REVIEW_CAPABILITIES and clear HostErrors', async () => {
    const gitlab = new GitLabClient(emptySources, { glab: async () => null })
    const cnb = new CnbClient(emptySources)
    for (const client of [gitlab, cnb]) {
      expect(client.reviewCapabilities()).toEqual(UNSUPPORTED_REVIEW_CAPABILITIES)
      await expect(client.files()).rejects.toMatchObject({ code: 'request-failed' })
      await expect(client.inlineComments()).rejects.toMatchObject({ code: 'request-failed' })
      await expect(client.submitReview()).rejects.toMatchObject({ code: 'request-failed' })
      await expect(client.replyInlineComment()).rejects.toMatchObject({ code: 'request-failed' })
      await expect(client.createComment()).rejects.toMatchObject({ code: 'request-failed' })
    }
  })
})
