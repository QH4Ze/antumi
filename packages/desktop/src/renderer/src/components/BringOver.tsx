import { isPicked, isTicked, pickedProjects, type BringSource } from '../bring-over'
import { bringOver, closeBringOutcome, openBringSource, tickBringProject, tickBringSource, useBringOver, type BringOutcome } from '../bring-over-controller'
import { selectConversation, useCore, useHostKey } from '../core-store'
import { t } from '../i18n'
import { agentLabel } from '../labels'
import { AgentIcon, CheckIcon, ChevronDownIcon } from './icons'
import { projectName } from './ProjectPicker'
import { ResumableSessionList } from './ResumableSessions'
import { Spinner } from './Spinner'
import './bring-over.css'

const MARKS_SHOWN = 2

const sourceName = (source: BringSource) => source.name
  ?? t('BringOver.history', { agents: source.agents.map((agent) => agentLabel(agent)).join(t('labels.listSeparator')) })

// One row per place the user's earlier work is in. Which projects come is behind the row, for whoever
// wants to choose: bringing it all takes one button, not a decision on each.
export function BringOverList({ sources }: { sources: readonly BringSource[] }) {
  const host = useHostKey()
  const { choices, open, reading, running, previews } = useBringOver()
  return (
    <ul className="bring-over">
      {sources.map((source) => {
        const name = sourceName(source)
        const at = running ? running.ids.indexOf(source.id) : -1
        const passed = running !== null && at < 0
        const picked = source.projects && pickedProjects(source.projects, choices)
        const count = picked && { projects: picked.length, sessions: picked.reduce((sum, project) => sum + project.sessions.length, 0) }
        const about = passed ? t('BringOver.notThisTime') : running && at === running.at ? t('BringOver.bringing')
          : count ? t(source.name === null ? 'BringOver.usual' : 'BringOver.picked', count) : source.name === null ? t('BringOver.projectsAndSessions') : t('BringOver.inApp', { name })
        const expanded = open === source.id && running === null
        const unread = previews[source.id]?.unread ?? []
        return (
          <li key={source.id} className="bring-over-source" data-passed={passed || undefined}>
            <div className="bring-over-row">
              <label>
                {running ? <span className="bring-over-state">{at >= 0 && at < running.at ? <CheckIcon /> : at === running.at ? <Spinner /> : null}</span>
                  : <input type="checkbox" checked={isTicked(source, choices)} onChange={(event) => tickBringSource(host, source, event.target.checked)} />}
                <span className="bring-over-mark" aria-hidden="true">{source.name ? source.name.slice(0, 1) : source.agents.slice(0, MARKS_SHOWN).map((agent) => <AgentIcon key={agent} agent={agent} />)}</span>
                <span className="bring-over-name"><b>{name}</b><span>{about}</span></span>
              </label>
              {running === null && !choices.off.includes(source.id) && (
                <button type="button" className="button ghost" aria-expanded={expanded} aria-label={t('BringOver.chooseLabel', { name })} onClick={() => void openBringSource(host, source)}>
                  {t(expanded ? 'BringOver.collapse' : 'BringOver.choose')}<ChevronDownIcon />
                </button>
              )}
            </div>
            {expanded && source.projects === null && reading === source.id && <p className="bring-over-reading"><Spinner />{t('BringOver.reading', { name })}</p>}
            {expanded && unread.length > 0 && <p className="bring-over-reading" role="alert">{t('WorkbenchImport.unread', { name, files: unread.join(', ') })}</p>}
            {expanded && source.projects?.length === 0 && unread.length === 0 && <p className="bring-over-reading">{t('WorkbenchImport.noProjects', { name })}</p>}
            {expanded && source.projects && source.projects.length > 0 && (
              <div className="bring-over-projects">
                {source.projects.map((project) => (
                  <label key={project.path} title={project.path}>
                    <input type="checkbox" checked={isPicked(project, choices)} onChange={(event) => tickBringProject(host, project, event.target.checked)} />
                    <span>{project.name ?? projectName(host, project.path)}</span>
                    <small>{t('BringOver.sessions', { count: project.sessions.length })}</small>
                  </label>
                ))}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function BringOverButton({ sources, className }: { sources: BringSource[]; className: string }) {
  const host = useHostKey()
  const connected = useCore((state) => state.connection === 'connected')
  const { choices, running } = useBringOver()
  return (
    <button type="button" className={className} disabled={!connected || running !== null || !sources.some((source) => isTicked(source, choices))} onClick={() => void bringOver(host, sources)}>
      {t(running ? 'BringOver.bringing' : 'BringOver.bring')}
    </button>
  )
}

export const bringOutcomeTitle = ({ projects, sessions }: BringOutcome): string =>
  projects + sessions > 0 ? t('BringOver.done', { projects, sessions }) : t('BringOver.nothing')

// onResume: on the first-run page, which already says what came in and goes away with it.
// onOpen: where a conversation it brought opens.
export function BringOverOutcome({ outcome, onResume, onOpen = selectConversation }: { outcome: BringOutcome; onResume?: () => void; onOpen?: (id: string) => void }) {
  const host = useHostKey()
  const brought = outcome.projects + outcome.sessions > 0
  return (
    <>
      {brought && !onResume && <p>{t(outcome.recent.length === 0 ? 'BringOver.inSidebar' : 'BringOver.pick')}</p>}
      {outcome.recent.length > 0 && <ResumableSessionList sessions={outcome.recent} onResume={(session) => {
        closeBringOutcome(host)
        onResume?.()
        if (session.conversationId) onOpen(session.conversationId)
      }} />}
      {outcome.setups.map(({ name, count }) => <p key={name} className="bring-over-note">{t('BringOver.leftSetups', { name, count })}</p>)}
      {outcome.unread.map((name) => <p key={name} className="bring-over-note" role="alert">{t('BringOver.unread', { name })}</p>)}
      {outcome.missed > 0 && <p className="bring-over-note" role="alert">{t('BringOver.missed', { count: outcome.missed })}</p>}
    </>
  )
}
