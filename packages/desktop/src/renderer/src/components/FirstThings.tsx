import type { ReactNode } from 'react'
import type { AgentKind } from '@antumi/protocol'
import { composerDraft, newConversationSlot, saveComposerDraft } from '../composer-drafts'
import { openConversationDraft, useCore, useHostKey } from '../core-store'
import { defaultAgent } from '../default-agent'
import { reviewPair, withFirstThing, type FirstThing } from '../first-things'
import { openHostSettings } from '../front-host'
import { useHostPreferences } from '../host-preferences'
import { hostKeys } from '../hosts'
import { t } from '../i18n'
import { useInstalledAgents } from '../installed-agents'
import { agentLabel } from '../labels'
import { setPreference, usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import { usableAgents } from '../setup-progress'
import { useLikelyProject } from '../use-first-things'
import { openNewTask, switchDraftMode } from '../window-store'
import { ClipboardCheckDuotoneIcon, CompassDuotoneIcon, DialogDuotoneIcon, PenDuotoneIcon } from './icons'
import './first-things.css'

const ICONS: Record<FirstThing, ReactNode> = { understand: <CompassDuotoneIcon />, change: <PenDuotoneIcon />, review: <ClipboardCheckDuotoneIcon />, discuss: <DialogDuotoneIcon /> }

// write: puts the words into the message being written, for the agent named, or whichever is picked.
// discuss: turns the page to a group chat on them.
type Page = { write: (text: string, agent: AgentKind | null) => void; discuss: (text: string) => void }

// Things to start with, a card each: what it does, and which way of handing work over it is. A click
// only fills in what would be sent; the user sends it.
// compact: titles only, where the composer needs the room, so one that cannot start yet is left out.
function Cards({ things, project, page, onStart, onNeedAgent, compact = false }: { compact?: boolean; onStart?: () => void; onNeedAgent?: () => void; things: readonly FirstThing[]; project: string | null; page: (project: string | null) => Page }) {
  const host = useHostKey()
  const installed = useInstalledAgents()
  const usual = useCore((state) => defaultAgent(host, state.tasks, state.conversations))
  const environment = useCore((state) => state.environment)
  const providers = useCore((state) => state.modelProviders)
  const disabled = useHostPreferences((state) => state.disabledAgents)
  const probes = useProviderProbes((state) => state.probes)
  const progress = usePreferences((state) => state.setup)
  const pair = reviewPair(installed, usual, usableAgents(progress, { environment, disabled, providers, probes }))
  // Each is about a project. With none known, the page it opens asks before sending: the user sees
  // first what the project is for.
  const start = (thing: FirstThing) => {
    if (thing === 'review' && !pair) return onNeedAgent ? onNeedAgent() : openHostSettings(host, 'agents')
    onStart?.()
    if (thing === 'understand') page(project).write(t('FirstThings.understandText'), null)
    else if (thing === 'change') openNewTask(host, { title: t('FirstThings.changeTask'), details: t('FirstThings.changeDetails'), repos: project ? [project] : [], agent: usual ?? installed[0] ?? null })
    else if (thing === 'discuss') page(project).discuss(t('FirstThings.discussText'))
    else if (pair) page(project).write(t('FirstThings.reviewText', { reviewer: agentLabel(pair.reviewer) }), pair.caller)
  }
  const words: Record<FirstThing, { title: string; body: string; way: string }> = {
    understand: { title: t('FirstThings.understandTitle'), body: t('FirstThings.understandBody'), way: t('FirstThings.understandWay') },
    change: { title: t('FirstThings.changeTitle'), body: t('FirstThings.changeBody'), way: t('FirstThings.changeWay') },
    review: {
      title: pair ? t('FirstThings.reviewTitle', { reviewer: agentLabel(pair.reviewer) }) : t('FirstThings.reviewTitleAnother'),
      body: t(pair ? 'FirstThings.reviewBody' : 'FirstThings.reviewMissing'), way: t('FirstThings.reviewWay')
    },
    discuss: { title: t('FirstThings.discussTitle'), body: t('FirstThings.discussBody'), way: t('FirstThings.discussWay') }
  }
  return (
    <ul className="first-things-cards">
      {things.filter((thing) => !compact || thing !== 'review' || pair).map((thing) => (
        <li key={thing}>
          <button type="button" className="first-thing" title={compact ? words[thing].body : undefined} onClick={() => start(thing)}>
            <span className="first-thing-icon" aria-hidden="true">{ICONS[thing]}</span>
            <span className="first-thing-title">{words[thing].title}</span>
            <span className="first-thing-way">{words[thing].way}</span>
            {!compact && <span className="first-thing-body">{words[thing].body}</span>}
          </button>
        </li>
      ))}
    </ul>
  )
}

const hide = () => setPreference('firstThingsHidden', true)

// On the overview.
// guided: on the first-run page, which goes away once one is started.
export function FirstThingsPanel({ things, guided }: { things: readonly FirstThing[]; guided?: { onStart: () => void; onNeedAgent: () => void } }) {
  const host = useHostKey()
  const project = useLikelyProject()
  const page = (on: string | null): Page => {
    const projects = on ? [on] : []
    return {
      write: (text, agent) => {
        // Written into the page's own draft, which keeps what the user had there.
        const slot = newConversationSlot(host, hostKeys())
        const saved = composerDraft(slot)
        const next = withFirstThing(saved, text)
        saveComposerDraft(slot, { ...saved, ...next })
        openConversationDraft(host, projects, null, null, null, { text: next.text, projects, agent, model: null })
      },
      discuss: (text) => {
        openConversationDraft(host, projects)
        switchDraftMode('group', { text, projects, agent: null, model: null })
      }
    }
  }
  return (
    <section className="first-things" aria-label={t('FirstThings.title')}>
      {!guided && <header className="first-things-head">
        <h3>{t('FirstThings.title')}</h3>
        <button type="button" className="button ghost" onClick={hide}>{t('FirstThings.hide')}</button>
      </header>}
      <Cards things={things} project={project} page={page} onStart={guided?.onStart} onNeedAgent={guided?.onNeedAgent} />
      {!guided && <p className="first-things-note muted">{t('FirstThings.note')}</p>}
    </section>
  )
}

// On the new conversation page, whose own project picker says which project they are about.
export function FirstThingsOnDraft({ things, project, page }: { things: readonly FirstThing[]; project: string | null; page: (project: string | null) => Page }) {
  const likely = useLikelyProject()
  return (
    <div className="first-things first-things-draft">
      <Cards compact things={things} project={project ?? likely} page={page} />
      <p className="first-things-note muted">{t('FirstThings.note')} <button type="button" className="link-button" onClick={hide}>{t('FirstThings.hide')}</button></p>
    </div>
  )
}
