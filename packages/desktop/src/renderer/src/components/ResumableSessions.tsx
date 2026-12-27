import type { ExternalSession } from '@antumi/protocol'
import { t } from '../i18n'
import { agentLabel, agoText } from '../labels'
import { sessionProjectPath } from '../resumable-sessions'
import { AgentIcon } from './icons'
import { projectName } from './ProjectPicker'
import './resumable-sessions.css'
import { useHostKey } from '../core-store'

// Sessions from outside that are conversations here now, to go on with.
export function ResumableSessionList({ sessions, onResume }: { sessions: readonly ExternalSession[]; onResume: (session: ExternalSession) => void }) {
  const host = useHostKey()
  return (
    <ul className="resumable-sessions">
      {sessions.map((session) => (
        <li key={`${session.agent}:${session.sessionId}`} className="resumable-session">
          <span className="overview-avatar" title={agentLabel(session.agent)}><AgentIcon agent={session.agent} /></span>
          <span className="resumable-session-main">
            <span className="resumable-session-title" title={session.firstPrompt}>{session.title}</span>
            <span className="resumable-session-meta"><span>{agentLabel(session.agent)}</span><span className="resumable-session-project" title={session.cwd}>{projectName(host, sessionProjectPath(session))}</span><span>{agoText(session.updatedAt)}</span>{session.source === 'desktop' && <span>{t('SessionImportSettings.desktop')}</span>}{session.continuation === 'handoff' && <span title={t('SessionImportSettings.handoffHint')}>{t('SessionImportSettings.handoff')}</span>}</span>
          </span>
          <button type="button" className="button" aria-label={t('ResumableSessions.resumeLabel', { title: session.title })} onClick={() => onResume(session)}>
            {t('ResumableSessions.resume')}
          </button>
        </li>
      ))}
    </ul>
  )
}
