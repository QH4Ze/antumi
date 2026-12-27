import { useState } from 'react'
import { mergeMethodsFor, type PullRequestCheck, type PullRequestComment, type PullRequestLink, type PullRequestMergeMethod, type PullRequestReview } from '@antumi/protocol'
import { askConfirm } from '../confirm-dialog'
import { timeAgo } from '../conversation-state'
import { usePerform } from '../core-store'
import { t } from '../i18n'
import { pullRequestProblemText } from '../labels'
import { commentText } from '../pull-request-comment-text'
import { PAUSED } from '../pull-request-headline'
import { checksProgress, checksSummary, openPullRequest, pullRequestName, refreshPullRequests, unlinkPullRequests, usePullRequestWatchSupported } from '../pull-requests'
import { ChatPicker } from './ChatPicker'

const CHECK_MARK: Record<PullRequestCheck['state'], string> = { queued: '…', running: '…', success: '✓', failure: '✗', skipped: '–', neutral: '–' }
const REVIEW_LABEL: Record<PullRequestReview['state'], () => string> = {
  approved: () => t('PullRequest.review.approved'),
  changes_requested: () => t('PullRequest.review.changesRequested'),
  commented: () => t('PullRequest.review.commented')
}

// One pull request as the host has it, above its chip: its checks, what reviewers said, and what can
// be done with it. Failed checks and comments are picked and handed to the agent in its chat.
export function PullRequestPanel({ link, unpushed, onClose, onCreate }: { link: PullRequestLink; unpushed: number; onClose: () => void; onCreate?: () => void }) {
  const perform = usePerform()
  const [chosenChecks, setChosenChecks] = useState<Set<string>>(new Set())
  const [chosenReviews, setChosenReviews] = useState<Set<string>>(new Set())
  const [allChecks, setAllChecks] = useState(false)
  const [busy, setBusy] = useState(false)
  const status = link.status
  const failed = status?.checks.filter((check) => check.state === 'failure') ?? []
  const others = status?.checks.filter((check) => check.state !== 'failure') ?? []
  const passed = others.filter((check) => check.state === 'success').length
  const { done, total } = checksProgress(status)
  const reviews: (PullRequestReview | PullRequestComment)[] = [...(status?.reviews ?? []), ...(status?.comments ?? [])].sort((a, b) => timeOf(a) - timeOf(b))
  const toggle = (set: Set<string>, id: string, change: (next: Set<string>) => void) => {
    const next = new Set(set)
    if (next.has(id)) next.delete(id); else next.add(id)
    change(next)
  }
  const handoff = async (kind: 'checks' | 'reviews', ids: Set<string>) => {
    setBusy(true)
    const sent = await perform(async (rpc) => {
      await rpc.call('pullRequests.handoff', { taskId: link.taskId, repoPath: link.repoPath, kind, ids: [...ids] })
      return true
    })
    setBusy(false)
    if (sent) onClose()
  }
  return (
    <section className="pr-panel" aria-label={pullRequestName(link)}>
      <header className="pr-panel-head">
        <strong className="pr-panel-title" title={status?.title}>{status?.title ?? pullRequestName(link)}</strong>
        <span className="mono muted pr-panel-number">{pullRequestName(link)}</span>
        <button type="button" className="link-button pr-panel-open" title={link.url} onClick={() => openPullRequest(link)}>{t('PullRequest.openInBrowser')}</button>
      </header>
      <p className="pr-panel-route muted">
        <span className="mono">{link.headBranch}</span> → <span className="mono">{link.base}</span>
        {status?.mergeable === 'conflicting' && <> · <span className="pr-panel-conflict">{t('PullRequest.mergeable.conflicting', { base: link.base })}</span></>}
        {link.refreshing ? <> · {t('PullRequest.refreshing')}</> : <>
          {link.fetchedAt && <> · {t('PullRequest.fetchedAt', { time: timeAgo(link.fetchedAt, Date.now()) })}</>}
          {' '}<button type="button" className="link-button" onClick={() => void refreshPullRequests(link.taskId)}>{t('PullRequest.refreshNow')}</button>
        </>}
      </p>
      {link.problem && <p className="pr-panel-problem" role="alert">{pullRequestProblemText(link.problem, link.repo.host)}</p>}
      {link.watch?.paused && <p className="pr-panel-paused" role="status">{t(PAUSED[link.watch.paused])} · {t('PullRequest.pausedHint')}</p>}
      {link.watch?.pushError && <p className="pr-panel-problem" role="alert">{t('PullRequest.chip.pushFailed')} · {link.watch.pushError}</p>}
      {unpushed > 0 && <PushRow link={link} count={unpushed} />}

      <ul className="pr-list" aria-label={t('PullRequest.checksHeading')}>
        {total === 0 && <li className="pr-item muted"><span className="pr-item-mark" aria-hidden="true">○</span>{t('PullRequest.noChecks')}</li>}
        {failed.map((check) => <CheckItem key={check.id} check={check} chosen={chosenChecks.has(check.id)} onToggle={() => toggle(chosenChecks, check.id, setChosenChecks)} />)}
        {failed.length > 0 && <li className="pr-panel-actions">
          <button type="button" className="button" disabled={busy || chosenChecks.size === 0} onClick={() => void handoff('checks', chosenChecks)}>{chosenChecks.size > 0 ? t('PullRequest.handoffChecksCount', { count: chosenChecks.size }) : t('PullRequest.handoffChecks')}</button>
        </li>}
        {others.length > 0 && <li className="pr-item" data-state={done < total ? 'running' : 'success'}>
          <span className="pr-item-mark" aria-hidden="true">{done < total ? CHECK_MARK.running : CHECK_MARK.success}</span>
          <span className="pr-item-text">{done < total ? t('PullRequest.chip.checks', { done, total }) : t('PullRequest.checksPassed', { count: passed })}</span>
          <button type="button" className="link-button" aria-expanded={allChecks} onClick={() => setAllChecks((shown) => !shown)}>{allChecks ? t('PullRequest.collapse') : t('PullRequest.expand')}</button>
        </li>}
        {allChecks && others.map((check) => <CheckItem key={check.id} check={check} />)}
      </ul>

      <ul className="pr-list" aria-label={t('PullRequest.reviewsHeading')}>
        {reviews.length === 0 && <li className="pr-item muted"><span className="pr-item-mark" aria-hidden="true">○</span>{t('PullRequest.noReviews')}</li>}
        {reviews.map((item) => (
          <li key={item.id} className="pr-item pr-review">
            <input type="checkbox" aria-label={item.author} checked={chosenReviews.has(item.id)} onChange={() => toggle(chosenReviews, item.id, setChosenReviews)} />
            <div className="pr-item-text">
              <div className="pr-review-head">
                <strong>{item.author || t('PullRequest.reviewer')}</strong>
                {'state' in item ? <span className="pr-review-state" data-state={item.state}>{REVIEW_LABEL[item.state]()}</span> : item.path ? <span className="mono muted">{item.path}{item.line ? `:${item.line}` : ''}</span> : null}
                <span className="muted">{timeAgo(timeOf(item), Date.now())}</span>
              </div>
              {commentText(item.body) && <div className="pr-review-body">{commentText(item.body)}</div>}
            </div>
          </li>
        ))}
        {reviews.length > 0 && <li className="pr-panel-actions">
          <button type="button" className="button" disabled={busy || chosenReviews.size === 0} onClick={() => void handoff('reviews', chosenReviews)}>{chosenReviews.size > 0 ? t('PullRequest.handoffReviewsCount', { count: chosenReviews.size }) : t('PullRequest.handoffReviews')}</button>
        </li>}
      </ul>

      {status?.state === 'open' && <WatchSwitches link={link} />}

      <footer className="pr-panel-foot">
        {status && status.state === 'open' && !status.draft && <MergeRow link={link} />}
        {onCreate && <button type="button" className="button" onClick={onCreate}>{link.repo.host === 'gitlab' ? t('PullRequest.createMr') : t('PullRequest.create')}</button>}
        <button type="button" className="link-button pr-panel-unlink" title={t('PullRequest.unlinkNote')} onClick={() => { onClose(); void unlinkPullRequests(link.taskId, [link.repoPath]) }}>{t('PullRequest.unlink')}</button>
      </footer>
    </section>
  )
}

// Having core wake the agent for what is new on it, and push what the agent commits: each off until
// the user says so.
function WatchSwitches({ link }: { link: PullRequestLink }) {
  const perform = usePerform()
  const supported = usePullRequestWatchSupported()
  const [busy, setBusy] = useState(false)
  if (!supported) return null
  const set = async (on: boolean, autoPush?: boolean) => {
    setBusy(true)
    await perform((rpc) => rpc.call('pullRequests.setWatch', { taskId: link.taskId, repoPath: link.repoPath, on, ...(autoPush === undefined ? {} : { autoPush }) }))
    setBusy(false)
  }
  const { watch } = link
  return (
    <div className="pr-list pr-watch">
      <label className="pr-watch-row">
        <span>{t('PullRequest.watch.on')}</span>
        <span className="switch"><input type="checkbox" role="switch" checked={watch !== undefined} disabled={busy} onChange={(event) => void set(event.target.checked)} /><span className="switch-track" /></span>
      </label>
      <label className="pr-watch-row" title={link.fork ? t('PullRequest.watch.pushElsewhere') : undefined}>
        <span>{t('PullRequest.watch.push')}</span>
        <span className="switch"><input type="checkbox" role="switch" checked={watch?.autoPush ?? false} disabled={busy || !watch || link.fork} onChange={(event) => void set(true, event.target.checked)} /><span className="switch-track" /></span>
      </label>
    </div>
  )
}

function CheckItem({ check, chosen = false, onToggle }: { check: PullRequestCheck; chosen?: boolean; onToggle?: () => void }) {
  return (
    <li className="pr-item" data-state={check.state}>
      {onToggle && <input type="checkbox" aria-label={check.name} checked={chosen} onChange={onToggle} />}
      <span className="pr-item-mark" aria-hidden="true">{CHECK_MARK[check.state]}</span>
      {check.url ? <a className="pr-item-text mono" href={check.url} target="_blank" rel="noreferrer">{check.name}</a> : <span className="pr-item-text mono">{check.name}</span>}
    </li>
  )
}

// The branch has commits its pull request does not, as after the agent fixed what was handed to
// it: pushing them is what updates the pull request, so the step is offered here.
function PushRow({ link, count }: { link: PullRequestLink; count: number }) {
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const push = async () => {
    setBusy(true)
    const done = await perform((rpc) => rpc.call('git.execute', { kind: link.of ?? 'task', id: link.taskId, project: link.repoPath, action: { kind: 'push', from: link.headBranch } }))
    if (done) await refreshPullRequests(link.taskId)
    setBusy(false)
  }
  return (
    <div className="pr-push-row">
      <span className="pr-push-note">{t('PullRequest.chip.unpushed', { count })}</span>
      <button type="button" className="button" disabled={busy} onClick={() => void push()}>{busy ? t('PullRequest.pushing') : t('PullRequest.push')}</button>
    </div>
  )
}

const METHOD_LABEL: Record<PullRequestMergeMethod, () => string> = {
  squash: () => t('PullRequest.mergeMethod.squash'),
  merge: () => t('PullRequest.mergeMethod.merge'),
  rebase: () => t('PullRequest.mergeMethod.rebase')
}

// Merging on the host, by the method chosen from those it has (protocol's mergeMethodsFor), squash first. What the host would refuse is said
// beside the button rather than found out by pressing it; the host still has the last word.
function MergeRow({ link }: { link: PullRequestLink }) {
  const perform = usePerform()
  const [method, setMethod] = useState<PullRequestMergeMethod>('squash')
  const [busy, setBusy] = useState(false)
  const status = link.status
  const methods = mergeMethodsFor(link.repo.host)
  if (!status) return null
  if (methods.length === 0) return <div className="pr-merge-row"><button type="button" className="button" onClick={() => openPullRequest(link)}>{t('PullRequest.mergeOnCnb')}</button></div>
  const reason = status.mergeable === 'conflicting' ? t('PullRequest.mergeable.conflicting', { base: link.base })
    : checksSummary(status) === 'failure' ? t('PullRequest.checks.failure')
    : status.reviews.some((review) => review.state === 'changes_requested') ? t('PullRequest.review.changesRequested')
    : null
  const merge = async () => {
    const values = { number: link.number, base: link.base, method: METHOD_LABEL[method]() }
    if (!(await askConfirm({ message: link.repo.host === 'gitlab' ? t('PullRequest.mergeConfirmMr', values) : t('PullRequest.mergeConfirm', values), confirm: t('PullRequest.merge') }))) return
    setBusy(true)
    await perform((rpc) => rpc.call('pullRequests.merge', { taskId: link.taskId, repoPath: link.repoPath, method, expectedHeadSha: status.headSha }))
    setBusy(false)
  }
  return (
    <div className="pr-merge-row">
      <ChatPicker label={t('PullRequest.mergeMethodLabel')} value={method} placeholder="" size="large" placement="below"
        options={methods.map((each) => ({ value: each, label: METHOD_LABEL[each]() }))}
        onChange={(value) => setMethod(methods.find((each) => each === value) ?? 'squash')} />
      <button type="button" className="button primary" disabled={busy || link.refreshing} data-tooltip={reason ?? undefined} onClick={() => void merge()}>{busy ? t('PullRequest.merging') : t('PullRequest.merge')}</button>
      {reason && <span className="pr-merge-reason muted">{reason}</span>}
    </div>
  )
}

function timeOf(item: PullRequestReview | PullRequestComment): number {
  return 'submittedAt' in item ? item.submittedAt : item.createdAt
}
