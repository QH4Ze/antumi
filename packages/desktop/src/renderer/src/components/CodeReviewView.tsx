import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  CodeReviewActor,
  CodeReviewDetail,
  CodeReviewDraftComment,
  CodeReviewFinding,
  CodeReviewSide,
  CodeReviewStateFilter,
  CodeReviewSubmitEvent,
  CodeReviewSummary,
  PullRequestProblem,
  PullRequestRepo
} from '@antumi/protocol'
import { timeAgo } from '../conversation-state'
import { usePerform } from '../core-store'
import { t } from '../i18n'
import { ChatMarkdown } from './ChatMarkdown'
import { CodeReviewAiDock } from './CodeReviewAiDock'
import { CodeReviewDiff } from './CodeReviewDiff'
import { CodeReviewMeta } from './CodeReviewMeta'
import { ActorAvatar, CodeReviewSidebar } from './CodeReviewSidebar'
import { ChevronDownIcon, ExternalIcon, PinIcon, RefreshIcon, SplitIcon } from './icons'
import './code-review.css'

type ReviewTab = 'overview' | 'diff'

export function CodeReviewView() {
  const perform = usePerform()
  const [items, setItems] = useState<CodeReviewSummary[]>([])
  const [accounts, setAccounts] = useState<CodeReviewActor[]>([])
  const [activeAccount, setActiveAccount] = useState<CodeReviewActor | null>(null)
  const [selectedAccountLogin, setSelectedAccountLogin] = useState<string | null>(null)
  const [stateFilter, setStateFilter] = useState<CodeReviewStateFilter>('open')
  const [listLoading, setListLoading] = useState(false)
  const [listProblem, setListProblem] = useState<PullRequestProblem | null>(null)

  const [detail, setDetail] = useState<CodeReviewDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [drafts, setDrafts] = useState<CodeReviewDraftComment[]>([])
  const [tab, setTab] = useState<ReviewTab>('overview')
  const [splitDiff, setSplitDiff] = useState(false)
  const [descriptionOpen, setDescriptionOpen] = useState(true)
  const [focusTarget, setFocusTarget] = useState<{ path: string; line?: number; nonce: number } | null>(null)
  const [commentText, setCommentText] = useState('')
  const [commentSending, setCommentSending] = useState(false)

  const loadList = useCallback(async (opts?: { state?: CodeReviewStateFilter; accountLogin?: string | null; refresh?: boolean }) => {
    setListLoading(true)
    const result = await perform((rpc) => rpc.call('codeReview.list', {
      accountLogin: opts?.accountLogin !== undefined ? opts.accountLogin : selectedAccountLogin,
      filter: { state: opts?.state ?? stateFilter },
      refresh: opts?.refresh ?? false
    }))
    setListLoading(false)
    if (!result) return
    setItems(result.items)
    setAccounts(result.accounts)
    setActiveAccount(result.account)
    setListProblem(result.problem)
  }, [selectedAccountLogin, stateFilter])

  useEffect(() => {
    void loadList()
  }, [loadList])

  const loadDrafts = useCallback(async (prKey: string) => {
    const list = await perform((rpc) => rpc.call('codeReview.drafts.list', { prKey }))
    if (list) setDrafts(list)
  }, [])

  const openPull = useCallback(async (repo: PullRequestRepo, number: number, refresh = false) => {
    setDetailLoading(true)
    const loaded = await perform((rpc) => rpc.call('codeReview.get', { repo, number, refresh }))
    setDetailLoading(false)
    if (!loaded) return
    setDetail(loaded)
    setDescriptionOpen(true)
    void loadDrafts(loaded.key)
  }, [loadDrafts])

  const openUrl = useCallback(async (url: string) => {
    setDetailLoading(true)
    const loaded = await perform((rpc) => rpc.call('codeReview.openUrl', { url }))
    setDetailLoading(false)
    if (!loaded) return
    setDetail(loaded)
    setTab('overview')
    setDescriptionOpen(true)
    setItems((prev) => (prev.some((item) => item.key === loaded.key) ? prev : [loaded, ...prev]))
    void loadDrafts(loaded.key)
  }, [loadDrafts])

  const togglePin = useCallback(async (item: CodeReviewSummary) => {
    const nextPinned = !item.pinned
    const ok = await perform((rpc) => rpc.call('codeReview.pin', {
      key: item.key,
      pinned: nextPinned,
      ...(nextPinned ? { summary: item } : {})
    }))
    if (!ok) return
    const now = Date.now()
    setItems((prev) => prev.map((entry) => entry.key === item.key ? {
      ...entry,
      pinned: nextPinned,
      pinnedAt: nextPinned ? now : null,
      groups: nextPinned
        ? (entry.groups.includes('pinned') ? entry.groups : ['pinned', ...entry.groups])
        : entry.groups.filter((g) => g !== 'pinned')
    } : entry))
    setDetail((prev) => (prev && prev.key === item.key ? { ...prev, pinned: nextPinned, pinnedAt: nextPinned ? now : null } : prev))
  }, [])

  const saveDraft = useCallback(async (payload: {
    id?: string
    path: string
    side: CodeReviewSide
    line: number
    startLine?: number | null
    startSide?: CodeReviewSide | null
    body: string
    source?: 'user' | 'ai'
  }) => {
    if (!detail) return
    const saved = await perform((rpc) => rpc.call('codeReview.drafts.upsert', { ...payload, prKey: detail.key }))
    if (!saved) return
    setDrafts((prev) => {
      const idx = prev.findIndex((draft) => draft.id === saved.id)
      if (idx >= 0) {
        const next = [...prev]
        next[idx] = saved
        return next
      }
      return [...prev, saved]
    })
  }, [detail])

  const deleteDraft = useCallback(async (id: string) => {
    if (!detail) return
    const ok = await perform((rpc) => rpc.call('codeReview.drafts.delete', { prKey: detail.key, id }))
    if (ok) setDrafts((prev) => prev.filter((draft) => draft.id !== id))
  }, [detail])

  const submitReview = useCallback(async (event: CodeReviewSubmitEvent, body: string, draftIds: string[]) => {
    if (!detail) return
    const updated = await perform((rpc) => rpc.call('codeReview.submitReview', {
      repo: detail.repo,
      number: detail.number,
      event,
      body,
      commitId: detail.headSha,
      draftIds
    }))
    if (!updated) return
    setDetail(updated)
    void loadDrafts(updated.key)
  }, [detail, loadDrafts])

  const replyComment = useCallback(async (inReplyToId: string | null, body: string) => {
    if (!detail) return
    const updated = await perform((rpc) => rpc.call('codeReview.replyComment', {
      repo: detail.repo,
      number: detail.number,
      body,
      inReplyToId
    }))
    if (updated) setDetail(updated)
  }, [detail])

  const addFindingDraft = useCallback(async (finding: CodeReviewFinding) => {
    await saveDraft({
      path: finding.path,
      side: finding.side,
      line: finding.line,
      startLine: finding.startLine ?? null,
      startSide: finding.startLine ? finding.side : null,
      body: `**${finding.title}**\n\n${finding.comment}`,
      source: 'ai'
    })
  }, [saveDraft])

  const jumpToDiff = useCallback((path: string, line?: number) => {
    setTab('diff')
    setFocusTarget({ path, line, nonce: Date.now() })
  }, [])

  const timeline = useMemo(() => {
    if (!detail) return []
    const reviewItems = detail.reviews
      .filter((review) => review.body.trim().length > 0 || review.state !== 'commented')
      .map((review) => ({
        id: review.id,
        kind: 'review' as const,
        author: review.author,
        avatarUrl: review.avatarUrl,
        state: review.state,
        body: review.body,
        at: review.submittedAt
      }))
    const issueComments = detail.comments
      .filter((comment) => comment.path === null)
      .map((comment) => ({
        id: comment.id,
        kind: 'comment' as const,
        author: comment.author,
        avatarUrl: comment.avatarUrl,
        body: comment.body,
        at: comment.createdAt
      }))
    return [...reviewItems, ...issueComments].sort((a, b) => a.at - b.at)
  }, [detail])

  const sendOverviewComment = async () => {
    if (!commentText.trim() || commentSending) return
    setCommentSending(true)
    try {
      await replyComment(null, commentText.trim())
      setCommentText('')
    } finally {
      setCommentSending(false)
    }
  }

  return (
    <div className="cr-page">
      <CodeReviewSidebar
        items={items}
        accounts={accounts}
        activeAccount={activeAccount}
        stateFilter={stateFilter}
        selectedKey={detail?.key ?? null}
        loading={listLoading}
        problem={listProblem}
        onSelect={(item) => void openPull(item.repo, item.number, false)}
        onOpenUrl={(url) => void openUrl(url)}
        onTogglePin={(item) => void togglePin(item)}
        onChangeStateFilter={(next) => {
          setStateFilter(next)
          void loadList({ state: next, refresh: true })
        }}
        onChangeAccount={(login) => {
          setSelectedAccountLogin(login)
          void loadList({ accountLogin: login, refresh: true })
        }}
        onRefresh={() => void loadList({ refresh: true })}
      />

      <div className="cr-main">
        {!detail ? (
          <div className="cr-empty-state">
            {detailLoading ? t('CodeReview.loading') : t('CodeReview.emptySelection')}
          </div>
        ) : (
          <>
            <header className="cr-main-header">
              <div className="cr-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className="cr-tab"
                  aria-selected={tab === 'overview'}
                  data-active={tab === 'overview' || undefined}
                  onClick={() => setTab('overview')}
                >
                  {t('CodeReview.tabOverview')}
                </button>
                <button
                  type="button"
                  role="tab"
                  className="cr-tab"
                  aria-selected={tab === 'diff'}
                  data-active={tab === 'diff' || undefined}
                  onClick={() => setTab('diff')}
                >
                  <span>{t('CodeReview.tabDiff')}</span>
                  <span className="cr-tab-stats mono">
                    <span className="cr-stat-add">+{detail.additions}</span>
                    <span className="cr-stat-del">-{detail.deletions}</span>
                  </span>
                </button>
              </div>

              <div className="cr-header-actions">
                {tab === 'diff' && (
                  <button
                    type="button"
                    className="tool-button"
                    data-active={splitDiff || undefined}
                    title={t(splitDiff ? 'CodeReview.viewUnified' : 'CodeReview.viewSplit')}
                    aria-label={t(splitDiff ? 'CodeReview.viewUnified' : 'CodeReview.viewSplit')}
                    onClick={() => setSplitDiff((prev) => !prev)}
                  >
                    <SplitIcon />
                  </button>
                )}
                <button
                  type="button"
                  className="tool-button"
                  data-pinned={detail.pinned || undefined}
                  title={t(detail.pinned ? 'CodeReview.unpin' : 'CodeReview.pin')}
                  aria-label={t(detail.pinned ? 'CodeReview.unpin' : 'CodeReview.pin')}
                  onClick={() => void togglePin(detail)}
                >
                  <PinIcon />
                </button>
                <button
                  type="button"
                  className="tool-button"
                  disabled={detailLoading}
                  title={t('CodeReview.refresh')}
                  aria-label={t('CodeReview.refresh')}
                  onClick={() => void openPull(detail.repo, detail.number, true)}
                >
                  <RefreshIcon />
                </button>
                <button
                  type="button"
                  className="tool-button"
                  title={t('CodeReview.openInBrowser')}
                  aria-label={t('CodeReview.openInBrowser')}
                  onClick={() => window.open(detail.url, '_blank', 'noreferrer')}
                >
                  <ExternalIcon />
                </button>
              </div>
            </header>

            <div className="cr-main-scroll">
              {tab === 'overview' ? (
                <article className="cr-overview">
                  <h1 className="cr-pr-title">{detail.title}</h1>
                  <div className="cr-pr-subline">
                    <ActorAvatar actor={detail.author} size={22} />
                    <span className="cr-pr-author">{detail.author.login}</span>
                    <span aria-hidden="true">·</span>
                    <span className="cr-pr-branches mono">
                      {detail.headRef} → {detail.baseRef}
                    </span>
                    <span className="cr-pr-repo">({detail.repo.name})</span>
                    <span aria-hidden="true">·</span>
                    <span className="cr-pr-time">{timeAgo(detail.createdAt, Date.now())}</span>
                    {detail.localRepoPaths.length > 0 && (
                      <span className="cr-local-badge">{t('CodeReview.localContextBadge')}</span>
                    )}
                  </div>

                  <section className="cr-desc-section">
                    <button
                      type="button"
                      className="cr-section-toggle"
                      aria-expanded={descriptionOpen}
                      onClick={() => setDescriptionOpen((open) => !open)}
                    >
                      <span className="cr-group-chevron" data-open={descriptionOpen || undefined}><ChevronDownIcon /></span>
                      <span>{t('CodeReview.description')}</span>
                    </button>
                    {descriptionOpen && (
                      <div className="cr-desc-body">
                        {detail.body.trim() ? (
                          <ChatMarkdown text={detail.body} />
                        ) : (
                          <p className="muted">{t('CodeReview.noDescription')}</p>
                        )}
                      </div>
                    )}
                  </section>

                  <section className="cr-timeline-section">
                    <h2 className="cr-section-heading">{t('CodeReview.conversationHeading')}</h2>
                    {timeline.length > 0 && (
                      <div className="cr-timeline-list">
                        {timeline.map((entry) => (
                          <div key={entry.id} className="cr-timeline-card">
                            <div className="cr-timeline-head">
                              <ActorAvatar actor={{ login: entry.author || 'reviewer', avatarUrl: entry.avatarUrl }} size={20} />
                              <strong>{entry.author}</strong>
                              {entry.kind === 'review' && (
                                <span className="cr-review-badge" data-state={entry.state}>
                                  {entry.state === 'approved'
                                    ? t('CodeReview.eventApprove')
                                    : entry.state === 'changes_requested'
                                    ? t('CodeReview.eventRequestChanges')
                                    : t('CodeReview.eventComment')}
                                </span>
                              )}
                              <span className="muted">{timeAgo(entry.at, Date.now())}</span>
                            </div>
                            {entry.body.trim() && (
                              <div className="cr-timeline-body">
                                <ChatMarkdown text={entry.body} />
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="cr-overview-reply">
                      <textarea
                        className="input cr-inline-textarea"
                        rows={2}
                        value={commentText}
                        placeholder={t('CodeReview.replyPlaceholder')}
                        onChange={(event) => setCommentText(event.target.value)}
                      />
                      <div className="cr-inline-actions">
                        <button
                          type="button"
                          className="button"
                          disabled={commentSending || !commentText.trim()}
                          onClick={() => void sendOverviewComment()}
                        >
                          {t(commentSending ? 'CodeReview.sending' : 'CodeReview.reply')}
                        </button>
                      </div>
                    </div>
                  </section>
                </article>
              ) : (
                <CodeReviewDiff
                  files={detail.files}
                  filesTruncated={detail.filesTruncated}
                  comments={detail.comments}
                  drafts={drafts}
                  split={splitDiff}
                  focusTarget={focusTarget}
                  onSaveDraft={saveDraft}
                  onDeleteDraft={deleteDraft}
                  onReplyThread={(commentId, body) => replyComment(commentId, body)}
                />
              )}
            </div>

            <CodeReviewAiDock
              detail={detail}
              drafts={drafts}
              onConversationChange={(conversationId, headSha) => {
                setDetail((prev) => (prev ? { ...prev, conversationId, conversationHeadSha: headSha } : prev))
              }}
              onAddFindingDraft={addFindingDraft}
              onJumpToDiff={jumpToDiff}
            />
          </>
        )}
      </div>

      {detail && (
        <CodeReviewMeta
          detail={detail}
          drafts={drafts}
          onSubmitReview={submitReview}
          onJumpToDraft={(draft) => jumpToDiff(draft.path, draft.line)}
        />
      )}
    </div>
  )
}
