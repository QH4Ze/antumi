import { useMemo, useState } from 'react'
import { parseCodeReviewUrl, type CodeReviewActor, type CodeReviewGroup, type CodeReviewStateFilter, type CodeReviewSummary, type PullRequestProblem } from '@antumi/protocol'
import { timeAgo } from '../conversation-state'
import { t } from '../i18n'
import { pullRequestProblemText } from '../labels'
import { ChevronDownIcon, PinIcon, PullRequestIcon, RefreshIcon, SearchIcon, SlidersIcon } from './icons'

type Props = {
  items: readonly CodeReviewSummary[]
  accounts: readonly CodeReviewActor[]
  activeAccount: CodeReviewActor | null
  stateFilter: CodeReviewStateFilter
  selectedKey: string | null
  loading: boolean
  problem: PullRequestProblem | null
  onSelect: (item: CodeReviewSummary) => void
  onOpenUrl: (url: string) => void
  onTogglePin: (item: CodeReviewSummary) => void
  onChangeStateFilter: (state: CodeReviewStateFilter) => void
  onChangeAccount: (login: string) => void
  onRefresh: () => void
}

type GroupLabelKey = 'CodeReview.groupPinned' | 'CodeReview.groupAuthored' | 'CodeReview.groupReviewRequested' | 'CodeReview.groupTeamReviewRequested'

const GROUPS: readonly { id: CodeReviewGroup; labelKey: GroupLabelKey; defaultOpen: boolean }[] = [
  { id: 'pinned', labelKey: 'CodeReview.groupPinned', defaultOpen: true },
  { id: 'authored', labelKey: 'CodeReview.groupAuthored', defaultOpen: true },
  { id: 'reviewRequested', labelKey: 'CodeReview.groupReviewRequested', defaultOpen: false },
  { id: 'teamReviewRequested', labelKey: 'CodeReview.groupTeamReviewRequested', defaultOpen: false }
]

export function CodeReviewSidebar({
  items,
  accounts,
  activeAccount,
  stateFilter,
  selectedKey,
  loading,
  problem,
  onSelect,
  onOpenUrl,
  onTogglePin,
  onChangeStateFilter,
  onChangeAccount,
  onRefresh
}: Props) {
  const [query, setQuery] = useState('')
  const [filterOpen, setFilterOpen] = useState(false)
  const [expanded, setExpanded] = useState<Record<CodeReviewGroup, boolean>>({
    pinned: true,
    authored: true,
    reviewRequested: false,
    teamReviewRequested: false
  })

  const pastedUrl = useMemo(() => parseCodeReviewUrl(query), [query])
  const needle = query.trim().toLowerCase()

  const filtered = useMemo(() => {
    if (!needle || pastedUrl) return items
    return items.filter((item) =>
      item.title.toLowerCase().includes(needle)
      || item.author.login.toLowerCase().includes(needle)
      || `${item.repo.owner}/${item.repo.name}`.toLowerCase().includes(needle)
      || `#${item.number}`.includes(needle)
    )
  }, [items, needle, pastedUrl])

  const grouped = useMemo(() => {
    const map: Record<CodeReviewGroup, CodeReviewSummary[]> = {
      pinned: [],
      authored: [],
      reviewRequested: [],
      teamReviewRequested: []
    }
    for (const item of filtered) {
      if (item.pinned) map.pinned.push(item)
      for (const group of item.groups) {
        if (group !== 'pinned') map[group].push(item)
      }
    }
    map.pinned.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0))
    return map
  }, [filtered])

  const toggleGroup = (id: CodeReviewGroup) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }))

  const submitSearch = () => {
    if (pastedUrl) {
      onOpenUrl(query.trim())
      setQuery('')
    }
  }

  return (
    <aside className="cr-sidebar" aria-label={t('CodeReview.title')}>
      <header className="cr-sidebar-head">
        <h2 className="cr-sidebar-title">{t('CodeReview.title')}</h2>
        <div className="cr-sidebar-actions">
          <button
            type="button"
            className="tool-button"
            aria-label={t('CodeReview.refresh')}
            title={t('CodeReview.refresh')}
            disabled={loading}
            onClick={onRefresh}
          >
            <RefreshIcon />
          </button>
          <button
            type="button"
            className="tool-button"
            aria-label={t('CodeReview.filterMenu')}
            aria-expanded={filterOpen}
            title={t('CodeReview.filterMenu')}
            onClick={() => setFilterOpen((open) => !open)}
          >
            <SlidersIcon />
          </button>
        </div>
      </header>

      {filterOpen && (
        <div className="cr-filter-panel">
          <div className="cr-filter-row">
            <span className="cr-filter-label">{t('CodeReview.filterState')}</span>
            <div className="cr-segmented">
              {(['open', 'closed', 'all'] as const).map((state) => (
                <button
                  key={state}
                  type="button"
                  className="cr-segmented-btn"
                  data-active={stateFilter === state || undefined}
                  onClick={() => onChangeStateFilter(state)}
                >
                  {t(state === 'open' ? 'CodeReview.stateOpen' : state === 'closed' ? 'CodeReview.stateClosed' : 'CodeReview.stateAll')}
                </button>
              ))}
            </div>
          </div>
          {accounts.length > 1 && (
            <div className="cr-filter-row">
              <span className="cr-filter-label">{t('CodeReview.account')}</span>
              <select
                className="input cr-account-select"
                value={activeAccount?.login ?? ''}
                onChange={(event) => onChangeAccount(event.target.value)}
              >
                {accounts.map((account) => (
                  <option key={account.login} value={account.login}>@{account.login}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      <div className="cr-search-box">
        <span className="cr-search-icon" aria-hidden="true"><SearchIcon /></span>
        <input
          type="search"
          className="cr-search-input"
          value={query}
          placeholder={t('CodeReview.searchPlaceholder')}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && pastedUrl) {
              event.preventDefault()
              submitSearch()
            }
          }}
        />
      </div>

      {pastedUrl && (
        <button type="button" className="cr-url-action" onClick={submitSearch}>
          <PullRequestIcon />
          <span>{t('CodeReview.openPastedUrl', { owner: pastedUrl.repo.owner, name: pastedUrl.repo.name, number: pastedUrl.number })}</span>
        </button>
      )}

      {problem && (
        <div className="cr-sidebar-problem" role="alert">
          {problem.code === 'auth-failed' ? t('CodeReview.notSignedIn') : pullRequestProblemText(problem, 'github')}
        </div>
      )}

      <div className="cr-groups">
        {GROUPS.map((group) => {
          const list = grouped[group.id]
          const isOpen = expanded[group.id] || Boolean(needle && list.length > 0)
          return (
            <section key={group.id} className="cr-group">
              <button
                type="button"
                className="cr-group-toggle"
                aria-expanded={isOpen}
                onClick={() => toggleGroup(group.id)}
              >
                <span className="cr-group-label">{t(group.labelKey)}</span>
                {list.length > 0 && <span className="cr-group-count">{list.length}</span>}
                <span className="cr-group-chevron" data-open={isOpen || undefined}><ChevronDownIcon /></span>
              </button>
              {isOpen && (
                list.length === 0 ? (
                  <p className="cr-group-empty">{t('CodeReview.emptyGroup')}</p>
                ) : (
                  <ul className="cr-list">
                    {list.map((item) => {
                      const active = item.key === selectedKey
                      const stateKind = item.state === 'open' && item.draft ? 'draft' : item.state
                      return (
                        <li key={`${group.id}:${item.key}`} className="cr-item" data-active={active || undefined}>
                          <button type="button" className="cr-item-main" onClick={() => onSelect(item)}>
                            <div className="cr-item-top">
                              <span className="cr-item-title">{item.title}</span>
                              <span className="cr-pr-state-icon" data-state={stateKind} title={stateKind}>
                                <PullRequestIcon />
                              </span>
                            </div>
                            <div className="cr-item-meta">
                              <ActorAvatar actor={item.author} size={16} />
                              <span className="cr-item-author">{item.author.login}</span>
                              <span aria-hidden="true">·</span>
                              <span className="cr-item-time">{timeAgo(item.updatedAt, Date.now())}</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            className="cr-item-pin"
                            data-pinned={item.pinned || undefined}
                            title={t(item.pinned ? 'CodeReview.unpin' : 'CodeReview.pin')}
                            aria-label={t(item.pinned ? 'CodeReview.unpin' : 'CodeReview.pin')}
                            onClick={(event) => {
                              event.stopPropagation()
                              onTogglePin(item)
                            }}
                          >
                            <PinIcon />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )
              )}
            </section>
          )
        })}
      </div>
    </aside>
  )
}

export function ActorAvatar({ actor, size = 20 }: { actor: { login: string; avatarUrl: string | null }; size?: number }) {
  if (actor.avatarUrl) {
    return <img className="cr-avatar" src={actor.avatarUrl} alt={actor.login} width={size} height={size} />
  }
  return (
    <span className="cr-avatar cr-avatar-fallback" style={{ width: size, height: size }} aria-hidden="true">
      {actor.login.slice(0, 1).toUpperCase()}
    </span>
  )
}
