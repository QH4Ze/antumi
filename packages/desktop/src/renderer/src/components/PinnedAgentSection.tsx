import { useState, type MouseEvent, type ReactNode } from 'react'
import type { AgentProfile, Conversation } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { getLanguage, t } from '../i18n'
import { shortTimeAgo } from '../conversation-state'
import { conversationItem } from '../conversation-list-items'
import { useAgentStatus } from '../agent-status'
import type { PinnedAgentEntry } from '../pinned-agent-items'
import { resetAgentHome, useAgentHomeSupported } from '../agent-home'
import { newAgentConversation, openPinnedAgent, pinAgent } from '../pinned-agents'
import { setHostPreference, useHostPreferences } from '../host-preferences'
import { AgentAvatar } from './AgentAvatar'
import { createAgentProfile, openAgentProfile } from '../agent-profile-editor-state'
import { ContextMenu, MenuItem, menuPoint, type MenuPoint } from './ContextMenu'
import { ConversationGroupActivity } from './ConversationGroupActivity'
import { AgentsIcon, ChevronDownIcon, SlidersIcon, PinIcon, PlusIcon, RefreshIcon } from './icons'
import './pinned-agent-section.css'
import type { HostKey } from '../../../shared/backend-location'
import { foldGroup, useGroupFolds } from '../conversation-group-folds'
import { hostForNew } from '../front-host'
import type { RowMark } from '../host-marks'
import { HostScope, useHostKey } from '../host-scope'
import { Mark, ShortMark } from './HostMark'
import { OutOfReachMenu } from './OutOfReach'

// home: the conversation kept for it, where it has one.
export type HostAgentEntry = PinnedAgentEntry & { host: HostKey; home: Conversation | null }

// Its fold is kept beside the groups', whatever they are grouped by.
const SECTION_FOLD = 'pinnedAgents'

// The 智能体 section atop the conversation list: each pinned agent a row that opens its home, with
// all that runs as it folded under it. agents: as pinned-agent-items arranged them; current: the
// conversation in front; rows: an agent's rows as the list draws them, nested as in its groups.
export function PinnedAgentSection<Entry extends HostAgentEntry>({ agents, searching, current, now, markOf = () => null, interrupted = () => false, rows }: {
  agents: readonly Entry[]
  searching: boolean
  current: string | null
  now: number
  markOf?: (host: HostKey) => RowMark
  interrupted?: (host: HostKey) => boolean
  rows: (entry: Entry) => ReactNode
}) {
  const foldedIn = useGroupFolds()
  const draft = useWindow((s) => s.section === 'conversations' && s.conversationDraft ? s.draftProfileId : null)
  const [menu, setMenu] = useState<{ entry: Entry; at: MenuPoint } | null>(null)
  if (agents.length === 0) return null
  // A search opens everything, so nothing it found is folded away.
  const hosts = [...new Set(agents.map((entry) => entry.host))]
  const folded = !searching && foldedIn(SECTION_FOLD, hosts)
  const toggle = () => foldGroup(SECTION_FOLD, hosts, !folded)
  const everything = [...agents.flatMap((entry) => entry.items), ...agents.flatMap(({ home }) => home ? [conversationItem(home)] : [])]
  return <section className="conversation-group pinned-agent-section" data-tree="" aria-label={t('AgentProfiles.title')}>
    <h3 className="conversation-group-title">
      <button type="button" className="conversation-group-fold" aria-expanded={!folded} onClick={toggle}>
        <span className="conversation-group-mark"><AgentsIcon /></span>
        <span className="conversation-group-label">{t('AgentProfiles.title')}</span>
        <span className="count">{agents.length}</span>
        {folded && <ConversationGroupActivity items={everything} />}
        <ChevronDownIcon />
      </button>
      <button type="button" className="icon-button conversation-group-new sidebar-add" aria-label={t('AgentProfiles.create')} title={t('AgentProfiles.create')} onClick={() => createAgentProfile(hostForNew())}><PlusIcon /></button>
    </h3>
    {!folded && <ul>
      {agents.map((entry) => <HostScope key={`${entry.host} ${entry.profile.id}`} host={entry.host}>
        <PinnedAgentRow entry={entry} now={now} searching={searching} mark={markOf(entry.host)} interrupted={interrupted(entry.host)}
          active={(current !== null && entry.home?.id === current) || draft === entry.profile.id} menuOpen={menu?.entry.profile.id === entry.profile.id}
          onMenu={(event) => { event.preventDefault(); setMenu({ entry, at: menuPoint(event) }) }}>{rows(entry)}</PinnedAgentRow>
      </HostScope>)}
    </ul>}
    {menu && <HostScope host={menu.entry.host}>{interrupted(menu.entry.host) ? <OutOfReachMenu at={menu.at} onClose={() => setMenu(null)} /> : <PinnedAgentMenu profile={menu.entry.profile} home={menu.entry.home} at={menu.at} onClose={() => setMenu(null)} />}</HostScope>}
  </section>
}

// One pinned agent: its face ringed by how all it has going stands, that in words below its name,
// when anything of its last moved, a dot for what is unread, and what runs as it under it.
function PinnedAgentRow({ entry, now, searching, mark, interrupted, active, menuOpen, onMenu, children }: {
  entry: HostAgentEntry; now: number; searching: boolean; mark: RowMark; interrupted: boolean; active: boolean; menuOpen: boolean
  onMenu: (event: MouseEvent<HTMLElement>) => void; children: ReactNode
}) {
  const host = useHostKey()
  const { profile, items, home } = entry
  const foldedAgents = useHostPreferences((p) => p.foldedPinnedAgents)
  const open = searching || !foldedAgents.includes(profile.id)
  const onToggle = () => setHostPreference(host, 'foldedPinnedAgents', foldedAgents.includes(profile.id) ? foldedAgents.filter((each) => each !== profile.id) : [...foldedAgents, profile.id])
  const summary = useAgentStatus(profile, now)
  // What is booked draws no ring: nothing of its is going on yet.
  const ringed = summary.state === 'awaiting' || summary.state === 'running'
  // How long it has been idle is the row's age.
  const said = summary.state === 'idle' && summary.latest !== null ? t('SquadWorkPanel.idle') : summary.text
  const label = [summary.text, ...(summary.unread ? [t('PinnedAgentSection.unread')] : [])].join(' · ')
  const folds = items.length > 0
  const foldLabel = t('PinnedAgentSection.items', { name: profile.name })
  // Folded as a family is: the arrow after its age, a hidden toggle for the keyboard, its rows
  // stepping in under it with the family's elbows.
  return <li className={folds ? 'pinned-agent conversation-family' : 'pinned-agent'} data-menu-open={menuOpen || undefined}>
    <button type="button" className="task-row conversation-row pinned-agent-row" aria-current={active} title={home && home.title !== profile.name ? `${profile.name} · ${home.title}` : profile.name}
      data-menu-open={menuOpen || undefined} onClick={() => openPinnedAgent(host, profile.id)} onContextMenu={onMenu} data-interrupted={interrupted || undefined}>
      <span className="agent-status-mark" data-glyph={ringed ? summary.state : 'idle'} role="img" aria-label={label} title={label}>
        <AgentAvatar id={profile.id} />
        {ringed && <span className="agent-status-ring" aria-hidden="true" />}
      </span>
      <span className="conversation-row-title"><span className="task-row-title">{profile.name}</span></span>
      <span className="conversation-trailing">
        <span className="conversation-trailing-top">
          <ShortMark mark={mark} interrupted={interrupted} />
          <span className="conversation-age" title={summary.latest !== null ? new Date(summary.latest).toLocaleString(getLanguage()) : undefined}>{summary.latest !== null ? shortTimeAgo(summary.latest, now) : ''}</span>
          {folds && <span className="conversation-family-fold" data-expanded={open || undefined} title={open ? t('ChatVisualization.collapse') : t('ChatVisualization.expand')}
            onClick={(event) => { event.stopPropagation(); event.preventDefault(); onToggle() }}><ChevronDownIcon /></span>}
        </span>
        {summary.unread && <span className="pinned-agent-unread" aria-hidden="true" />}
      </span>
      <span className="task-row-meta"><Mark mark={mark} interrupted={interrupted} /><span className="conversation-live" data-state={summary.state} title={summary.text}>{said}</span></span>
    </button>
    {folds && <button type="button" className="conversation-family-toggle" aria-expanded={open} aria-label={foldLabel} onClick={onToggle} />}
    {open && folds && <ul className="pinned-agent-items" aria-label={foldLabel}>{children}</ul>}
  </li>
}

// As the agent's card offers: talk to it anew, start its home over, edit it, or unpin it.
function PinnedAgentMenu({ profile, home, at, onClose }: { profile: AgentProfile; home: Conversation | null; at: MenuPoint; onClose: () => void }) {
  const host = useHostKey()
  const homes = useAgentHomeSupported()
  const pick = (action: () => void) => () => { onClose(); action() }
  return <ContextMenu at={at} label={t('AgentProfiles.agentActions', { name: profile.name })} onClose={onClose}>
    <MenuItem label={t('AgentProfiles.chat')} icon={<PlusIcon />} onSelect={pick(() => newAgentConversation(host, profile.id))} />
    {homes && home && <MenuItem label={t('AgentHome.reset')} icon={<RefreshIcon />} onSelect={pick(() => void resetAgentHome(host, profile.id))} />}
    <MenuItem label={t('AgentProfiles.details')} icon={<SlidersIcon />} onSelect={pick(() => openAgentProfile(host, profile.id))} />
    <div className="menu-separator" role="separator" />
    <MenuItem label={t('AgentProfiles.unpinFromSidebar')} icon={<PinIcon />} onSelect={pick(() => pinAgent(host, profile.id, false))} />
  </ContextMenu>
}
