import { z } from 'zod'
import { AgentKind } from './agent'
import { MAX_TASK_REPOS } from './task-limits'

// What a plugin reads of Antumi's own data through the host (docs/PLUGIN-SYSTEM-PLAN.md, 宿主 API):
// narrow records of their own, never the types clients use, so Antumi can change those freely.
// Core maps into them in one place per area (plugin-tasks.ts, plugin-conversations.ts, …). They
// carry no credential, account, provider payload or path outside a project or its worktree.

// Agent kinds stay plain strings in what a plugin reads: Antumi adds agents often, and a plugin
// built before one must still read a record that names it.
const AgentName = z.string().min(1).max(40)
const Id = z.string().min(1).max(200)
const Path = z.string().min(1).max(4096)
const Url = z.string().max(2000)

export const PLUGIN_LIST_LIMIT = 200
export const PLUGIN_TEXT_LIMIT = 16_000
export const PLUGIN_ITEMS_PAGE_LIMIT = 100
// A page of conversation items is cut before it passes this many bytes of JSON.
export const PLUGIN_ITEMS_PAGE_BYTES = 256 * 1024
export const PLUGIN_TOOL_EXCERPT = 1000
export const PLUGIN_DIFF_BYTES = 256 * 1024
export const PLUGIN_CHANGED_FILES_LIMIT = 500
// The reviews or the comments of a pull request, the oldest left out past this many bytes of JSON.
export const PLUGIN_PULL_REQUEST_LIST_BYTES = 256 * 1024
export const PLUGIN_PULL_REQUEST_FILES_LIMIT = 300
export const PLUGIN_PULL_REQUEST_FILES_BYTES = 512 * 1024
export const PLUGIN_PULL_REQUEST_PATCH_LIMIT = 64 * 1024
export const PLUGIN_REVIEW_COMMENTS_LIMIT = 50
export const PLUGIN_PROMPT_LIMIT = 16_000
export const PLUGIN_ANSWER_LIMIT = 8000
export const PLUGIN_ANSWER_TOKENS_MAX = 8192
export const PLUGIN_SOURCE_MARKDOWN_LIMIT = 64 * 1024
export const PLUGIN_SOURCE_COMMENTS_LIMIT = 50
export const PLUGIN_SOURCE_COMMENT_LIMIT = 4000

// The issue a task or conversation came from.
export const PluginSourceRef = z.object({ provider: Id, instance: Id, key: Id, url: Url, title: z.string().max(500).nullable() })
export type PluginSourceRef = z.infer<typeof PluginSourceRef>

export const PLUGIN_TASK_STATUSES = ['pending', 'running', 'review', 'done', 'abandoned'] as const
export const PluginTaskStatus = z.enum(PLUGIN_TASK_STATUSES)
export type PluginTaskStatus = z.infer<typeof PluginTaskStatus>

// plugin: the plugin that created it, absent when the user did.
export const PluginTask = z.object({
  id: Id,
  title: z.string().max(1000),
  details: z.string().max(100_000),
  status: PluginTaskStatus,
  agent: AgentName.nullable(),
  // The saved agent it is given to, by its name.
  profileName: z.string().max(100).nullable(),
  // The first is primary. worktreePath: where its agent works, once it has started there.
  projects: z.array(z.object({ path: Path, branch: z.string().max(500).nullable(), worktreePath: Path.nullable(), reference: z.boolean() })),
  dependsOn: z.array(Id),
  source: PluginSourceRef.nullable(),
  conversationId: Id.nullable(),
  awaitingInput: z.boolean(),
  plugin: z.string().max(120).optional(),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type PluginTask = z.infer<typeof PluginTask>

// stopped: no agent process · starting · idle: up, no turn running · running · waiting: on the user.
export const PLUGIN_CONVERSATION_STATES = ['stopped', 'starting', 'idle', 'running', 'waiting'] as const
export const PluginConversationState = z.enum(PLUGIN_CONVERSATION_STATES)
export type PluginConversationState = z.infer<typeof PluginConversationState>
export const PLUGIN_TURN_STATES = ['completed', 'interrupted', 'failed'] as const
export const PluginTurnState = z.enum(PLUGIN_TURN_STATES)
export type PluginTurnState = z.infer<typeof PluginTurnState>

// Titles and state only: what was said is conversations.items, under conversations:content.
export const PluginConversation = z.object({
  id: Id,
  title: z.string().max(1000),
  agent: AgentName,
  profileName: z.string().max(100).nullable(),
  // Empty where it works in a folder Antumi made for it rather than in a project.
  projects: z.array(Path),
  taskId: Id.nullable(),
  routineId: Id.nullable(),
  state: PluginConversationState,
  lastTurn: PluginTurnState.nullable(),
  archived: z.boolean(),
  pinned: z.boolean(),
  source: PluginSourceRef.nullable(),
  plugin: z.string().max(120).optional(),
  // Whether it only reads, as its workspace is given it. Absent from an Antumi that takes no
  // readOnly at conversations.create: there, one asked to read only was opened as any other.
  readOnly: z.boolean().optional(),
  createdAt: z.number(),
  updatedAt: z.number()
})
export type PluginConversation = z.infer<typeof PluginConversation>

const ItemBase = z.object({ id: Id, at: z.number() })
export const PLUGIN_TOOL_STATUSES = ['running', 'done', 'failed', 'denied', 'interrupted'] as const
// What was said, as a plugin reads it: no reasoning, no raw tool output beyond an excerpt, images
// by count. truncated: the text was cut at PLUGIN_TEXT_LIMIT (an excerpt, at PLUGIN_TOOL_EXCERPT).
export const PluginChatItem = z.discriminatedUnion('kind', [
  // plugin: the plugin that sent it, absent for the user's own.
  ItemBase.extend({ kind: z.literal('user'), text: z.string().max(PLUGIN_TEXT_LIMIT), truncated: z.boolean(), images: z.number().int().nonnegative(), plugin: z.string().max(120).optional() }),
  ItemBase.extend({ kind: z.literal('assistant'), text: z.string().max(PLUGIN_TEXT_LIMIT), truncated: z.boolean(), streaming: z.boolean() }),
  ItemBase.extend({ kind: z.literal('tool'), name: z.string().max(200), summary: z.string().max(500), status: z.enum(PLUGIN_TOOL_STATUSES), excerpt: z.string().max(PLUGIN_TOOL_EXCERPT).nullable(), truncated: z.boolean() }),
  ItemBase.extend({
    kind: z.literal('turn'), state: PluginTurnState, durationMs: z.number().nullable(),
    failure: z.string().max(100).nullable(),
    usage: z.object({ input: z.number().nullable(), output: z.number().nullable(), total: z.number().nullable() }).nullable()
  })
])
export type PluginChatItem = z.infer<typeof PluginChatItem>

export const PLUGIN_FILE_STATES = ['added', 'modified', 'deleted', 'renamed', 'untracked'] as const
export const PluginChangedFile = z.object({
  path: Path, oldPath: Path.nullable(), state: z.enum(PLUGIN_FILE_STATES),
  additions: z.number().int().nullable(), deletions: z.number().int().nullable()
})
export type PluginChangedFile = z.infer<typeof PluginChangedFile>
// One project's changes: a task's since its branch started, a conversation's uncommitted ones.
// commits: since the branch started (a task) or the conversation did, null where not known.
export const PluginProjectChanges = z.object({
  path: Path, branch: z.string().max(500).nullable(), commits: z.number().int().nonnegative().nullable(),
  files: z.array(PluginChangedFile).max(PLUGIN_CHANGED_FILES_LIMIT), truncated: z.boolean()
})
export type PluginProjectChanges = z.infer<typeof PluginProjectChanges>

export const PluginPullRequest = z.object({
  project: Path,
  number: z.number().int().positive(),
  url: Url,
  headBranch: z.string().max(500),
  base: z.string().max(500),
  // null until Antumi first read it from the host.
  state: z.enum(['open', 'merged', 'closed']).nullable(),
  draft: z.boolean().nullable(),
  title: z.string().max(500).nullable(),
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']).nullable(),
  checks: z.object({ passed: z.number().int(), failed: z.number().int(), pending: z.number().int() }).nullable(),
  fetchedAt: z.number().nullable()
})
export type PluginPullRequest = z.infer<typeof PluginPullRequest>

// A pull request read from its host for the plugin (pullRequests.*), whether or not a task has it.
// host stays a plain string, as an agent's kind does: github, gitlab, cnb. repository: owner/name,
// the owner nesting on GitLab and CNB. What the host did not say is null.
export const PluginPullRequestDetail = z.object({
  host: z.string().min(1).max(40),
  repository: z.string().min(1).max(800),
  number: z.number().int().positive(),
  url: Url,
  state: z.enum(['open', 'merged', 'closed']),
  draft: z.boolean(),
  title: z.string().max(500),
  headBranch: z.string().max(500),
  headSha: z.string().min(1).max(100).nullable(),
  base: z.string().max(500),
  // unknown while the host is still computing it, or when it did not say.
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']),
  mergedAt: z.number().nullable(),
  updatedAt: z.number().nullable()
})
export type PluginPullRequestDetail = z.infer<typeof PluginPullRequestDetail>

export const PluginPullRequestCheck = z.object({
  id: Id,
  name: z.string().max(200),
  state: z.enum(['queued', 'running', 'success', 'failure', 'skipped', 'neutral']),
  // How it ended in the host's own word (cancelled, action_required, …), where it gave one.
  conclusion: z.string().max(50).nullable(),
  url: Url.nullable(),
  completedAt: z.number().nullable()
})
export type PluginPullRequestCheck = z.infer<typeof PluginPullRequestCheck>

// text: what the reviewer wrote with the verdict, often empty. Untrusted, as a comment's is.
// truncated: it was cut at PLUGIN_TEXT_LIMIT.
export const PluginPullRequestReview = z.object({
  id: Id,
  author: z.string().max(100),
  state: z.enum(['approved', 'changes_requested', 'commented']),
  text: z.string().max(PLUGIN_TEXT_LIMIT),
  truncated: z.boolean(),
  submittedAt: z.number().nullable()
})
export type PluginPullRequestReview = z.infer<typeof PluginPullRequestReview>

// A comment on the conversation, never one on the diff.
export const PluginPullRequestComment = z.object({
  id: Id,
  author: z.string().max(100),
  text: z.string().max(PLUGIN_TEXT_LIMIT),
  truncated: z.boolean(),
  url: Url,
  createdAt: z.number().nullable()
})
export type PluginPullRequestComment = z.infer<typeof PluginPullRequestComment>

// A changed file in a pull request, with its unified patch when within budget.
export const PluginPullRequestFile = z.object({
  path: Path,
  previousPath: Path.nullable(),
  status: z.enum(['added', 'modified', 'removed', 'renamed', 'copied', 'changed']),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  changes: z.number().int().nonnegative(),
  patch: z.string().max(PLUGIN_PULL_REQUEST_PATCH_LIMIT).nullable(),
  patchTruncated: z.boolean()
})
export type PluginPullRequestFile = z.infer<typeof PluginPullRequestFile>

// A review comment anchored to a diff line, with thread links. Untrusted text.
export const PluginPullRequestDiffComment = z.object({
  id: Id,
  author: z.string().max(100),
  path: Path,
  line: z.number().int().nullable(),
  originalLine: z.number().int().nullable(),
  startLine: z.number().int().nullable(),
  side: z.enum(['LEFT', 'RIGHT']).nullable(),
  startSide: z.enum(['LEFT', 'RIGHT']).nullable(),
  text: z.string().max(PLUGIN_TEXT_LIMIT),
  truncated: z.boolean(),
  url: Url,
  resolved: z.boolean().nullable(),
  reviewId: Id.nullable(),
  inReplyToId: Id.nullable(),
  commitId: z.string().max(100).nullable(),
  createdAt: z.number().nullable()
})
export type PluginPullRequestDiffComment = z.infer<typeof PluginPullRequestDiffComment>

export const PLUGIN_PULL_REQUEST_REVIEW_EVENTS = ['approve', 'request_changes', 'comment'] as const
export const PluginPullRequestReviewEvent = z.enum(PLUGIN_PULL_REQUEST_REVIEW_EVENTS)
export type PluginPullRequestReviewEvent = z.infer<typeof PluginPullRequestReviewEvent>

export const PluginPullRequestReviewCommentInput = z.object({
  path: z.string().trim().min(1).max(2000),
  line: z.number().int().positive(),
  side: z.enum(['LEFT', 'RIGHT']).default('RIGHT'),
  startLine: z.number().int().positive().optional(),
  startSide: z.enum(['LEFT', 'RIGHT']).optional(),
  body: z.string().trim().min(1).max(PLUGIN_TEXT_LIMIT)
}).refine((comment) => comment.startSide === undefined || comment.startLine !== undefined, { message: 'startSide requires startLine' })
export type PluginPullRequestReviewCommentInput = z.infer<typeof PluginPullRequestReviewCommentInput>

export const PluginPullRequestReviewCapabilities = z.object({
  host: z.string().min(1).max(40),
  files: z.boolean(),
  inlineComments: z.boolean(),
  events: z.array(PluginPullRequestReviewEvent),
  submitInlineComments: z.boolean(),
  multilineComments: z.boolean(),
  replyInlineComment: z.boolean(),
  issueComment: z.boolean(),
  // The login name that will author a review on this repo (never a token), for review UI display.
  account: z.string().max(100).nullable(),
  // True when the acting account is the PR author, in which case approve / request_changes are blocked.
  selfAuthored: z.boolean().nullable()
})
export type PluginPullRequestReviewCapabilities = z.infer<typeof PluginPullRequestReviewCapabilities>

export const PluginSourceItem = z.object({
  provider: Id, instance: Id, key: Id, title: z.string().max(500), url: Url,
  status: z.string().max(100), statusCategory: z.string().max(40), type: z.string().max(100),
  priority: z.string().max(100).nullable(), updatedAt: z.number().nullable(),
  conversationId: Id.nullable(), taskId: Id.nullable()
})
export type PluginSourceItem = z.infer<typeof PluginSourceItem>
export const PluginSourceInbox = z.object({
  provider: Id, instance: Id, name: z.string().max(100), active: z.boolean(),
  refreshedAt: z.number().nullable(), problem: z.string().max(100).nullable(),
  items: z.array(PluginSourceItem).max(PLUGIN_LIST_LIMIT), truncated: z.boolean()
})
export type PluginSourceInbox = z.infer<typeof PluginSourceInbox>
// The issue as last stored with a task made from it: untrusted text, never fetched for the plugin.
export const PluginSourceDetail = z.object({
  markdown: z.string().max(PLUGIN_SOURCE_MARKDOWN_LIMIT), truncated: z.boolean(), fetchedAt: z.number(),
  comments: z.array(z.object({
    id: Id, author: z.string().max(500), createdAt: z.number(), url: Url,
    markdown: z.string().max(PLUGIN_SOURCE_COMMENT_LIMIT), truncated: z.boolean()
  })).max(PLUGIN_SOURCE_COMMENTS_LIMIT)
})
export type PluginSourceDetail = z.infer<typeof PluginSourceDetail>

export const PluginAgents = z.object({
  agents: z.array(z.object({ kind: AgentName, label: z.string().max(100), ready: z.boolean(), disabled: z.boolean() })),
  saved: z.array(z.object({ id: Id, name: z.string().max(100), agent: AgentName, model: z.string().max(200).nullable(), capability: z.enum(['readOnly', 'develop']) })),
  teams: z.array(z.object({ id: Id, name: z.string().max(200) }))
})
export type PluginAgents = z.infer<typeof PluginAgents>

// Each agent's quota as what runs on it next sees it.
export const PluginUsage = z.object({
  agents: z.array(z.object({
    agent: AgentName,
    status: z.enum(['ok', 'signed-out', 'error']),
    plan: z.string().max(100).nullable(),
    windows: z.array(z.object({ kind: z.string().max(40), model: z.string().max(200).nullable(), usedPercent: z.number(), windowMinutes: z.number(), resetsAt: z.number().nullable(), limited: z.boolean().optional() })),
    updatedAt: z.number()
  }))
})
export type PluginUsage = z.infer<typeof PluginUsage>

// A write the same click of the user's would not have done: reason is the code Antumi gives the
// user there (not-pending, dependencies-unfinished, channel-managed, …), message says it in words.
export const PluginRefusal = z.object({ ok: z.literal(false), reason: z.string().max(100), message: z.string().max(500) })
export type PluginRefusal = z.infer<typeof PluginRefusal>
export const pluginWriteResult = <T extends z.ZodRawShape>(shape: T) => z.discriminatedUnion('ok', [z.object({ ok: z.literal(true), ...shape }), PluginRefusal])

const Ids = z.array(Id).max(20)
// What a start or an accept answers: the task's id and status, what the write itself tells, and
// the whole task only to a plugin that may read tasks (tasks:read).
const PluginTaskWritten = pluginWriteResult({ id: Id, status: PluginTaskStatus, task: PluginTask.optional() })
const PluginConversationWritten = pluginWriteResult({ conversation: PluginConversation.optional() })
const Projects = z.array(Path).max(MAX_TASK_REPOS)
const Paging = { limit: z.number().int().min(1).max(PLUGIN_LIST_LIMIT).optional(), offset: z.number().int().min(0).max(1_000_000).optional() }
// A pull request by the address of its page on the host.
const PullRequestTarget = z.object({ url: z.string().min(1).max(2000) })
const WorkspaceTarget = z.union([z.object({ taskId: Id }), z.object({ conversationId: Id })])

// The data methods' params and results, spread into pluginHostMethods.
export const pluginDataMethods = {
  'tasks.list': { params: z.object({ status: z.array(PluginTaskStatus).max(5).optional(), ...Paging }), result: z.object({ tasks: z.array(PluginTask), total: z.number().int() }), scope: 'tasks:read' },
  'tasks.get': { params: z.object({ id: Id }), result: z.object({ task: PluginTask }), scope: 'tasks:read' },
  // projects: folders the user already works in (its recent projects), the first one primary.
  // Given to agent, or to the saved agent profileId, or to none for the user to pick.
  'tasks.create': {
    params: z.object({ title: z.string().trim().min(1).max(200), details: z.string().max(20_000).optional(), projects: Projects.optional(), agent: AgentKind.optional(), profileId: z.string().uuid().optional(), dependsOn: Ids.optional() }),
    result: pluginWriteResult({ task: PluginTask }), scope: 'tasks:write'
  },
  // As the user's start with nothing picked: in the mode the task or its saved agent holds.
  'tasks.start': { params: z.object({ id: Id }), result: PluginTaskWritten, scope: 'tasks:write' },
  // Accepts it as done, where the user could.
  'tasks.complete': { params: z.object({ id: Id }), result: PluginTaskWritten, scope: 'tasks:write' },
  // The title, the details or both, of a task that has not started (else not-pending).
  'tasks.update': {
    params: z.object({ id: Id, title: z.string().trim().min(1).max(200).optional(), details: z.string().max(20_000).optional() })
      .refine(({ title, details }) => title !== undefined || details !== undefined, { message: 'title or details is required' }),
    result: PluginTaskWritten, scope: 'tasks:edit'
  },
  // tasks: also those running a task. archived: only those put away, else none of them.
  'conversations.list': { params: z.object({ tasks: z.boolean().optional(), archived: z.boolean().optional(), ...Paging }), result: z.object({ conversations: z.array(PluginConversation), total: z.number().int() }), scope: 'conversations:read' },
  'conversations.get': { params: z.object({ id: Id }), result: z.object({ conversation: PluginConversation }), scope: 'conversations:read' },
  // Newest last; before: the cursor a previous page gave, for the items before it.
  'conversations.items': {
    params: z.object({ id: Id, before: z.string().min(1).max(1000).optional(), limit: z.number().int().min(1).max(PLUGIN_ITEMS_PAGE_LIMIT).optional() }),
    result: z.object({ items: z.array(PluginChatItem), before: z.string().max(1000).nullable() }), scope: 'conversations:content'
  },
  // With agent, or the saved agent profileId; in the mode the user starts new conversations in,
  // or holds that agent to. No mode, model or account can be given. readOnly: it only reads, in its
  // agent's read-only mode where it has one and told so either way; a plugin may narrow, never widen.
  'conversations.create': {
    params: z.object({ projects: Projects, agent: AgentKind.optional(), profileId: z.string().uuid().optional(), title: z.string().trim().min(1).max(100).optional(), readOnly: z.boolean().optional() }),
    result: pluginWriteResult({ conversation: PluginConversation }), scope: 'conversations:send'
  },
  // Into the conversation's current mode, waiting behind a turn that runs. ref: the message's own,
  // which the turn it starts is known by.
  'conversations.send': {
    params: z.object({ id: Id, text: z.string().trim().min(1).max(PLUGIN_TEXT_LIMIT) }),
    result: pluginWriteResult({ ref: z.string().max(100) }), scope: 'conversations:send'
  },
  // The user's own archive, rename and stop. conversation: as it is after, only to a plugin that may
  // read conversations. Archiving refuses what the desktop would ask the user about first
  // (terminals-running, worktree-kept), and nothing takes a conversation back out.
  'conversations.archive': { params: z.object({ id: Id }), result: PluginConversationWritten, scope: 'conversations:manage' },
  'conversations.rename': { params: z.object({ id: Id, title: z.string().trim().min(1).max(200) }), result: PluginConversationWritten, scope: 'conversations:manage' },
  // Stops the running turn and what it handed out; refused (no-turn) when none runs.
  'conversations.interrupt': { params: z.object({ id: Id }), result: PluginConversationWritten, scope: 'conversations:manage' },
  'workspace.changes': { params: WorkspaceTarget, result: z.object({ projects: z.array(PluginProjectChanges) }), scope: 'workspace:read' },
  'workspace.diff': {
    params: z.intersection(WorkspaceTarget, z.object({ project: Path, file: Path })),
    result: z.object({ diff: z.string(), truncated: z.boolean() }), scope: 'workspace:read'
  },
  'workspace.pullRequest': { params: z.object({ taskId: Id }), result: z.object({ pullRequests: z.array(PluginPullRequest) }), scope: 'workspace:read' },
  // Any pull request the user's accounts reach, asked of its host with their credentials, which the
  // plugin never sees. truncated: entries were left out, the oldest of reviews and comments.
  'pullRequests.get': { params: PullRequestTarget, result: z.object({ pullRequest: PluginPullRequestDetail }), scope: 'pullRequests:read' },
  // headSha: the commit they ran on, the head when asked.
  'pullRequests.checks': {
    params: PullRequestTarget,
    result: z.object({ headSha: PluginPullRequestDetail.shape.headSha, checks: z.array(PluginPullRequestCheck).max(PLUGIN_LIST_LIMIT), truncated: z.boolean() }), scope: 'pullRequests:read'
  },
  // Newest last, both.
  'pullRequests.reviews': { params: PullRequestTarget, result: z.object({ reviews: z.array(PluginPullRequestReview).max(PLUGIN_LIST_LIMIT), truncated: z.boolean() }), scope: 'pullRequests:read' },
  'pullRequests.comments': { params: PullRequestTarget, result: z.object({ comments: z.array(PluginPullRequestComment).max(PLUGIN_LIST_LIMIT), truncated: z.boolean() }), scope: 'pullRequests:read' },
  // Changed files and unified patches; headSha is the commit they correspond to.
  'pullRequests.files': {
    params: PullRequestTarget,
    result: z.object({ headSha: PluginPullRequestDetail.shape.headSha, files: z.array(PluginPullRequestFile).max(PLUGIN_PULL_REQUEST_FILES_LIMIT), truncated: z.boolean() }), scope: 'pullRequests:read'
  },
  // Diff-anchored review discussions, newest last.
  'pullRequests.diffComments': {
    params: PullRequestTarget,
    result: z.object({ comments: z.array(PluginPullRequestDiffComment).max(PLUGIN_LIST_LIMIT), truncated: z.boolean() }), scope: 'pullRequests:read'
  },
  // What review actions the PR's host supports and which account will author them.
  'pullRequests.reviewCapabilities': {
    params: PullRequestTarget,
    result: z.object({ capabilities: PluginPullRequestReviewCapabilities }), scope: 'pullRequests:review'
  },
  // Submits a review (with optional inline comments) anchored to commitId; refuses head drift,
  // self-approval/self-request-changes, and inline comments pointing outside the diff.
  'pullRequests.submitReview': {
    params: PullRequestTarget.extend({
      commitId: z.string().trim().min(1).max(100),
      event: PluginPullRequestReviewEvent,
      body: z.string().max(PLUGIN_TEXT_LIMIT).default(''),
      comments: z.array(PluginPullRequestReviewCommentInput).max(PLUGIN_REVIEW_COMMENTS_LIMIT).default([])
    }).refine((value) => value.event === 'approve' || value.body.trim().length > 0 || value.comments.length > 0, {
      message: 'body or comments is required unless event is approve'
    }),
    result: pluginWriteResult({ id: Id, url: Url.nullable() }), scope: 'pullRequests:review'
  },
  'pullRequests.replyComment': {
    params: PullRequestTarget.extend({ commentId: Id, body: z.string().trim().min(1).max(PLUGIN_TEXT_LIMIT) }),
    result: pluginWriteResult({ id: Id, url: Url.nullable() }), scope: 'pullRequests:review'
  },
  'pullRequests.comment': {
    params: PullRequestTarget.extend({ body: z.string().trim().min(1).max(PLUGIN_TEXT_LIMIT) }),
    result: pluginWriteResult({ id: Id, url: Url.nullable() }), scope: 'pullRequests:review'
  },
  // What the user's sources last synced; nothing is fetched for the plugin.
  'sources.inbox': { params: z.object({ provider: Id.optional(), instance: Id.optional() }), result: z.object({ inboxes: z.array(PluginSourceInbox) }), scope: 'sources:read' },
  'sources.item': {
    params: z.object({ provider: Id, instance: Id, key: Id }),
    result: z.object({ item: PluginSourceItem.nullable(), detail: PluginSourceDetail.nullable() }), scope: 'sources:read'
  },
  'agents.list': { params: z.object({}), result: PluginAgents, scope: 'agents:read' },
  'usage.summary': { params: z.object({}), result: PluginUsage, scope: 'usage:read' },
  'routines.run': {
    params: z.object({ id: z.string().uuid() }),
    result: pluginWriteResult({ run: z.object({ id: Id, status: z.string().max(40), conversationId: Id.nullable() }) }), scope: 'routines:run'
  },
  // On the model the user picked for small jobs of agent (else of the agent last started), or with
  // modelProvider on that provider's small model, as a draft's agents name one (PluginDraft).
  // maxTokens: how long the answer may get on a model provider, which cuts it there; 2048 when absent.
  'model.ask': {
    params: z.object({ prompt: z.string().trim().min(1).max(PLUGIN_PROMPT_LIMIT), agent: AgentKind.optional(), modelProvider: z.string().min(1).max(200).optional(), maxTokens: z.number().int().min(1).max(PLUGIN_ANSWER_TOKENS_MAX).optional() }).refine((ask) => !ask.modelProvider || ask.agent, { message: 'modelProvider goes with agent' }),
    result: z.object({ text: z.string().max(PLUGIN_ANSWER_LIMIT), truncated: z.boolean(), model: z.string().max(200).nullable() }), scope: 'model:quick'
  },
  // A system notification on the computer; a click opens the task or conversation. shown: how many
  // windows were told.
  'notify': {
    params: z.object({ title: z.string().trim().min(1).max(80), body: z.string().max(300), open: z.object({ kind: z.enum(['task', 'conversation']), id: Id }).optional() }),
    result: z.object({ shown: z.number().int().nonnegative() }), scope: 'notify'
  }
} as const

// What notify asks a client to show (notification plugins.notification). Sent only to a client
// that declared it reads it (system.hello `reads`), and never to a phone.
export const PLUGIN_NOTIFICATIONS_READ = 'plugin-notifications'
// The same for views (plugin-views.ts), each sent only to a client declaring it and never to a
// phone: plugins.viewChanged; plugins.badgesChanged; chat cards as they are, which any other
// client gets as an info notice saying their fallback.
export const PLUGIN_VIEWS_READ = 'plugin-views'
export const PLUGIN_BADGES_READ = 'plugin-badges'
export const PLUGIN_CHAT_CARDS_READ = 'plugin-chat-cards'
// plugins.quotasChanged, on the same terms.
export const PLUGIN_QUOTAS_READ = 'plugin-quotas'
// plugins.checkinsChanged, on the same terms.
export const PLUGIN_CHECKINS_READ = 'plugin-checkins'
// plugins.pageEvents, to the connection that subscribed with plugins.subscribe and to no other.
export const PLUGIN_PAGE_EVENTS_READ = 'plugin-page-events'
export const PluginNotification = z.object({
  id: z.string().uuid(),
  plugin: z.string().max(120),
  title: z.string().max(80),
  body: z.string().max(300),
  open: z.object({ kind: z.enum(['task', 'conversation']), id: Id }).nullable(),
  at: z.number()
})
export type PluginNotification = z.infer<typeof PluginNotification>
