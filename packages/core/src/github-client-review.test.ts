import { describe, expect, it, vi } from 'vitest'
import type { PullRequestRepo } from '@antumi/protocol'
import { GitHubClient, type GhAccount } from './github-client'

const repo: PullRequestRepo = { host: 'github', owner: 'QH4Ze', name: 'antumi' }

function makeClient(reply: (path: string, method: string, body: unknown, token: string) => Response, accounts: GhAccount[] = [{ login: 'QH4Ze', token: 'tok-1' }]) {
  const calls: { path: string; method: string; body: unknown; token: string }[] = []
  const client = new GitHubClient(
    { credentialsFor: vi.fn(() => []) },
    {
      ghAccounts: vi.fn(async () => accounts),
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const path = url.pathname + url.search
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) : undefined
        const token = new Headers(init?.headers).get('authorization') ?? ''
        calls.push({ path, method, body, token })
        if (path === '/repos/QH4Ze/antumi') return Response.json({ default_branch: 'main', permissions: { push: true, pull: true } })
        if (path === '/user') return Response.json({ login: token === 'Bearer tok-2' ? 'reviewer' : 'QH4Ze', avatar_url: 'https://img/u.png', name: 'User' })
        return reply(path, method, body, token)
      }
    }
  )
  return { client, calls }
}

describe('GitHubClient code review APIs', () => {
  it('merges deduplicated PRs across authored, reviewRequested, and teamReviewRequested', async () => {
    const shared = {
      number: 753,
      html_url: 'https://github.com/QH4Ze/antumi/pull/753',
      repository_url: 'https://api.github.com/repos/QH4Ze/antumi',
      title: 'feat(desktop): quota picker',
      state: 'open',
      draft: false,
      user: { login: 'QH4Ze', avatar_url: 'https://img/a.png' },
      created_at: '2026-12-20T00:00:00Z',
      updated_at: '2026-12-24T00:00:00Z'
    }
    const { client } = makeClient((path) => {
      if (path.includes('team-review-requested')) return Response.json({ message: 'Forbidden' }, { status: 403 })
      return Response.json({ items: [shared] })
    })
    const result = await client.searchPullRequests({ filter: { state: 'open' } })
    expect(result.account?.login).toBe('QH4Ze')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.groups).toEqual(['authored', 'reviewRequested'])
  })

  it('fetches PR detail, files, and submits reviews with inline comments', async () => {
    const { client, calls } = makeClient((path, method) => {
      if (path === '/repos/QH4Ze/antumi/pulls/753' && method === 'GET') {
        return Response.json({
          number: 753, html_url: 'https://github.com/QH4Ze/antumi/pull/753', state: 'open', draft: false,
          title: 'Quota picker', body: 'Fixes #742', user: { login: 'QH4Ze', avatar_url: 'https://img/a.png' },
          head: { sha: 'a'.repeat(40), ref: 'feat/quota', repo: { owner: { login: 'QH4Ze' } } },
          base: { ref: 'main', sha: 'b'.repeat(40) }, additions: 214, deletions: 12, changed_files: 1,
          mergeable: true, merged_at: null, created_at: '2026-12-24T01:00:00Z', updated_at: '2026-12-24T02:00:00Z',
          labels: [{ name: 'desktop', color: '0052cc' }],
          requested_reviewers: [{ login: 'flyhero', avatar_url: 'https://img/f.png' }],
          requested_teams: [{ slug: 'core', name: 'Core Team' }]
        })
      }
      if (path.startsWith('/repos/QH4Ze/antumi/pulls/753/files')) {
        return Response.json([{ filename: 'src/a.ts', status: 'modified', additions: 10, deletions: 2, changes: 12, patch: '@@ -1,2 +1,3 @@\n+const x = 1' }])
      }
      if (path === '/repos/QH4Ze/antumi/pulls/753/reviews' && method === 'POST') return Response.json({ id: 1 })
      return Response.json([])
    })
    const detail = await client.pullDetail(repo, 753)
    expect(detail.additions).toBe(214)
    expect(detail.actingAccount?.login).toBe('QH4Ze')
    expect(detail.requestedTeams).toEqual([{ slug: 'core', name: 'Core Team', org: 'QH4Ze' }])

    const files = await client.pullFiles(repo, 753)
    expect(files.files).toHaveLength(1)
    expect(files.truncated).toBe(false)

    await client.createReview(repo, 753, {
      commitId: 'a'.repeat(40),
      event: 'REQUEST_CHANGES',
      body: 'Please fix null check',
      comments: [{ path: 'src/a.ts', line: 2, side: 'RIGHT', startLine: 1, startSide: 'RIGHT', body: 'Guard here' }]
    })
    const reviewPost = calls.find((c) => c.path === '/repos/QH4Ze/antumi/pulls/753/reviews' && c.method === 'POST')
    expect(reviewPost?.body).toEqual({
      commit_id: 'a'.repeat(40),
      event: 'REQUEST_CHANGES',
      body: 'Please fix null check',
      comments: [{ path: 'src/a.ts', line: 2, side: 'RIGHT', start_line: 1, start_side: 'RIGHT', body: 'Guard here' }]
    })
  })

  it('keeps search rate-limit bucket separate so 30/min search headers never block core API calls', async () => {
    const futureReset = String(Math.floor(Date.now() / 1000) + 60)
    const { client } = makeClient((path) => {
      if (path.startsWith('/search/issues')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'x-ratelimit-resource': 'search', 'x-ratelimit-remaining': '27', 'x-ratelimit-reset': futureReset }
        })
      }
      if (path === '/repos/QH4Ze/antumi/pulls/753') {
        return Response.json({
          number: 753, html_url: 'https://github.com/QH4Ze/antumi/pull/753', state: 'open', draft: false,
          title: 'Quota picker', body: '', user: { login: 'QH4Ze', avatar_url: null },
          head: { sha: 'a'.repeat(40), ref: 'feat/quota', repo: { owner: { login: 'QH4Ze' } } },
          base: { ref: 'main', sha: 'b'.repeat(40) }, merged_at: null, updated_at: '2026-12-24T02:00:00Z'
        })
      }
      return Response.json([])
    })
    await client.searchPullRequests({ filter: { state: 'open' } })
    const detail = await client.pullDetail(repo, 753)
    expect(detail.number).toBe(753)
  })
})
