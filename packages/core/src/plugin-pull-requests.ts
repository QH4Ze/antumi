import {
  pluginJsonBytes, PLUGIN_LIST_LIMIT, PLUGIN_PULL_REQUEST_FILES_BYTES, PLUGIN_PULL_REQUEST_FILES_LIMIT,
  PLUGIN_PULL_REQUEST_LIST_BYTES, PLUGIN_PULL_REQUEST_PATCH_LIMIT, PLUGIN_TEXT_LIMIT,
  type PluginPullRequestCheck, type PluginPullRequestComment, type PluginPullRequestDetail,
  type PluginPullRequestDiffComment, type PluginPullRequestFile, type PluginPullRequestReview,
  type PullRequestCheck, type PullRequestComment, type PullRequestHostKind, type PullRequestRepo, type PullRequestReview
} from '@antumi/protocol'
import { PluginHostError, type PluginHostHandlers } from './plugin-host'
import type { PluginRateLimits } from './plugin-rate-limits'
import { clip, notFound, refusal } from './plugin-refusal'
import { validateReviewComments } from './pull-request-diff'
import {
  HostError, isMultilineReviewComment, pullRequestProblem, UNSUPPORTED_REVIEW_CAPABILITIES,
  type HostInlineComment, type HostPull, type HostPullFile, type HostPullFiles, type PullRequestHost
} from './pull-request-host'

const HOST_NAME: Record<PullRequestHostKind, string> = { github: 'GitHub', gitlab: 'GitLab', cnb: 'CNB' }
const MAX_URL = 2000
// The clients say 0 for a time the host did not give.
const time = (at: number | null): number | null => at || null
function safeUrl(url: string | null): string | null {
  if (!url || url.length > MAX_URL) return null
  try {
    const parsed = new URL(url)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password ? url : null
  } catch {
    return null
  }
}

// The one place each record of a pull request becomes what a plugin reads: no account, no picture,
// nothing of how Antumi reached it.
export function pluginPullRequestDetail(repo: PullRequestRepo, pull: HostPull): PluginPullRequestDetail {
  return {
    host: repo.host, repository: `${repo.owner}/${repo.name}`, number: pull.number, url: pull.url, state: pull.state, draft: pull.draft,
    title: pull.title.slice(0, 500), headBranch: pull.headRef.slice(0, 500), headSha: pull.headSha || null, base: pull.base.slice(0, 500),
    mergeable: pull.mergeable, mergedAt: time(pull.mergedAt), updatedAt: time(pull.updatedAt)
  }
}

export function pluginPullRequestCheck(check: PullRequestCheck): PluginPullRequestCheck {
  return {
    id: check.id.slice(0, 200), name: check.name.slice(0, 200), state: check.state, conclusion: check.conclusion?.slice(0, 50) ?? null,
    // Cut, an address leads elsewhere.
    url: check.url && check.url.length <= MAX_URL ? check.url : null, completedAt: time(check.completedAt)
  }
}

export function pluginPullRequestReview(review: PullRequestReview): PluginPullRequestReview {
  return { id: review.id, author: review.author.slice(0, 100), state: review.state, ...clip(review.body, PLUGIN_TEXT_LIMIT), submittedAt: time(review.submittedAt) }
}

export function pluginPullRequestComment(comment: PullRequestComment): PluginPullRequestComment {
  return { id: comment.id, author: comment.author.slice(0, 100), ...clip(comment.body, PLUGIN_TEXT_LIMIT), url: comment.url, createdAt: time(comment.createdAt) }
}

export function pluginPullRequestDiffComment(comment: HostInlineComment): PluginPullRequestDiffComment {
  return {
    id: comment.id.slice(0, 200),
    author: comment.author.slice(0, 100),
    path: comment.path.slice(0, 4096),
    line: comment.line,
    originalLine: comment.originalLine,
    startLine: comment.startLine,
    side: comment.side,
    startSide: comment.startSide,
    ...clip(comment.body, PLUGIN_TEXT_LIMIT),
    url: safeUrl(comment.url) ?? '',
    resolved: comment.resolved,
    reviewId: comment.reviewId?.slice(0, 200) ?? null,
    inReplyToId: comment.inReplyToId?.slice(0, 200) ?? null,
    commitId: comment.commitId?.slice(0, 100) ?? null,
    createdAt: time(comment.createdAt)
  }
}

export function pluginPullRequestFile(file: HostPullFile): PluginPullRequestFile {
  if (file.patch === null) {
    return {
      path: file.filename.slice(0, 4096),
      previousPath: file.previousFilename?.slice(0, 4096) ?? null,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      changes: file.changes,
      patch: null,
      patchTruncated: false
    }
  }
  const clipped = clip(file.patch, PLUGIN_PULL_REQUEST_PATCH_LIMIT)
  return {
    path: file.filename.slice(0, 4096),
    previousPath: file.previousFilename?.slice(0, 4096) ?? null,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
    changes: file.changes,
    patch: clipped.text,
    patchTruncated: clipped.truncated
  }
}

// Fits changed files and their patches within PLUGIN_PULL_REQUEST_FILES_LIMIT and
// PLUGIN_PULL_REQUEST_FILES_BYTES, dropping patches past the budget while keeping file metadata.
export function pluginPullRequestFiles(result: HostPullFiles): { files: PluginPullRequestFile[]; truncated: boolean } {
  const limited = result.files.slice(0, PLUGIN_PULL_REQUEST_FILES_LIMIT)
  let truncated = result.truncated || result.files.length > PLUGIN_PULL_REQUEST_FILES_LIMIT
  const files: PluginPullRequestFile[] = []
  // Account for JSON array framing (`[]`) and comma separators so serialized bytes never exceed the cap.
  let bytes = 2
  for (const raw of limited) {
    const entry = pluginPullRequestFile(raw)
    if (entry.patchTruncated) truncated = true
    const sep = files.length > 0 ? 1 : 0
    const fullBytes = sep + pluginJsonBytes(entry)
    if (bytes + fullBytes <= PLUGIN_PULL_REQUEST_FILES_BYTES) {
      files.push(entry)
      bytes += fullBytes
      continue
    }
    const stripped: PluginPullRequestFile = { ...entry, patch: null, patchTruncated: entry.patch !== null || entry.patchTruncated }
    const strippedBytes = sep + pluginJsonBytes(stripped)
    if (bytes + strippedBytes > PLUGIN_PULL_REQUEST_FILES_BYTES) {
      truncated = true
      break
    }
    truncated = true
    files.push(stripped)
    bytes += strippedBytes
  }
  return { files, truncated }
}

// The newest that fit PLUGIN_LIST_LIMIT and PLUGIN_PULL_REQUEST_LIST_BYTES, newest last.
export function newestFitting<T>(items: readonly T[], at: (item: T) => number | null): { items: T[]; truncated: boolean } {
  const sorted = [...items].sort((a, b) => (at(a) ?? 0) - (at(b) ?? 0))
  let from = sorted.length
  let bytes = 0
  while (from > 0 && sorted.length - from < PLUGIN_LIST_LIMIT) {
    bytes += pluginJsonBytes(sorted[from - 1])
    if (bytes > PLUGIN_PULL_REQUEST_LIST_BYTES) break
    from--
  }
  return { items: sorted.slice(from), truncated: from > 0 }
}

const siteName = (repo: PullRequestRepo) => (repo.origin ? `${HOST_NAME[repo.host]}（${new URL(repo.origin).host}）` : HOST_NAME[repo.host])

// What the host refused or failed, in words of our own: its answer may carry anything.
function hostFailure(repo: PullRequestRepo, number: number, error: unknown, verb: '读取' | '提交'): PluginHostError {
  const site = siteName(repo)
  switch (pullRequestProblem(error).code) {
    case 'auth-failed': return new PluginHostError('failed', `Antumi 没有能用的 ${site} 登录：还没有登录，或登录已失效，要由用户重新登录`)
    case 'forbidden': return new PluginHostError('failed', `用户的 ${site} 账号没有${verb}这个 PR 的权限`)
    case 'not-found': return notFound(`这个 PR（${site} 上 ${repo.owner}/${repo.name} 的 ${number}），或用户的账号看不到它`)
    case 'rate-limited': return new PluginHostError('rate-limited', `${site} 的请求额度用完了，请稍后再试`)
    case 'request-failed':
      if (verb === '提交' && error instanceof HostError && error.uncertain) {
        return new PluginHostError('failed', `向 ${site} 提交这个 PR 时请求超时或连接中断，可能已经提交，请先到 PR 页面确认`)
      }
      return new PluginHostError('failed', `向 ${site} ${verb}这个 PR 失败，请稍后再试`)
  }
}

type Reads = Pick<PullRequestHost, 'pull' | 'checks' | 'reviews' | 'comments'> & Partial<Pick<PullRequestHost, 'reviewCapabilities' | 'actingAccount' | 'files' | 'inlineComments' | 'submitReview' | 'replyInlineComment' | 'createComment'>>
type Located = { repo: PullRequestRepo; number: number; host: Reads }
export type PluginPullRequestDeps = {
  // The pull request a page's address names, on a host Antumi reaches; else null.
  locate(url: string): Promise<Located | null>
  limits: Pick<PluginRateLimits, 'take'>
}

export function pluginPullRequestMethods(deps: PluginPullRequestDeps): PluginHostHandlers {
  const run = async <T>(url: string, plugin: string, bucket: 'pullRequestRead' | 'pullRequestWrite', verb: '读取' | '提交', ask: (located: Located) => Promise<T>): Promise<T> => {
    deps.limits.take(plugin, bucket)
    const located = await deps.locate(url)
    if (!located) throw new PluginHostError('invalid-params', 'url: 不是 Antumi 能读到的 PR 页面地址；支持 github.com、gitlab.com、cnb.cool，以及用户登录过的自建 GitLab 和 CNB')
    try {
      return await ask(located)
    } catch (error) {
      if (error instanceof PluginHostError) throw error
      throw hostFailure(located.repo, located.number, error, verb)
    }
  }
  const read = <T>(url: string, plugin: string, ask: (located: Located) => Promise<T>) => run(url, plugin, 'pullRequestRead', '读取', ask)
  const write = <T>(url: string, plugin: string, ask: (located: Located) => Promise<T>) => run(url, plugin, 'pullRequestWrite', '提交', async (located) => {
    try {
      return await ask(located)
    } catch (error) {
      if (error instanceof HostError && error.status === 422) {
        return refusal('rejected', `${siteName(located.repo)} 拒绝了本次提交，请检查提交内容后再试`)
      }
      throw error
    }
  })
  const capabilitiesOf = (located: Located) => located.host.reviewCapabilities?.(located.repo) ?? UNSUPPORTED_REVIEW_CAPABILITIES
  return {
    'pullRequests.get': ({ url }, { manifest }) => read(url, manifest.id, async ({ repo, number, host }) => ({ pullRequest: pluginPullRequestDetail(repo, await host.pull(repo, number)) })),
    'pullRequests.checks': ({ url }, { manifest }) => read(url, manifest.id, async ({ repo, number, host }) => {
      const pull = await host.pull(repo, number)
      const checks = await host.checks(repo, pull)
      return { headSha: pull.headSha || null, checks: checks.slice(0, PLUGIN_LIST_LIMIT).map(pluginPullRequestCheck), truncated: checks.length > PLUGIN_LIST_LIMIT }
    }),
    'pullRequests.reviews': ({ url }, { manifest }) => read(url, manifest.id, async ({ repo, number, host }) => {
      const { items, truncated } = newestFitting((await host.reviews(repo, number)).map(pluginPullRequestReview), (review) => review.submittedAt)
      return { reviews: items, truncated }
    }),
    'pullRequests.comments': ({ url }, { manifest }) => read(url, manifest.id, async ({ repo, number, host }) => {
      // A comment on the diff has a path, or where the host left that out, its review.
      const said = (await host.comments(repo, number)).filter((comment) => comment.path === null && comment.reviewId === undefined)
      const { items, truncated } = newestFitting(said.map(pluginPullRequestComment), (comment) => comment.createdAt)
      return { comments: items, truncated }
    }),
    'pullRequests.files': ({ url }, { manifest }) => read(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      if (!capabilitiesOf(located).files || !host.files) throw new PluginHostError('failed', `Antumi 暂不支持通过 ${HOST_NAME[repo.host]} 读取 PR 文件差异`)
      const pull = await host.pull(repo, number)
      const fetched = await host.files(repo, number)
      const { files, truncated } = pluginPullRequestFiles(fetched)
      return { headSha: pull.headSha || null, files, truncated }
    }),
    'pullRequests.diffComments': ({ url }, { manifest }) => read(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      if (!capabilitiesOf(located).inlineComments || !host.inlineComments) throw new PluginHostError('failed', `Antumi 暂不支持通过 ${HOST_NAME[repo.host]} 读取 PR 行内讨论`)
      const fetched = await host.inlineComments(repo, number)
      const { items, truncated } = newestFitting(fetched.comments.map(pluginPullRequestDiffComment), (comment) => comment.createdAt)
      return { comments: items, truncated: fetched.truncated || truncated }
    }),
    'pullRequests.reviewCapabilities': ({ url }, { manifest }) => read(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      const caps = capabilitiesOf(located)
      const [pull, rawAccount] = await Promise.all([
        host.pull(repo, number),
        host.actingAccount ? host.actingAccount(repo).catch(() => null) : Promise.resolve(null)
      ])
      const account = rawAccount?.trim().slice(0, 100) || null
      const selfAuthored = account && pull.author ? account.toLowerCase() === pull.author.toLowerCase() : null
      return {
        capabilities: {
          host: repo.host,
          files: caps.files,
          inlineComments: caps.inlineComments,
          events: [...caps.events],
          submitInlineComments: caps.submitInlineComments,
          multilineComments: caps.multilineComments,
          replyInlineComment: caps.replyInlineComment,
          issueComment: caps.issueComment,
          account,
          selfAuthored
        }
      }
    }),
    'pullRequests.submitReview': ({ url, commitId, event, body, comments }, { manifest }) => write(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      const caps = capabilitiesOf(located)
      if (!host.submitReview || !caps.events.includes(event)) return refusal('unsupported', `${HOST_NAME[repo.host]} 暂不支持通过 Antumi 提交「${event}」评审`)
      if (comments.length > 0 && !caps.submitInlineComments) return refusal('unsupported', `${HOST_NAME[repo.host]} 暂不支持在评审中附带行内评论`)
      if (comments.some(isMultilineReviewComment) && !caps.multilineComments) return refusal('unsupported', `${HOST_NAME[repo.host]} 暂不支持多行行内评论`)
      const pull = await host.pull(repo, number)
      if (pull.state !== 'open') return refusal('not-open', 'PR 已经合并或关闭，不能再提交评审')
      if (pull.headSha && pull.headSha !== commitId) return refusal('head-moved', 'PR 有了新的提交，请重新读取差异后再提交评审')
      if (event !== 'comment' && host.actingAccount) {
        const account = await host.actingAccount(repo).catch(() => null)
        if (account && pull.author && account.toLowerCase() === pull.author.toLowerCase()) {
          return refusal('self-review', '不能批准或要求修改自己发起的 PR，请改用 comment')
        }
      }
      if (comments.length > 0 && host.files && caps.files) {
        const files = await host.files(repo, number)
        const invalid = validateReviewComments(files, comments)
        if (invalid) return refusal('invalid-diff-line', invalid.message)
      }
      const created = await host.submitReview(repo, number, { commitId, event, body, comments })
      return { ok: true as const, id: created.id.slice(0, 200), url: safeUrl(created.url) }
    }),
    'pullRequests.replyComment': ({ url, commentId, body }, { manifest }) => write(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      if (!capabilitiesOf(located).replyInlineComment || !host.replyInlineComment) return refusal('unsupported', `${HOST_NAME[repo.host]} 暂不支持通过 Antumi 回复行内评论`)
      const created = await host.replyInlineComment(repo, number, commentId, body)
      return { ok: true as const, id: created.id.slice(0, 200), url: safeUrl(created.url) }
    }),
    'pullRequests.comment': ({ url, body }, { manifest }) => write(url, manifest.id, async (located) => {
      const { repo, number, host } = located
      if (!capabilitiesOf(located).issueComment || !host.createComment) return refusal('unsupported', `${HOST_NAME[repo.host]} 暂不支持通过 Antumi 发表 PR 评论`)
      const created = await host.createComment(repo, number, body)
      return { ok: true as const, id: created.id.slice(0, 200), url: safeUrl(created.url) }
    })
  }
}
