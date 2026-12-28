import { useEffect, useState } from 'react'
import { PROJECT_GITHUB_URL, type ProjectStarResult, type ProjectStarStatus } from '@antumi/protocol'
import { useCore } from '../core-store'
import { t } from '../i18n'
import { finishStarPrompt } from '../star-prompt'
import { ExternalIcon, StarIcon } from './icons'

type Problem = Extract<ProjectStarResult, { ok: false }>['problem']
const PROBLEM_KEYS = {
  unavailable: 'ProjectStar.unavailable',
  'permission-denied': 'ProjectStar.permissionDenied',
  'account-changed': 'ProjectStar.accountChanged',
  'request-failed': 'ProjectStar.failed'
} as const

export function ProjectStarSettings() {
  const rpc = useCore((state) => state.connection === 'connected' ? state.rpc : null)
  const sources = useCore((state) => state.sources)
  const supported = rpc?.features.includes('project-star') ?? false
  const [status, setStatus] = useState<ProjectStarStatus>({ state: 'unavailable' })
  const [checking, setChecking] = useState(supported)
  const [attempt, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)

  useEffect(() => {
    if (busy) return
    if (!supported || !rpc) { setStatus({ state: 'unavailable' }); setChecking(false); return }
    let current = true
    let request = 0
    const check = async () => {
      if (document.hidden) return
      const id = ++request
      setChecking(true)
      try {
        const result = await rpc.call('support.starStatus', {})
        if (current && id === request) {
          setStatus(result)
          if (result.state === 'ready' && result.starred) setProblem(null)
        }
      } catch {
        if (current && id === request) setStatus({ state: 'unavailable' })
      } finally {
        if (current && id === request) setChecking(false)
      }
    }
    const refresh = () => { void check() }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      current = false
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [rpc, supported, sources, busy, attempt])

  const star = async () => {
    if (!rpc || status.state !== 'ready' || status.starred || busy || checking) return
    setBusy(true)
    setProblem(null)
    try {
      const result = await rpc.call('support.star', { identity: status.identity })
      if (result.ok) setStatus({ ...status, starred: true })
      else setProblem(result.problem)
    } catch {
      setProblem('request-failed')
    } finally {
      setBusy(false)
    }
  }
  const starred = status.state === 'ready' && status.starred
  useEffect(() => { if (starred) finishStarPrompt() }, [starred])
  const web = supported && !checking && !busy && status.state === 'unavailable' && status.noAccount
  const content = <>
    <span className="support-badge"><StarIcon /></span>
    <span>{t('ProjectStar.title')}<small aria-live="polite">
      {starred ? t('ProjectStar.thanks') : busy ? t('ProjectStar.starring') : checking ? t('ProjectStar.checking')
        : !supported ? t('ProjectStar.notConnected') : web ? t('ProjectStar.openGithub')
          : status.state === 'ready' ? t('ProjectStar.inApp') : t('ProjectStar.retry')}
    </small></span>
  </>
  if (web) return <a className="support-option support-star" href={PROJECT_GITHUB_URL} target="_blank" rel="noreferrer">
    {content}<ExternalIcon />
  </a>
  return <div className="support-star-entry">
    <button type="button" className="support-option support-star" data-starred={starred || undefined}
      disabled={!supported || starred || busy || checking}
      onClick={() => status.state === 'ready' ? void star() : retry(attempt + 1)}>
      {content}
    </button>
    {problem && <small role="status">{t(PROBLEM_KEYS[problem])}</small>}
  </div>
}
