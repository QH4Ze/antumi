import { z } from 'zod'
import { PullRequestCheck, PullRequestProblem, PullRequestRepo, PullRequestReview } from './pull-request'

export const CodeReviewGroup = z.enum(['pinned', 'authored', 'reviewRequested', 'teamReviewRequested'])
export type CodeReviewGroup = z.infer<typeof CodeReviewGroup>

export const CodeReviewStateFilter = z.enum(['open', 'closed', 'all'])
export type CodeReviewStateFilter = z.infer<typeof CodeReviewStateFilter>

export const CodeReviewSide = z.enum(['LEFT', 'RIGHT'])
export type CodeReviewSide = z.infer<typeof CodeReviewSide>

export const CodeReviewSubmitEvent = z.enum(['APPROVE', 'REQUEST_CHANGES', 'COMMENT'])
export type CodeReviewSubmitEvent = z.infer<typeof CodeReviewSubmitEvent>

export const CodeReviewActor = z.object({
  login: z.string().min(1).max(100),
  avatarUrl: z.string().max(2000).nullable(),
  name: z.string().max(200).nullable().optional()
})
export type CodeReviewActor = z.infer<typeof CodeReviewActor>

export const CodeReviewTeam = z.object({
  slug: z.string().min(1).max(200),
  name: z.string().min(1).max(200),
  org: z.string().max(200).optional()
})
export type CodeReviewTeam = z.infer<typeof CodeReviewTeam>

export const CodeReviewLabel = z.object({
  name: z.string().min(1).max(200),
  color: z.string().max(20).nullable(),
  description: z.string().max(500).nullable().optional()
})
export type CodeReviewLabel = z.infer<typeof CodeReviewLabel>

export const CodeReviewSummary = z.object({
  key: z.string().min(1).max(400),
  repo: PullRequestRepo,
  number: z.number().int().positive(),
  url: z.string().max(2000),
  title: z.string().max(500),
  state: z.enum(['open', 'merged', 'closed']),
  draft: z.boolean(),
  author: CodeReviewActor,
  createdAt: z.number(),
  updatedAt: z.number(),
  pinned: z.boolean(),
  pinnedAt: z.number().nullable(),
  groups: z.array(CodeReviewGroup),
  reviewDecision: z.enum(['approved', 'changes_requested', 'review_required']).nullable().optional()
})
export type CodeReviewSummary = z.infer<typeof CodeReviewSummary>

export const CodeReviewListFilter = z.object({
  state: CodeReviewStateFilter.optional(),
  query: z.string().max(300).optional(),
  repo: z.string().max(300).optional()
})
export type CodeReviewListFilter = z.infer<typeof CodeReviewListFilter>

export const CodeReviewListResult = z.object({
  account: CodeReviewActor.nullable(),
  accounts: z.array(CodeReviewActor),
  items: z.array(CodeReviewSummary),
  problem: PullRequestProblem.nullable(),
  fetchedAt: z.number()
})
export type CodeReviewListResult = z.infer<typeof CodeReviewListResult>

export const CodeReviewFileStatus = z.enum(['added', 'modified', 'removed', 'renamed', 'copied', 'changed'])
export type CodeReviewFileStatus = z.infer<typeof CodeReviewFileStatus>

export const CodeReviewFile = z.object({
  filename: z.string().min(1).max(2000),
  previousFilename: z.string().max(2000).nullable(),
  status: CodeReviewFileStatus,
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changes: z.number().int().nonnegative(),
  patch: z.string().nullable(),
  truncated: z.boolean().optional()
})
export type CodeReviewFile = z.infer<typeof CodeReviewFile>

export const CodeReviewReview = PullRequestReview.extend({
  avatarUrl: z.string().max(2000).nullable()
})
export type CodeReviewReview = z.infer<typeof CodeReviewReview>

export const CodeReviewThreadComment = z.object({
  id: z.string().min(1).max(200),
  remoteId: z.number().int().positive().optional(),
  author: z.string().max(100),
  avatarUrl: z.string().max(2000).nullable(),
  path: z.string().max(2000).nullable(),
  line: z.number().int().nullable(),
  startLine: z.number().int().nullable().optional(),
  side: CodeReviewSide.nullable().optional(),
  body: z.string().max(65_536),
  url: z.string().max(2000),
  resolved: z.boolean().nullable(),
  createdAt: z.number(),
  reviewId: z.string().max(200).optional(),
  inReplyToId: z.string().max(200).nullable().optional(),
  commitId: z.string().max(64).nullable().optional()
})
export type CodeReviewThreadComment = z.infer<typeof CodeReviewThreadComment>

export const CodeReviewDetail = CodeReviewSummary.extend({
  body: z.string().max(200_000),
  headRef: z.string().max(500),
  headSha: z.string().max(64),
  baseRef: z.string().max(500),
  baseSha: z.string().max(64),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changedFiles: z.number().int().nonnegative(),
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']),
  labels: z.array(CodeReviewLabel),
  requestedReviewers: z.array(CodeReviewActor),
  requestedTeams: z.array(CodeReviewTeam),
  reviews: z.array(CodeReviewReview),
  comments: z.array(CodeReviewThreadComment),
  checks: z.array(PullRequestCheck),
  files: z.array(CodeReviewFile),
  filesTruncated: z.boolean(),
  actingAccount: CodeReviewActor.nullable(),
  localRepoPaths: z.array(z.string()),
  conversationId: z.string().uuid().nullable(),
  conversationHeadSha: z.string().max(64).nullable(),
  fetchedAt: z.number()
})
export type CodeReviewDetail = z.infer<typeof CodeReviewDetail>

export const CodeReviewDraftComment = z.object({
  id: z.string().uuid(),
  prKey: z.string().min(1).max(400),
  path: z.string().min(1).max(2000),
  side: CodeReviewSide,
  line: z.number().int().positive(),
  startLine: z.number().int().positive().nullable(),
  startSide: CodeReviewSide.nullable(),
  body: z.string().max(65_536),
  source: z.enum(['user', 'ai']),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type CodeReviewDraftComment = z.infer<typeof CodeReviewDraftComment>

export const CodeReviewFinding = z.object({
  path: z.string().trim().min(1).max(2000),
  line: z.number().int().positive(),
  startLine: z.number().int().positive().optional(),
  side: CodeReviewSide.default('RIGHT'),
  severity: z.enum(['critical', 'high', 'medium', 'low', 'info']).default('medium'),
  title: z.string().trim().min(1).max(300),
  comment: z.string().trim().min(1).max(20_000)
})
export type CodeReviewFinding = z.infer<typeof CodeReviewFinding>

export function codeReviewKey(repo: Pick<PullRequestRepo, 'host' | 'owner' | 'name'>, number: number): string {
  return `${repo.host}:${repo.owner.toLowerCase()}/${repo.name.toLowerCase()}#${number}`
}

const GITHUB_PR_URL = /^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)(?:\/(?:files|commits|checks)?)?(?:[?#].*)?$/i

export function parseCodeReviewUrl(input: string): { repo: PullRequestRepo; number: number } | null {
  const match = GITHUB_PR_URL.exec(input.trim())
  if (!match) return null
  const owner = match[1]
  const name = match[2]?.replace(/\.git$/i, '')
  const number = Number(match[3])
  if (!owner || !name || !Number.isSafeInteger(number) || number <= 0) return null
  return { repo: { host: 'github', owner, name }, number }
}

const FINDINGS_BLOCK = /```review-findings\s*\n([\s\S]*?)```/gi

export function parseCodeReviewFindings(markdown: string): CodeReviewFinding[] {
  const results: CodeReviewFinding[] = []
  let match: RegExpExecArray | null
  FINDINGS_BLOCK.lastIndex = 0
  while ((match = FINDINGS_BLOCK.exec(markdown)) !== null) {
    const raw = match[1]?.trim()
    if (!raw) continue
    try {
      const parsed: unknown = JSON.parse(raw)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        const safe = CodeReviewFinding.safeParse(item)
        if (safe.success) results.push(safe.data)
      }
    } catch {
      continue
    }
  }
  return results
}

export function stripCodeReviewFindingsBlocks(markdown: string): string {
  return markdown.replace(FINDINGS_BLOCK, '').trim()
}
