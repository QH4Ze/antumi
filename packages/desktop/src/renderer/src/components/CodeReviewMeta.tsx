import { useState } from 'react'
import type { CodeReviewDetail, CodeReviewDraftComment, CodeReviewSubmitEvent, PullRequestCheck } from '@antumi/protocol'
import { askConfirm } from '../confirm-dialog'
import { t } from '../i18n'
import { ActorAvatar } from './CodeReviewSidebar'
import { ExternalIcon, PullRequestIcon } from './icons'

type Props = {
  detail: CodeReviewDetail
  drafts: readonly CodeReviewDraftComment[]
  onSubmitReview: (event: CodeReviewSubmitEvent, body: string, draftIds: string[]) => Promise<void>
  onJumpToDraft: (draft: CodeReviewDraftComment) => void
}

const CHECK_MARK: Record<PullRequestCheck['state'], string> = {
  queued: '…',
  running: '…',
  success: '✓',
  failure: '✗',
  skipped: '–',
  neutral: '–'
}

export function CodeReviewMeta({ detail, drafts, onSubmitReview, onJumpToDraft }: Props) {
  const [event, setEvent] = useState<CodeReviewSubmitEvent>('COMMENT')
  const [summary, setSummary] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittedNotice, setSubmittedNotice] = useState(false)

  const stateKind = detail.state === 'open' && detail.draft ? 'draft' : detail.state
  const stateLabel = t(
    stateKind === 'merged' ? 'CodeReview.statusMerged'
      : stateKind === 'closed' ? 'CodeReview.statusClosed'
      : stateKind === 'draft' ? 'CodeReview.statusDraft'
      : 'CodeReview.statusOpen'
  )

  const isSelfPr = Boolean(
    detail.actingAccount && detail.actingAccount.login.toLowerCase() === detail.author.login.toLowerCase()
  )
  const effectiveEvent: CodeReviewSubmitEvent = isSelfPr ? 'COMMENT' : event
  const canSubmit = !submitting && (
    effectiveEvent === 'APPROVE'
    || summary.trim().length > 0
    || drafts.length > 0
  )

  const submit = async () => {
    if (!canSubmit) return
    const eventLabel = t(
      effectiveEvent === 'APPROVE' ? 'CodeReview.eventApprove'
        : effectiveEvent === 'REQUEST_CHANGES' ? 'CodeReview.eventRequestChanges'
        : 'CodeReview.eventComment'
    )
    const ok = await askConfirm({
      message: t('CodeReview.submitConfirm', { event: eventLabel, number: detail.number, drafts: String(drafts.length) }),
      confirm: t('CodeReview.submitReview')
    })
    if (!ok) return
    setSubmitting(true)
    setSubmittedNotice(false)
    try {
      await onSubmitReview(effectiveEvent, summary, drafts.map((draft) => draft.id))
      setSummary('')
      setSubmittedNotice(true)
    } finally {
      setSubmitting(false)
    }
  }

  const latestReviewByAuthor = new Map<string, { author: string; avatarUrl: string | null; state: string }>()
  for (const review of detail.reviews) {
    if (!review.author) continue
    latestReviewByAuthor.set(review.author.toLowerCase(), {
      author: review.author,
      avatarUrl: review.avatarUrl,
      state: review.state
    })
  }
  const reviewers = [...latestReviewByAuthor.values()]
  const pendingReviewers = detail.requestedReviewers.filter(
    (user) => !latestReviewByAuthor.has(user.login.toLowerCase())
  )

  return (
    <aside className="cr-meta">
      <section className="cr-meta-section">
        <h3 className="cr-meta-heading">{t('CodeReview.statusHeading')}</h3>
        <div className="cr-meta-status-row" data-state={stateKind}>
          <span className="cr-pr-state-icon" data-state={stateKind}><PullRequestIcon /></span>
          <span>{stateLabel}</span>
        </div>
        <button
          type="button"
          className="cr-meta-link"
          onClick={() => window.open(detail.url, '_blank', 'noreferrer')}
          title={detail.url}
        >
          <span className="mono">#{detail.number}</span>
          <ExternalIcon />
        </button>
      </section>

      <section className="cr-meta-section">
        <h3 className="cr-meta-heading">{t('CodeReview.reviewsHeading')}</h3>
        {detail.requestedTeams.length === 0 && reviewers.length === 0 && pendingReviewers.length === 0 ? (
          <p className="cr-meta-empty">{t('CodeReview.noReviewers')}</p>
        ) : (
          <div className="cr-reviewers-tree">
            {detail.requestedTeams.map((team) => (
              <div key={team.slug} className="cr-reviewer-team">
                <span className="cr-reviewer-dot" aria-hidden="true" />
                <span>{team.name || t('CodeReview.reviewTeam')}</span>
              </div>
            ))}
            <ul className="cr-reviewer-list" data-indented={detail.requestedTeams.length > 0 || undefined}>
              {reviewers.map((reviewer) => (
                <li key={reviewer.author} className="cr-reviewer-row">
                  <ActorAvatar actor={{ login: reviewer.author, avatarUrl: reviewer.avatarUrl }} size={18} />
                  <span className="cr-reviewer-name">{reviewer.author}</span>
                  <span className="cr-reviewer-state" data-state={reviewer.state}>
                    {reviewer.state === 'approved' ? '✓' : reviewer.state === 'changes_requested' ? '!' : '·'}
                  </span>
                </li>
              ))}
              {pendingReviewers.map((user) => (
                <li key={user.login} className="cr-reviewer-row">
                  <ActorAvatar actor={user} size={18} />
                  <span className="cr-reviewer-name">{user.login}</span>
                  <span className="cr-reviewer-state muted">○</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="cr-meta-section">
        <h3 className="cr-meta-heading">{t('CodeReview.checksHeading')}</h3>
        {detail.checks.length === 0 ? (
          <p className="cr-meta-empty">{t('CodeReview.noChecks')}</p>
        ) : (
          <ul className="cr-checks-list">
            {detail.checks.map((check) => (
              <li key={check.id} className="cr-check-row" data-state={check.state}>
                <span className="cr-check-mark" aria-hidden="true">{CHECK_MARK[check.state]}</span>
                {check.url ? (
                  <a href={check.url} target="_blank" rel="noreferrer" className="cr-check-name">{check.name}</a>
                ) : (
                  <span className="cr-check-name">{check.name}</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="cr-meta-section">
        <h3 className="cr-meta-heading">{t('CodeReview.labelsHeading')}</h3>
        {detail.labels.length === 0 ? (
          <p className="cr-meta-empty">{t('CodeReview.noLabels')}</p>
        ) : (
          <div className="cr-labels-list">
            {detail.labels.map((label) => (
              <span key={label.name} className="cr-label-chip">
                {label.color && <span className="cr-label-dot" style={{ background: `#${label.color}` }} />}
                <span>{label.name}</span>
              </span>
            ))}
          </div>
        )}
      </section>

      {detail.state === 'open' && (
        <section className="cr-meta-section cr-submit-box">
          <h3 className="cr-meta-heading">{t('CodeReview.submitHeading')}</h3>
          {detail.actingAccount && (
            <p className="cr-submit-as">{t('CodeReview.submitAs', { login: detail.actingAccount.login })}</p>
          )}
          {drafts.length > 0 && (
            <div className="cr-submit-drafts">
              <div className="cr-submit-drafts-title">{t('CodeReview.draftCount', { count: drafts.length })}</div>
              <ul className="cr-submit-drafts-list">
                {drafts.map((draft) => (
                  <li key={draft.id}>
                    <button type="button" className="cr-submit-draft-link mono" onClick={() => onJumpToDraft(draft)}>
                      {draft.path.split('/').pop()}:{draft.line}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <textarea
            className="input cr-submit-textarea"
            rows={3}
            value={summary}
            placeholder={t('CodeReview.reviewSummaryPlaceholder')}
            onChange={(event) => { setSummary(event.target.value); setSubmittedNotice(false) }}
          />
          <div className="cr-submit-events" role="radiogroup" aria-label={t('CodeReview.submitHeading')}>
            {(['COMMENT', 'APPROVE', 'REQUEST_CHANGES'] as const).map((option) => {
              const disabled = isSelfPr && option !== 'COMMENT'
              return (
                <label key={option} className="cr-submit-radio" data-disabled={disabled || undefined}>
                  <input
                    type="radio"
                    name="cr-review-event"
                    value={option}
                    disabled={disabled}
                    checked={effectiveEvent === option}
                    onChange={() => setEvent(option)}
                  />
                  <span>
                    {t(option === 'APPROVE' ? 'CodeReview.eventApprove' : option === 'REQUEST_CHANGES' ? 'CodeReview.eventRequestChanges' : 'CodeReview.eventComment')}
                  </span>
                </label>
              )
            })}
          </div>
          {isSelfPr && <p className="cr-submit-hint">{t('CodeReview.selfReviewHint')}</p>}
          {submittedNotice && <p className="cr-submit-ok">{t('CodeReview.reviewSubmitted')}</p>}
          <button
            type="button"
            className="button primary cr-submit-btn"
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            {t(submitting ? 'CodeReview.submittingReview' : 'CodeReview.submitReview')}
          </button>
        </section>
      )}
    </aside>
  )
}
