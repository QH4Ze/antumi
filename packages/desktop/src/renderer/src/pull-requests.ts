import type { Conversation, PullRequestHostKind, PullRequestLink, PullRequestStatus } from '@antumi/protocol'
import { useEffect, useState } from 'react'
import { perform, useCore } from './core-store'
import { coreOf, hostOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

const NONE: readonly PullRequestLink[] = []

export function usePullRequestsSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('pull-requests') ?? false)
}

// Whether core opens merge requests on GitLab too.
export function usePullRequestsOnGitLab(): boolean {
  return useCore((state) => state.rpc?.features.includes('pull-requests-gitlab') ?? false)
}

// The host the task's pull requests are all on, which names them (GitLab's are MRs); null for none
// or a mix, which keeps the generic name.
export function pullRequestsHost(links: readonly Pick<PullRequestLink, 'repo'>[]): PullRequestHostKind | null {
  const hosts = new Set(links.map((link) => link.repo.host))
  const [only] = hosts
  return hosts.size === 1 && only ? only : null
}

// Whether core keeps pull requests for plain conversations too.
export function useConversationPullRequestsSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('pull-request-conversations') ?? false)
}

// Whether core can watch one for the agent.
export function usePullRequestWatchSupported(): boolean {
  return useCore((state) => state.rpc?.features.includes('pull-request-watch') ?? false)
}

// A task's or plain conversation's pull requests as core last told, every repo's; core announces each change.
export function usePullRequests(taskId: string | null): readonly PullRequestLink[] {
  return useCore((state) => (taskId ? state.pullRequests[taskId] : undefined) ?? NONE)
}

export function receivePullRequests(host: HostKey | null, taskId: string, links: PullRequestLink[]): void {
  coreOf(host).setState((state) => ({ pullRequests: { ...state.pullRequests, [taskId]: links } }))
}

export function receiveAllPullRequests(host: HostKey, links: readonly PullRequestLink[]): void {
  const byTask: Record<string, PullRequestLink[]> = {}
  for (const link of links) (byTask[link.taskId] ??= []).push(link)
  coreOf(host).setState({ pullRequests: byTask })
}

export async function addPullRequest(ownerId: string, url: string, onError: (message: string) => void): Promise<boolean> {
  return await perform(hostOf(ownerId), async (rpc) => {
    await rpc.call('pullRequests.add', { taskId: ownerId, url })
    return true
  }, onError) ?? false
}

// How many commits the pull request's branch has here that its host does not; 0 while another
// branch is checked out. movedAt: when its owner last changed, as a turn's end does.
export function useUnpushed(link: PullRequestLink, movedAt: number): number {
  const rpc = useCore((state) => state.rpc)
  const gitRevision = useCore((state) => state.gitRevision)
  const [count, setCount] = useState(0)
  const { taskId, repoPath, headBranch, of } = link
  const open = link.status?.state === 'open' && !link.fork
  useEffect(() => {
    if (!rpc || !open) return setCount(0)
    let live = true
    void rpc.call('git.status', { kind: of ?? 'task', id: taskId, project: repoPath }).then(
      (status) => { if (live) setCount(status.branch === headBranch && status.upstream ? status.ahead : 0) },
      () => { if (live) setCount(0) }
    )
    return () => { live = false }
  }, [rpc, open, of, taskId, movedAt, repoPath, headBranch, link.status?.headSha, gitRevision])
  return count
}

// What core finds comes as pullRequests.changed; the answer may be older than the last of those.
export async function refreshPullRequests(taskId: string): Promise<void> {
  await perform(hostOf(taskId), (rpc) => rpc.call('pullRequests.refresh', { taskId }))
}

export async function unlinkPullRequests(taskId: string, repoPaths: readonly string[]): Promise<void> {
  const host = hostOf(taskId)
  for (const repoPath of repoPaths) await perform(host, (rpc) => rpc.call('pullRequests.unlink', { taskId, repoPath }))
}

// In the user's own browser, signed in as they are.
export function openPullRequest(link: Pick<PullRequestLink, 'url'>): void {
  window.open(link.url, '_blank', 'noreferrer')
}

export type PullRequestState = 'draft' | 'open' | 'merged' | 'closed' | 'unknown'

export function pullRequestState(link: Pick<PullRequestLink, 'status'>): PullRequestState {
  if (!link.status) return 'unknown'
  return link.status.state === 'open' && link.status.draft ? 'draft' : link.status.state
}

export type ChecksSummary = 'none' | 'running' | 'success' | 'failure'

// How the checks stand as one word: any failed is failed, else any still running, else passed.
export function checksSummary(status: Pick<PullRequestStatus, 'checks'> | null): ChecksSummary {
  const counted = status?.checks.filter((check) => check.state !== 'skipped' && check.state !== 'neutral') ?? []
  if (counted.length === 0) return 'none'
  if (counted.some((check) => check.state === 'failure')) return 'failure'
  if (counted.some((check) => check.state === 'queued' || check.state === 'running')) return 'running'
  return 'success'
}

// The pull requests still standing: a closed one is history, which the task may open anew.
export function livePullRequests(links: readonly PullRequestLink[]): PullRequestLink[] {
  return links.filter((link) => link.status?.state !== 'closed')
}

// GitLab's are called by !, the others' by #.
export function pullRequestName(link: Pick<PullRequestLink, 'repo' | 'number'>): string {
  return `${link.repo.host === 'gitlab' ? '!' : '#'}${link.number}`
}

// How far its checks are; those skipped are no part of it.
export function checksProgress(status: Pick<PullRequestStatus, 'checks'> | null): { done: number; total: number; failed: number } {
  const counted = status?.checks.filter((check) => check.state !== 'skipped' && check.state !== 'neutral') ?? []
  return {
    total: counted.length,
    done: counted.filter((check) => check.state === 'success' || check.state === 'failure').length,
    failed: counted.filter((check) => check.state === 'failure').length
  }
}

// What a row of the conversation list says of an agent at rest whose work stands with the host: the
// checks it waits on, or that it was merged. One merely found on the branch several chats may share
// is nobody's to wait for, unless it is watched here.
export type PullRequestLine = { state: 'waiting'; name: string; done: number; total: number } | { state: 'merged'; name: string }

export function pullRequestLine(links: readonly PullRequestLink[], conversation: Pick<Conversation, 'chat' | 'starting' | 'preparing'>): PullRequestLine | undefined {
  if (conversation.starting || conversation.preparing || (conversation.chat && conversation.chat.turn !== 'idle')) return
  const own = links.filter((link) => !link.found || link.watch)
  const waiting = own.find((link) => link.status?.state === 'open' && checksSummary(link.status) !== 'none' && checksProgress(link.status).done < checksProgress(link.status).total)
  if (waiting) {
    const { done, total } = checksProgress(waiting.status)
    return { state: 'waiting', name: pullRequestName(waiting), done, total }
  }
  const merged = own.length > 0 && own.every((link) => link.status?.state === 'merged') ? own[0] : undefined
  return merged && { state: 'merged', name: pullRequestName(merged) }
}
