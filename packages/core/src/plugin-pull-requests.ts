import {
  pluginJsonBytes, PLUGIN_LIST_LIMIT, PLUGIN_PULL_REQUEST_LIST_BYTES, PLUGIN_TEXT_LIMIT,
  type PluginPullRequestCheck, type PluginPullRequestComment, type PluginPullRequestDetail, type PluginPullRequestReview,
  type PullRequestCheck, type PullRequestComment, type PullRequestHostKind, type PullRequestRepo, type PullRequestReview
} from '@antumi/protocol'
import { PluginHostError, type PluginHostHandlers } from './plugin-host'
import type { PluginRateLimits } from './plugin-rate-limits'
import { clip, notFound } from './plugin-refusal'
import { pullRequestProblem, type HostPull, type PullRequestHost } from './pull-request-host'

const HOST_NAME: Record<PullRequestHostKind, string> = { github: 'GitHub', gitlab: 'GitLab', cnb: 'CNB' }
const MAX_URL = 2000
// The clients say 0 for a time the host did not give.
const time = (at: number | null): number | null => at || null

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

// What the host refused or failed, in words of our own: its answer may carry anything.
function readFailure(repo: PullRequestRepo, number: number, error: unknown): PluginHostError {
  const site = repo.origin ? `${HOST_NAME[repo.host]}（${new URL(repo.origin).host}）` : HOST_NAME[repo.host]
  switch (pullRequestProblem(error).code) {
    case 'auth-failed': return new PluginHostError('failed', `Antumi 没有能用的 ${site} 登录：还没有登录，或登录已失效，要由用户重新登录`)
    case 'forbidden': return new PluginHostError('failed', `用户的 ${site} 账号没有读取这个 PR 的权限`)
    case 'not-found': return notFound(`这个 PR（${site} 上 ${repo.owner}/${repo.name} 的 ${number}），或用户的账号看不到它`)
    case 'rate-limited': return new PluginHostError('rate-limited', `${site} 的请求额度用完了，请稍后再试`)
    case 'request-failed': return new PluginHostError('failed', `向 ${site} 读取这个 PR 失败，请稍后再试`)
  }
}

type Reads = Pick<PullRequestHost, 'pull' | 'checks' | 'reviews' | 'comments'>
type Located = { repo: PullRequestRepo; number: number; host: Reads }
export type PluginPullRequestDeps = {
  // The pull request a page's address names, on a host Antumi reaches; else null.
  locate(url: string): Promise<Located | null>
  limits: Pick<PluginRateLimits, 'take'>
}

export function pluginPullRequestMethods(deps: PluginPullRequestDeps): PluginHostHandlers {
  const read = async <T>(url: string, plugin: string, ask: (located: Located) => Promise<T>): Promise<T> => {
    deps.limits.take(plugin, 'pullRequestRead')
    const located = await deps.locate(url)
    if (!located) throw new PluginHostError('invalid-params', 'url: 不是 Antumi 能读到的 PR 页面地址；支持 github.com、gitlab.com、cnb.cool，以及用户登录过的自建 GitLab 和 CNB')
    try {
      return await ask(located)
    } catch (error) {
      throw readFailure(located.repo, located.number, error)
    }
  }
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
    })
  }
}
