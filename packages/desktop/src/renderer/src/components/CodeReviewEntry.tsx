import { t } from '../i18n'
import { useHosts } from '../host-scope'
import { setCodeReviewOpen, useWindow } from '../window-store'
import { PullRequestIcon } from './icons'

export function CodeReviewEntry() {
  const open = useWindow((s) => s.codeReviewOpen && !s.marketOpen)
  const supported = useHosts((s) => s.rpc?.features.includes('code-review') ?? false).some(({ value }) => value)
  if (!supported) return null
  return (
    <button
      type="button"
      className="inbox-entry sidebar-code-review"
      aria-current={open}
      aria-label={t('CodeReview.title')}
      title={t('CodeReview.title')}
      onClick={() => setCodeReviewOpen(true)}
    >
      <PullRequestIcon />
      <span className="sidebar-navigation-label">{t('CodeReview.title')}</span>
    </button>
  )
}
