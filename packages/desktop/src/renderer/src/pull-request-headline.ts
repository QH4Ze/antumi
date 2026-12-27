import type { PullRequestLink, PullRequestPause } from '@antumi/protocol'
import { t } from './i18n'
import { checksProgress } from './pull-requests'

export type PullRequestHeadline = { tone: 'bad' | 'wait' | 'ok' | 'plain'; text: string }

export const PAUSED = {
  fixes: 'PullRequest.paused.fixes', comments: 'PullRequest.paused.comments', 'others-pushed': 'PullRequest.paused.othersPushed', undelivered: 'PullRequest.paused.undelivered'
} as const satisfies Record<PullRequestPause, string>

// The one thing about a pull request most worth knowing now, the most pressing first. What is not
// pushed yet goes before what the host says, which is of the commits before it.
export function pullRequestHeadline(link: PullRequestLink, unpushed = 0): PullRequestHeadline {
  const { status, watch } = link
  if (!status) return { tone: 'plain', text: t('PullRequest.state.open') }
  if (status.state === 'merged') return { tone: 'ok', text: t('PullRequest.state.merged') }
  if (status.state === 'closed') return { tone: 'plain', text: t('PullRequest.state.closed') }
  if (watch?.paused) return { tone: 'wait', text: t(PAUSED[watch.paused]) }
  if (watch?.pushError) return { tone: 'bad', text: t('PullRequest.chip.pushFailed') }
  if (unpushed > 0) return { tone: 'plain', text: t('PullRequest.chip.unpushed', { count: unpushed }) }
  if (status.mergeable === 'conflicting') return { tone: 'bad', text: t('PullRequest.chip.conflict') }
  const { done, total, failed } = checksProgress(status)
  if (failed > 0) return { tone: 'bad', text: t('PullRequest.chip.failed', { count: failed }) }
  if (status.reviews.some((review) => review.state === 'changes_requested')) return { tone: 'bad', text: t('PullRequest.review.changesRequested') }
  if (watch && watch.unread > 0) return { tone: 'plain', text: t('PullRequest.chip.unread', { count: watch.unread }) }
  if (done < total) return { tone: 'wait', text: t('PullRequest.chip.checks', { done, total }) }
  if (status.draft) return { tone: 'plain', text: t('PullRequest.state.draft') }
  if (status.mergeable === 'mergeable') return { tone: 'ok', text: t('PullRequest.chip.mergeable') }
  return { tone: 'plain', text: t('PullRequest.state.open') }
}
