import { lazy, Suspense, useEffect, useMemo } from 'react'
import { contactAuthor, useContactAuthor } from '../contact-author'
import { appVersion } from '../desktop-bridge'
import { t, useLocale } from '../i18n'
import { githubIssueUrl, supportReport } from '../support-report'

const ContactAuthorForm = lazy(() => import('./ContactAuthorForm').then((module) => ({ default: module.ContactAuthorForm })))

export function useSupportIssueUrl(error = ''): string {
  const version = useContactAuthor((state) => state.version)
  const locale = useLocale((state) => state.locale)
  const platform = typeof window !== 'undefined' ? window.antumi?.platform ?? navigator.platform : 'unknown'
  return useMemo(() => githubIssueUrl(supportReport(error, version, platform, locale), error, locale), [error, version, platform, locale])
}

export function SupportActions({ error = '' }: { error?: string }) {
  const issueUrl = useSupportIssueUrl(error)
  return <span className="support-actions">
    <button type="button" className="link-button" onClick={() => contactAuthor(error)}>{t('ContactAuthor.title')}</button>
    <a className="link-button" href={issueUrl} target="_blank" rel="noopener noreferrer" aria-label={t('ContactAuthor.createIssue')}>GitHub Issue</a>
  </span>
}

// Mounted once per window, outside transient errors and other dialogs.
export function ContactAuthorDialog() {
  useLocale((state) => state.language)
  const request = useContactAuthor((state) => state.request)
  useEffect(() => {
    let active = true
    void appVersion().then((version) => { if (active) useContactAuthor.setState({ version }) })
    return () => { active = false }
  }, [])
  return request ? <Suspense fallback={null}><ContactAuthorForm key={request.error} error={request.error} /></Suspense> : null
}
