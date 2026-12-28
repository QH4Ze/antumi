import type { PullRequestCheck, PullRequestComment, PullRequestFailure, PullRequestMergeMethod, PullRequestProblem, PullRequestRepo, PullRequestReview } from '@antumi/protocol'

// What PullRequestService needs of a host (GitHub, GitLab, CNB): each client keeps its own credentials,
// talks only to its own API, and answers in these terms.

export type HostErrorOptions = { status?: number; uncertain?: boolean }

// What a host refused or failed, in terms every client can explain.
export class HostError extends Error {
  readonly status?: number
  readonly uncertain?: boolean
  constructor(
    readonly code: PullRequestFailure,
    message: string,
    options?: HostErrorOptions
  ) {
    super(message)
    this.name = 'HostError'
    this.status = options?.status
    this.uncertain = options?.uncertain
  }
}

export function pullRequestProblem(error: unknown): PullRequestProblem {
  if (error instanceof HostError) return { code: error.code, message: error.message }
  return { code: 'request-failed', message: error instanceof Error ? error.message : String(error) }
}

// A pull request as the host has it, reduced to what core keeps. headOwner is null when the fork
// it came from is gone. pipeline: GitLab's head pipeline, whose jobs are its checks, null when it
// has none; GitHub reads checks off the head commit and leaves it out. fork: its branch is in
// another repository, where the host says so outright; else headOwner tells.
export type HostPull = {
  number: number
  url: string
  state: 'open' | 'merged' | 'closed'
  draft: boolean
  title: string
  author?: string | null
  headSha: string
  headRef: string
  headOwner: string | null
  fork?: boolean
  base: string
  mergeable: 'mergeable' | 'conflicting' | 'unknown'
  mergedAt: number | null
  updatedAt: number
  pipeline?: number | null
}

export type CreatePullFields = { title: string; body: string; head: string; base: string; draft: boolean }
export type HostPullFileStatus = 'added' | 'modified' | 'removed' | 'renamed' | 'copied' | 'changed'
export type HostPullFile = {
  filename: string
  previousFilename: string | null
  status: HostPullFileStatus
  additions: number
  deletions: number
  changes: number
  patch: string | null
}
export type HostPullFiles = { files: HostPullFile[]; truncated: boolean }
export type HostDiffSide = 'LEFT' | 'RIGHT'
export type HostInlineComment = {
  id: string
  author: string
  path: string
  line: number | null
  originalLine: number | null
  startLine: number | null
  side: HostDiffSide | null
  startSide: HostDiffSide | null
  body: string
  url: string
  resolved: boolean | null
  createdAt: number
  reviewId?: string
  inReplyToId: string | null
  commitId: string | null
  association?: string
  bot?: boolean
}
export type HostInlineComments = { comments: HostInlineComment[]; truncated: boolean }
export type HostReviewEvent = 'approve' | 'request_changes' | 'comment'
export type HostReviewCapabilities = {
  files: boolean
  inlineComments: boolean
  events: readonly HostReviewEvent[]
  submitInlineComments: boolean
  multilineComments: boolean
  replyInlineComment: boolean
  issueComment: boolean
}
export const UNSUPPORTED_REVIEW_CAPABILITIES: HostReviewCapabilities = {
  files: false,
  inlineComments: false,
  events: [],
  submitInlineComments: false,
  multilineComments: false,
  replyInlineComment: false,
  issueComment: false
}
export type SubmitReviewComment = {
  path: string
  line: number
  side: HostDiffSide
  startLine?: number | null
  startSide?: HostDiffSide | null
  body: string
}
export function isMultilineReviewComment(comment: Pick<SubmitReviewComment, 'line' | 'side' | 'startLine' | 'startSide'>): boolean {
  return comment.startLine != null && (comment.startLine !== comment.line || (comment.startSide ?? comment.side) !== comment.side)
}
export type SubmitReviewFields = {
  commitId: string
  event: HostReviewEvent
  body: string
  comments: readonly SubmitReviewComment[]
}
export type SubmittedReview = { id: string; url: string | null }
export type CreatedComment = { id: string; url: string | null }

// Whose reviews and comments go to an agent on their own: people the repo trusts, by the standing
// the host gives them. Anyone can review a public repo's pull request.
export const REPO_MEMBERS: ReadonlySet<string> = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])

export interface PullRequestHost {
  // Whether any credential for the repo's host is at hand, without asking it; the `auth` blocker.
  available(repo?: PullRequestRepo): Promise<boolean>
  // The account a repo goes by, once chosen; null before.
  accountFor(repo: PullRequestRepo): string | null
  // The names of the user's own accounts there: what those write is the user's.
  accounts(repo: PullRequestRepo): Promise<string[]>
  defaultBranch(repo: PullRequestRepo): Promise<string>
  pull(repo: PullRequestRepo, number: number): Promise<HostPull>
  // Every pull request whose head is the branch in this repo (not a fork's), open or not, newest first.
  pullsByHead(repo: PullRequestRepo, branch: string): Promise<HostPull[]>
  createPull(repo: PullRequestRepo, fields: CreatePullFields): Promise<HostPull>
  checks(repo: PullRequestRepo, pull: Pick<HostPull, 'headSha' | 'pipeline'>): Promise<PullRequestCheck[]>
  reviews(repo: PullRequestRepo, number: number): Promise<PullRequestReview[]>
  comments(repo: PullRequestRepo, number: number): Promise<PullRequestComment[]>
  // The end of a failed job's log, or null when there is none to read.
  jobLogTail(repo: PullRequestRepo, jobId: string): Promise<string | null>
  // Merges only while the head is still `sha`; the host refuses when it moved.
  merge(repo: PullRequestRepo, number: number, method: PullRequestMergeMethod, sha: string): Promise<void>
  // What review reading and writing actions this host supports.
  reviewCapabilities(repo: PullRequestRepo): HostReviewCapabilities
  // The login name that will act on `repo`, resolving the chosen credential once when needed.
  actingAccount(repo: PullRequestRepo): Promise<string | null>
  // Changed files and unified patches of a pull request.
  files(repo: PullRequestRepo, number: number): Promise<HostPullFiles>
  // Diff-anchored review comments with thread links and line coordinates.
  inlineComments(repo: PullRequestRepo, number: number): Promise<HostInlineComments>
  // Submits a review (verdict, body, and optional inline comments) anchored to `fields.commitId`.
  submitReview(repo: PullRequestRepo, number: number, fields: SubmitReviewFields): Promise<SubmittedReview>
  // Replies to an inline diff comment identified by its host-scoped string id.
  replyInlineComment(repo: PullRequestRepo, number: number, commentId: string, body: string): Promise<CreatedComment>
  // Posts a top-level discussion comment on the pull request.
  createComment(repo: PullRequestRepo, number: number, body: string): Promise<CreatedComment>
}

// The last `max` bytes of a stream, so a huge log is never held whole.
export async function readTail(body: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const reader = body.getReader()
  let chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
    while (size - (chunks[0]?.byteLength ?? 0) >= max && chunks.length > 1) size -= chunks.shift()?.byteLength ?? 0
  }
  const bytes = Buffer.concat(chunks)
  chunks = []
  return bytes.subarray(Math.max(0, bytes.byteLength - max)).toString('utf8')
}

export const isoTime = (iso: string | null | undefined): number | null => {
  const ms = iso ? Date.parse(iso) : NaN
  return Number.isNaN(ms) ? null : ms
}
