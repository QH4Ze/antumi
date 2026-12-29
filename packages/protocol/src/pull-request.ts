import { z } from 'zod'
import { isHelper, type Conversation } from './conversation'
import { PullRequestHostKind, PullRequestPause } from './pull-request-note'
import { checkMove, type Task } from './task'

// A pull request for a task's branch in one of its repos (feature pull-requests), or for the branch
// a plain conversation works on (feature pull-request-conversations). Core opens it on
// the host, remembers it, and keeps a copy of what the host says about it; a client never talks to
// the host itself. GitLab calls one a merge request. GitLab and CNB also support instances
// the user signed in to.

// owner: the GitHub account, or the GitLab/CNB namespace, which nests (group/sub). origin: where a GitLab
// instance other than gitlab.com is (scheme, host, port and the path it is installed under), whose
// API is `<origin>/api/v4`. CNB uses its plugin's API address. Absent for the public default sites.
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/
const SAFE_NAMESPACE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/

function validRepoSegment(value: string): boolean {
  return SAFE_SEGMENT.test(value) && value !== '.' && value !== '..'
}

function validRepoNamespace(value: string): boolean {
  return SAFE_NAMESPACE.test(value) && value.split('/').every((part) => part !== '.' && part !== '..')
}

export const PullRequestRepo = z.object({
  host: PullRequestHostKind,
  owner: z.string().min(1).max(500),
  name: z.string().min(1).max(255),
  origin: z.string().url().max(500).optional()
}).superRefine((value, ctx) => {
  const ownerOk = value.host === 'github' ? validRepoSegment(value.owner) : validRepoNamespace(value.owner)
  if (!ownerOk) ctx.addIssue({ code: 'custom', path: ['owner'], message: 'invalid repository owner' })
  if (!validRepoSegment(value.name)) ctx.addIssue({ code: 'custom', path: ['name'], message: 'invalid repository name' })
})
export type PullRequestRepo = z.infer<typeof PullRequestRepo>

// What a client reads beyond the protocol version, declared in system.hello (`reads`): core keeps
// links on a host a client does not name out of what it sends that client, as an older client's
// schema refuses them, and with them every link in the same answer.
export const PULL_REQUEST_GITLAB = 'pull-requests-gitlab'
export const PULL_REQUEST_CNB = 'pull-requests-cnb'
// A client from before conversations had pull requests files a link by its task, so it is sent none
// of a conversation's.
export const PULL_REQUEST_CONVERSATIONS = 'pull-request-conversations'
export const CLIENT_READS = [PULL_REQUEST_GITLAB, PULL_REQUEST_CNB, PULL_REQUEST_CONVERSATIONS] as const

// Where each host shows a pull or merge request: under its repository's page, at the number. Pages
// under it (its changed files, a comment) name the same one; GitLab's older addresses have no `/-`.
// An address carrying a login is none. Told by the path alone, so an instance of one's own counts.
const PULL_REQUEST_PAGES: readonly (readonly [PullRequestHostKind, RegExp])[] = [
  ['github', /^(?<origin>https?:\/\/[^/?#@]+)(?<repo>\/[^/?#]+\/[^/?#]+)\/pull\/(?<number>[1-9]\d{0,9})(?:[/?#]|$)/i],
  ['gitlab', /^(?<origin>https?:\/\/[^/?#@]+)(?<repo>\/[^?#]+?)(?:\/-)?\/merge_requests\/(?<number>[1-9]\d{0,9})(?:[/?#]|$)/i],
  ['cnb', /^(?<origin>https?:\/\/[^/?#@]+)(?<repo>\/[^?#]+?)\/-\/pulls\/(?<number>[1-9]\d{0,9})(?:[/?#]|$)/i]
]
// The pull or merge request a page's address names: the kind of host, its repository's page and the
// number; null for any other page. Whether the site is one of that host is for who reaches it to say.
export function pullRequestPage(url: string): { host: PullRequestHostKind; repository: string; number: number } | null {
  for (const [host, page] of PULL_REQUEST_PAGES) {
    const groups = page.exec(url)?.groups
    if (groups?.origin && groups.repo && groups.number) return { host, repository: `${groups.origin}${groups.repo}`, number: Number(groups.number) }
  }
  return null
}
export const pullRequestPageHost = (url: string): PullRequestHostKind | null => pullRequestPage(url)?.host ?? null

// What the host calls one, in the interface's words: GitLab's are merge requests.
export const pullRequestNoun = (host: PullRequestHostKind | undefined): 'PR' | 'MR' => (host === 'gitlab' ? 'MR' : 'PR')

// CNB's public creation API has no draft field.
export const supportsDraftPullRequest = (host: PullRequestHostKind | undefined): boolean => host !== 'cnb'

// A check run or commit status on the head commit, in the terms both share.
export const PullRequestCheck = z.object({
  id: z.string().min(1).max(200),
  name: z.string().max(200),
  state: z.enum(['queued', 'running', 'success', 'failure', 'skipped', 'neutral']),
  url: z.string().max(2000).nullable(),
  completedAt: z.number().nullable(),
  // How a finished check ended as the host says it (cancelled, action_required, ...), where state
  // is too coarse to tell. Older cores leave it out.
  conclusion: z.string().max(50).optional()
})
export type PullRequestCheck = z.infer<typeof PullRequestCheck>

export const PullRequestReview = z.object({
  id: z.string().min(1).max(200),
  author: z.string().max(100),
  state: z.enum(['approved', 'changes_requested', 'commented']),
  body: z.string().max(20_000),
  submittedAt: z.number(),
  // The reviewer's standing in the repo as the host gives it (OWNER, MEMBER, COLLABORATOR, NONE, ...).
  // Older cores leave it out.
  association: z.string().max(50).optional(),
  // Written by a program's account, as the host says.
  bot: z.boolean().optional()
})
export type PullRequestReview = z.infer<typeof PullRequestReview>

// A comment on the diff (path and line) or on the conversation (neither).
export const PullRequestComment = z.object({
  id: z.string().min(1).max(200),
  author: z.string().max(100),
  path: z.string().max(2000).nullable(),
  line: z.number().int().nullable(),
  body: z.string().max(20_000),
  url: z.string().max(2000),
  resolved: z.boolean().nullable(),
  createdAt: z.number(),
  // A comment on the diff made as part of a review, by that review's id. Older cores leave it out.
  reviewId: z.string().max(200).optional(),
  // As a review's; left out where the host does not say.
  association: z.string().max(50).optional(),
  bot: z.boolean().optional()
})
export type PullRequestComment = z.infer<typeof PullRequestComment>

export const PullRequestStatus = z.object({
  state: z.enum(['open', 'merged', 'closed']),
  draft: z.boolean(),
  title: z.string().max(500),
  headSha: z.string(),
  base: z.string(),
  // unknown while the host is still computing it, or when it did not say.
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']),
  checks: z.array(PullRequestCheck),
  reviews: z.array(PullRequestReview),
  comments: z.array(PullRequestComment),
  mergedAt: z.number().nullable(),
  updatedAt: z.number()
})
export type PullRequestStatus = z.infer<typeof PullRequestStatus>

export const PULL_REQUEST_FAILURES = ['auth-failed', 'forbidden', 'not-found', 'rate-limited', 'request-failed'] as const
export const PullRequestFailure = z.enum(PULL_REQUEST_FAILURES)
export type PullRequestFailure = z.infer<typeof PullRequestFailure>

export const PullRequestProblem = z.object({ code: PullRequestFailure, message: z.string() })
export type PullRequestProblem = z.infer<typeof PullRequestProblem>

// Core watching a pull request for the agent (feature pull-request-watch): the agent is woken only
// for what is new on it. Off by default, as each wake-up is a turn.
export const PullRequestWatch = z.object({
  // Core pushes what a turn committed. The user's alone to turn on.
  autoPush: z.boolean(),
  paused: PullRequestPause.nullable(),
  // Comments and reviews the agent has not been told of yet.
  unread: z.number().int().nonnegative(),
  // Why the last push of core's own failed; null once the host has the commits.
  pushError: z.string().max(2000).nullable()
})
export type PullRequestWatch = z.infer<typeof PullRequestWatch>

export const PullRequestLink = z.object({
  // Whose it is: a task's id, or with `of` that of a plain conversation. A task's conversation has
  // none of its own, as the task's are its too (pullRequestOwner).
  taskId: z.string(),
  of: z.literal('conversation').optional(),
  // Found on the branch the conversation has checked out, and so replaced once that is another.
  found: z.boolean().optional(),
  // Its branch is in another repository, where core never pushes.
  fork: z.boolean().optional(),
  repoPath: z.string(),
  repo: PullRequestRepo,
  number: z.number().int().positive(),
  url: z.string().max(2000),
  headBranch: z.string(),
  base: z.string(),
  // What the host last said; null until first fetched.
  status: PullRequestStatus.nullable(),
  // The last fetch failed; `status` keeps what the one before it found.
  problem: PullRequestProblem.nullable(),
  fetchedAt: z.number().nullable(),
  refreshing: z.boolean(),
  // Core watches it for the owner's agent; absent while it does not.
  watch: PullRequestWatch.optional()
})
export type PullRequestLink = z.infer<typeof PullRequestLink>

// Whose pull requests a conversation shows: its task's, or its own.
export const pullRequestOwner = (conversation: Pick<Conversation, 'id' | 'taskId'>): string => conversation.taskId ?? conversation.id

// Whether a conversation has pull requests: one of the user's own that works in a project. What
// others opened to have work done answers to them, and they show it.
export function holdsPullRequests(conversation: Pick<Conversation, 'taskId' | 'projectPaths' | 'managedWorkspace' | 'parentConversationId' | 'agentCallId' | 'squadRunId' | 'discussionId' | 'channel' | 'helperOf'>): boolean {
  if (conversation.parentConversationId || conversation.agentCallId || conversation.squadRunId || conversation.discussionId || conversation.channel || isHelper(conversation)) return false
  return Boolean(conversation.taskId) || (!conversation.managedWorkspace && conversation.projectPaths.length > 0)
}

// Why a branch cannot have a pull request opened for it, the first that applies, in this order.
// not-github: origin is on no host Antumi can open one on (github.com, or a GitLab it has a
// credential for); the id is kept from when it was GitHub alone. auth: no credential for the host
// on this machine, which asking the host for the rest would need. existing-pr: one is open or
// merged for the branch already, given in `existing`. dirty: changes not committed, which the pull
// request would not carry. base-missing: the branch it started from is not on the remote, as a
// dependency's branch is not until pushed; `baseFallback` is the remote's default branch, offered
// instead.
export const PULL_REQUEST_BLOCKERS = ['not-github', 'detached-head', 'auth', 'head-is-default', 'existing-pr', 'dirty', 'no-commits', 'base-missing'] as const
export const PullRequestBlocker = z.enum(PULL_REQUEST_BLOCKERS)
export type PullRequestBlocker = z.infer<typeof PullRequestBlocker>

export const PullRequestEligibility = z.object({
  repoPath: z.string(),
  repo: PullRequestRepo.nullable(),
  headBranch: z.string().nullable(),
  // The base as the host names it (`main`, not `origin/main`), from where the task's branch started.
  base: z.string().nullable(),
  baseFallback: z.string().nullable(),
  // The branch has commits the remote lacks, or no upstream yet; creating pushes first.
  needsPush: z.boolean(),
  blocker: PullRequestBlocker.nullable(),
  existing: PullRequestLink.nullable(),
  // Whether the project's config asks for drafts (ProjectConfig.pullRequest.draft).
  draftDefault: z.boolean().optional()
})
export type PullRequestEligibility = z.infer<typeof PullRequestEligibility>

export const PullRequestDraft = z.object({ title: z.string(), body: z.string(), model: z.string().nullable() })
export type PullRequestDraft = z.infer<typeof PullRequestDraft>

export const PULL_REQUEST_MERGE_METHODS = ['squash', 'merge', 'rebase'] as const
export const PullRequestMergeMethod = z.enum(PULL_REQUEST_MERGE_METHODS)
export type PullRequestMergeMethod = z.infer<typeof PullRequestMergeMethod>

// The ways a host merges, the default first. GitLab squashes or not per merge; whether it rebases
// is the project's merge method, not the request's. CNB cannot atomically verify the expected head.
export function mergeMethodsFor(host: PullRequestHostKind): readonly PullRequestMergeMethod[] {
  return host === 'cnb' ? [] : host === 'gitlab' ? ['squash', 'merge'] : PULL_REQUEST_MERGE_METHODS
}

// What of a pull request is handed to the task's agent: failed checks, or review comments.
export const PullRequestHandoffKind = z.enum(['checks', 'reviews'])
export type PullRequestHandoffKind = z.infer<typeof PullRequestHandoffKind>

// Antumi's MCP tools for the agent of a task: what its pull requests stand at, and opening one,
// which the user confirms in the chat first where the agent asks nothing for MCP tools. watch: has
// core watch it for the agent, or stop.
export const PULL_REQUEST_TOOLS = {
  status: 'antumi_pull_request_status',
  create: 'antumi_pull_request_create',
  watch: 'antumi_pull_request_watch'
} as const

// How an agent's request to open a pull request went: opened (or found already open), waiting on
// the user, or refused by them.
export const AgentPullRequestRun = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('created'), link: PullRequestLink }),
  z.object({ outcome: z.literal('awaiting') }),
  z.object({ outcome: z.literal('denied') })
])
export type AgentPullRequestRun = z.infer<typeof AgentPullRequestRun>

export type AcceptOnMergeBlocker = 'not-finished' | 'not-merged'

// A task whose work is merged on the host can be accepted on the strength of that: it is still the
// user's move (or, by their setting, core's on their behalf), never the host's. Every repo the task
// writes to must have a merged pull request; a reference project has none.
export function checkAcceptOnMerge(task: Pick<Task, 'status' | 'repos'>, links: readonly Pick<PullRequestLink, 'repoPath' | 'status'>[]): AcceptOnMergeBlocker | null {
  if (task.status === 'pending' || checkMove(task, 'done') !== null) return 'not-finished'
  const repos = task.repos.filter((repo) => !repo.reference)
  if (repos.length === 0) return 'not-merged'
  return repos.every((repo) => links.some((link) => link.repoPath === repo.path && link.status?.state === 'merged')) ? null : 'not-merged'
}
