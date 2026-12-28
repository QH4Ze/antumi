import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { PullRequestCheck, PullRequestComment, PullRequestReview, PullRequestStatus } from '@antumi/protocol'
import { REPO_MEMBERS } from './pull-request-host'

// What is new on a watched pull request, against what its agent was last told of (the baseline).

// failed: the checks of commit `sha` told of. said: comments and reviews known, by a hash of what
// they say, so that an edited one is news however the host dates it.
export const PullRequestBaseline = z.object({
  sha: z.string(),
  failed: z.array(z.string()),
  passed: z.boolean(),
  conflict: z.boolean(),
  said: z.record(z.string(), z.string())
})
export type PullRequestBaseline = z.infer<typeof PullRequestBaseline>

type Said = PullRequestReview | PullRequestComment
export type PullRequestNews = {
  // Every check of the head commit has ended, whichever way; false with none at all.
  finished: boolean
  // Those that failed and were not told of, once all have ended.
  checks: PullRequestCheck[]
  // They all went through, which was not noted yet.
  passed: boolean
  said: Said[]
  conflict: boolean
  // The baseline with what wakes nobody noted, and with all of it told.
  quiet: PullRequestBaseline
  told: PullRequestBaseline
}

// What is kept of something somebody said, to know it again.
export const hashOf = (item: Said) => createHash('sha1').update(`${'state' in item ? item.state : ''}\0${item.body}`).digest('hex').slice(0, 16)

// Whether somebody said something the agent is to hear. Not the user's own accounts, a resolved
// thread, nor a review with nothing in it (what was said is in its comments, an approval asks for
// nothing). A program's counts only when it is new and either on the diff or a review asking for
// changes, which is where findings are; its summaries, thanks and progress reports are not news.
// Nor somebody who is no member of the repo: a stranger on a public one is not to set an agent to
// work. The user can still hand those over.
function worthTelling(item: Said, known: boolean, own: ReadonlySet<string>): boolean {
  if (own.has(item.author.toLowerCase())) return false
  if (!item.bot && !REPO_MEMBERS.has(item.association ?? '')) return false
  if ('path' in item) return item.resolved !== true && (!item.bot || (!known && item.path !== null))
  if (item.bot) return !known && item.state === 'changes_requested'
  return item.state === 'changes_requested' || item.body.trim() !== ''
}

// As watching starts: what people said before then is known, while checks that have failed and a
// conflict are news, being what it is turned on for.
export function startingBaseline(status: PullRequestStatus): PullRequestBaseline {
  const { passed } = newsOf({ sha: status.headSha, failed: [], passed: false, conflict: false, said: {} }, status, null)
  return { sha: status.headSha, failed: [], passed, conflict: false, said: Object.fromEntries([...status.reviews, ...status.comments].map((item) => [item.id, hashOf(item)])) }
}

// own: the user's accounts on the host, in lower case; null while they are not known, when what
// people said waits. So does what somebody said while the host does not tell who they are to the repo.
export function newsOf(baseline: PullRequestBaseline, status: PullRequestStatus, own: ReadonlySet<string> | null): PullRequestNews {
  const counted = status.checks.filter((check) => check.state !== 'skipped' && check.state !== 'neutral')
  const finished = counted.length > 0 && counted.every((check) => check.state === 'success' || check.state === 'failure')
  const same = baseline.sha === status.headSha
  const failing = counted.filter((check) => check.state === 'failure')
  const toldFailed = same ? baseline.failed : []
  const checks = finished ? failing.filter((check) => !toldFailed.includes(check.id)) : []
  const allPassed = finished && failing.length === 0
  const conflict = status.mergeable === 'conflicting' && !baseline.conflict
  const said: Said[] = []
  const known: Record<string, string> = {}
  const all: Record<string, string> = {}
  for (const item of [...status.reviews, ...status.comments]) {
    const before = baseline.said[item.id]
    const hash = hashOf(item)
    const waits = own === null || (!item.bot && item.association === undefined && !own.has(item.author.toLowerCase()))
    const news = before !== hash && (waits || (!status.draft && worthTelling(item, before !== undefined, own)))
    if (news && !waits) said.push(item)
    if (!news) known[item.id] = hash
    else if (before !== undefined) known[item.id] = before
    if (!waits || !news) all[item.id] = hash
    else if (before !== undefined) all[item.id] = before
  }
  const quiet = { sha: status.headSha, failed: toldFailed, passed: allPassed || (same && baseline.passed && !finished), conflict: baseline.conflict && status.mergeable !== 'mergeable', said: known }
  return {
    finished, checks, said, conflict, passed: allPassed && !(same && baseline.passed), quiet,
    told: { ...quiet, failed: finished ? failing.map((check) => check.id) : toldFailed, conflict: status.mergeable === 'unknown' ? baseline.conflict : status.mergeable === 'conflicting', said: all }
  }
}
