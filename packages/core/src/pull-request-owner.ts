import { holdsPullRequests, type Conversation, type GitTarget, type PullRequestRepo, type Task, type TaskRepo } from '@antumi/protocol'
import { gitOrNull } from './git-changes'
import { Rejection } from './rejection'

// Whose pull requests they are: a task's, for the branches of its worktrees, or a plain
// conversation's, for whatever branch its projects have checked out.
export type PullRequestOwner = { id: string; repos: TaskRepo[] } & (
  | { kind: 'task'; task: Task; conversationId: string | null }
  | { kind: 'conversation'; task: null; conversationId: string }
)

export const taskOwner = (task: Task): PullRequestOwner => ({ kind: 'task', id: task.id, repos: task.repos, task, conversationId: task.conversationId })

export function conversationOwner(conversation: Conversation): PullRequestOwner {
  if (!holdsPullRequests(conversation)) throw new Rejection('pull-request-not-here', '这条会话没有可开 PR 的分支。')
  return {
    kind: 'conversation', id: conversation.id, task: null, conversationId: conversation.id,
    repos: conversation.projectPaths.map((path) => ({ path, worktreePath: path, branch: null, startRef: null, start: null, reference: false }))
  }
}

export const gitTargetOf = (owner: PullRequestOwner, project: string): GitTarget => ({ kind: owner.kind, id: owner.id, project })

// The branch checked out in dir and what it is at, here and on origin as last fetched or pushed;
// null for one no pull request can be on: none checked out, never pushed, or the default branch.
export async function pushedBranch(dir: string): Promise<{ branch: string; at: string } | null> {
  const branch = await gitOrNull(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
  if (!branch) return null
  const [pushed, head, main] = await Promise.all([
    gitOrNull(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]),
    gitOrNull(dir, ['rev-parse', 'HEAD']),
    gitOrNull(dir, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  ])
  if (!pushed || (main ? main === `origin/${branch}` : branch === 'main' || branch === 'master')) return null
  return { branch, at: `${branch} ${head} ${pushed}` }
}

const SITES = { github: 'https://github.com', gitlab: 'https://gitlab.com', cnb: 'https://cnb.cool' } as const
const PULL_PATHS = { github: 'pull', gitlab: '-/merge_requests', cnb: '-/pulls' } as const

// The number a pasted link gives of a pull request in the repo; null for a link to anything else.
export function pullNumberIn(repo: PullRequestRepo, link: string): number | null {
  let url: URL
  try { url = new URL(link) } catch { return null }
  const site = new URL(repo.origin ?? SITES[repo.host])
  const prefix = `${site.pathname.replace(/\/+$/, '')}/${repo.owner}/${repo.name}/${PULL_PATHS[repo.host]}/`
  if (url.host !== site.host || !url.pathname.toLowerCase().startsWith(prefix.toLowerCase())) return null
  const number = /^(\d{1,9})(?:\/|$)/.exec(url.pathname.slice(prefix.length))?.[1]
  return number && Number(number) > 0 ? Number(number) : null
}
