import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Conversation, PullRequestRepo } from '@antumi/protocol'
import { CodeReviewService, type CodeReviewConversations } from './code-review-service'
import { CodeReviewStore } from './code-review-store'
import { GitHubClient } from './github-client'
import { TaskStore } from './task-store'

const repo: PullRequestRepo = { host: 'github', owner: 'QH4Ze', name: 'antumi' }
const dirs: string[] = []

function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-cr-'))
  dirs.push(dir)
  const dbPath = path.join(dir, 'core.db')
  const taskStore = new TaskStore(dbPath)
  taskStore.close()
  const store = new CodeReviewStore(dbPath)
  const createdReviews: unknown[] = []
  const github = new GitHubClient(
    { credentialsFor: vi.fn(() => []) },
    {
      ghAccounts: vi.fn(async () => [{ login: 'reviewer', token: 'tok' }]),
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const p = url.pathname + url.search
        if (p === '/repos/QH4Ze/antumi') return Response.json({ default_branch: 'main', permissions: { push: true, pull: true } })
        if (p === '/user') return Response.json({ login: 'reviewer', avatar_url: 'https://img/r.png', name: 'Reviewer' })
        if (p.startsWith('/search/issues')) return Response.json({ items: [] })
        if (p === '/repos/QH4Ze/antumi/pulls/753') {
          return Response.json({
            number: 753, html_url: 'https://github.com/QH4Ze/antumi/pull/753', state: 'open', draft: false,
            title: 'Quota picker', body: 'Body text', user: { login: 'QH4Ze', avatar_url: 'https://img/a.png' },
            head: { sha: 'a'.repeat(40), ref: 'feat/quota', repo: { owner: { login: 'QH4Ze' } } },
            base: { ref: 'main', sha: 'b'.repeat(40) }, additions: 10, deletions: 2, changed_files: 1,
            mergeable: true, merged_at: null, created_at: '2026-12-24T00:00:00Z', updated_at: '2026-12-24T01:00:00Z',
            labels: [], requested_reviewers: [], requested_teams: []
          })
        }
        if (p.startsWith('/repos/QH4Ze/antumi/pulls/753/files')) {
          return Response.json([{ filename: 'src/a.ts', status: 'modified', additions: 10, deletions: 2, changes: 12, patch: '@@ -1 +1 @@\n-old\n+new' }])
        }
        if (p === '/repos/QH4Ze/antumi/pulls/753/reviews' && init?.method === 'POST') {
          createdReviews.push(JSON.parse(String(init.body)))
          return Response.json({ id: 99 })
        }
        if (p.includes('/check-runs')) return Response.json({ check_runs: [] })
        if (p.includes('/status')) return Response.json({ statuses: [] })
        return Response.json([])
      }
    }
  )

  const convs = new Map<string, Conversation>()
  const sent: { id: string; text: string }[] = []
  const deleted: string[] = []
  const conversations: CodeReviewConversations = {
    get: (id) => {
      const c = convs.get(id)
      if (!c) throw new Error('missing')
      return c
    },
    create: vi.fn(async (agent, projectPaths, _allowBypass, start) => {
      const id = crypto.randomUUID()
      const c = { id, title: start?.title ?? 'Review', agent, projectPaths: [...projectPaths], codeReviewKey: start?.codeReviewKey ?? null } as unknown as Conversation
      convs.set(id, c)
      return c
    }),
    send: vi.fn(async (id, text) => { sent.push({ id, text }) }),
    delete: vi.fn(async (id) => { deleted.push(id); convs.delete(id) })
  }

  const service = new CodeReviewService(
    store,
    github,
    { recent: () => ['/repo/antumi'] },
    conversations,
    { defaultAgent: () => 'codex', resolveRemote: async () => repo }
  )
  return { store, service, createdReviews, sent, deleted, conversations }
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('CodeReviewService', () => {
  it('opens PR by URL, matches local repo, pins, manages drafts and submits review', async () => {
    const { store, service, createdReviews } = setup()
    try {
      const detail = await service.openUrl('https://github.com/QH4Ze/antumi/pull/753')
      expect(detail.number).toBe(753)
      expect(detail.localRepoPaths).toEqual(['/repo/antumi'])
      expect(detail.actingAccount?.login).toBe('reviewer')

      service.pin(detail.key, true)
      expect((await service.list()).items.map((item) => item.key)).toContain(detail.key)

      const draft = service.upsertDraft({ prKey: detail.key, path: 'src/a.ts', side: 'RIGHT', line: 1, body: 'Looks good', source: 'ai' })
      expect(service.listDrafts(detail.key)).toHaveLength(1)

      await service.submitReview({ repo, number: 753, event: 'APPROVE', body: 'LGTM', commitId: detail.headSha, draftIds: [draft.id] })
      expect(createdReviews).toHaveLength(1)
      expect(service.listDrafts(detail.key)).toHaveLength(0)
    } finally {
      store.close()
    }
  })

  it('starts private AI review chat with PR diff context and deletes old session on reset', async () => {
    const { store, service, sent, deleted } = setup()
    try {
      const first = await service.startChat({ repo, number: 753, prompt: '查回归', localRepoPath: '/repo/antumi' })
      expect(sent).toHaveLength(1)
      expect(sent[0]?.text).toContain('Quota picker')
      expect(sent[0]?.text).toContain('review-findings')
      expect(sent[0]?.text).toContain('/repo/antumi')

      const followUp = await service.startChat({ repo, number: 753, prompt: '展开第二点' })
      expect(followUp.conversationId).toBe(first.conversationId)
      expect(sent[1]?.text).toBe('展开第二点')

      const reset = await service.startChat({ repo, number: 753, prompt: '重审', reset: true })
      expect(reset.conversationId).not.toBe(first.conversationId)
      expect(deleted).toEqual([first.conversationId])
    } finally {
      store.close()
    }
  })
})
