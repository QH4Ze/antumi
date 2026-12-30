import { z } from 'zod'
import './squad-org.css'
import { t, tr } from '../i18n'
import { useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { agentMode, forChannels, takesWork, AgentKind, SquadFields, SquadMember, squadTakesMode, type AgentProfile, type Squad } from '@antumi/protocol'
import { openConversationDraft, useCore, useDiscussionPresetsSupported, useReadsByInstruction, useSquadMemberModesSupported, useSquadsSupported, useHostKey, usePerform } from '../core-store'
import { openNewTask, selectSquad, useWindow } from '../window-store'
import { openHostSettings } from '../front-host'
import { TEAM_TOOLS_LINK } from '../settings-links'
import { squadCopySeed } from '../configuration-copy'
import { useHosts } from '../host-scope'
import { useInstalledAgents } from '../installed-agents'
import { agentLabel, reasonText } from '../labels'
import { defaultAddedMember, defaultSquadMembers, readOnlySeat, reorderSquadMembers, resolveSquadRoster, saveSquad, squadFormMode, squadMemberModeLabel, squadReadOnlyIssueText, squadSeatIssues } from '../squads'
import { AgentIcon, AgentsIcon, BoardIcon, CopyIcon, ImageIcon, ArchiveIcon, RevertIcon, PlusIcon, SlidersIcon, SquadIcon, GearIcon } from './icons'
import { SquadBadgePicker } from './SquadBadgePicker'
import { badgeStyle, TeamBadge } from './TeamBadge'
import { defaultBadge, randomBadge, teamBadge } from '../squad-badge'
import { SquadPosterDialog } from './PosterDialog'
import { ProfileAvatar } from './AgentAvatar'
import { AgentsPageHeader } from './AgentsPageHeader'
import { EditorAway, useHostAway, useKeepsInView, useLastReached } from './HostAway'
import { useHostPreferences } from '../host-preferences'
import { agentDefaultModelChoice, resolveEffectiveModelChoice, resolveModel, useProviderCatalogState } from '../agent-models'
import { providerFor } from '../model-provider-choice'
import { AgentRoutePicker } from './AgentRoutePicker'
import { effortLabel } from './ChatOptionsBar'
import { ChatPicker } from './ChatPicker'
import { MemberModePicker } from './MemberModePicker'
import { Segmented } from './SettingsControls'
import { ListSearch } from './ListSearch'
import { matchesListSearch, narrowList, searchNeedle } from '../list-search'
import { withGroupSections } from '../agent-groups'
import { askConfirm } from '../confirm-dialog'
import { coreOf } from '../hosts'
import { askToDiscardSquad, forgetUnsavedSquad, useUnsavedSquad } from '../squad-unsaved'

const LEADER_DUTY = () => t('Squads.leaderDuty')

const SaveIssues = z.array(z.object({ message: z.string(), params: z.object({ reason: z.string().optional() }).optional() }))

function saveIssueText(message: string, reason?: string): string {
  if (reason === 'squad-developer-required') return t('Squads.chooseEditableMember')
  return reason ? reasonText(reason, message) : message
}

// What the first problem of a team's fields says, in words.
export function squadProblemText(problem: { code: string; message: string; path: PropertyKey[]; params?: { reason?: unknown } } | undefined): string {
  if (problem?.code === 'too_small') {
    if (problem.path.length === 1 && problem.path[0] === 'name') return t('Squads.nameRequired')
    if (problem.path.length === 1 && problem.path[0] === 'members') return t('Squads.needTwoMembers')
    if (problem.path.length === 3 && problem.path[0] === 'members' && problem.path[2] === 'name') return t('Squads.memberNameRequired')
  }
  const reason: unknown = problem?.code === 'custom' ? problem.params?.reason : undefined
  return saveIssueText(problem?.message ?? t('Squads.checkSquadConfiguration'), typeof reason === 'string' ? reason : undefined)
}

function showSaveError(message: string) {
  let detail = message
  try {
    // Older backends send the validation issues as JSON in the RPC error message.
    const parsed = SaveIssues.safeParse(JSON.parse(message))
    if (parsed.success) {
      const issue = parsed.data[0]
      detail = issue ? saveIssueText(issue.message, issue.params?.reason) : t('Squads.checkSquadConfiguration')
    }
  } catch {
    // Transport and application errors already have a text message.
  }
  void askConfirm({ title: t('Squads.saveFailed'), message: detail, confirm: t('Updates.gotIt'), cancel: false })
}

// The squads live on a page of their own, opened from here like the routines; the sidebar keeps
// no list of them.
export function SquadsEntry() {
  const features = useHosts((state) => state.rpc?.features)
  const has = (feature: string) => features.some(({ value }) => value?.includes(feature))
  const supported = has('squads')
  const profilesSupported = has('agent-profiles')
  const presetsSupported = has('discussion-presets')
  const open = useWindow((state) => state.section === 'squads' && !state.marketOpen && !state.routinesOpen && !state.overviewOpen && !state.worktreesOpen)
  if (!supported && !profilesSupported && !presetsSupported) return null
  const hubTitle = profilesSupported || presetsSupported
  return (
    <button
      type="button"
      className="inbox-entry sidebar-squads"
      aria-current={open}
      aria-label={t(hubTitle ? 'AgentProfiles.title' : 'ChatPlan.squad')}
      title={t(hubTitle ? 'AgentProfiles.title' : 'ChatPlan.squad')}
      onClick={() => {
        selectSquad(null)
        if (profilesSupported) useWindow.setState({ agentProfilesTab: 'profiles' })
        else if (presetsSupported) useWindow.setState({ agentProfilesTab: 'discussions' })
      }}
    >
      {hubTitle ? <AgentsIcon /> : <SquadIcon />}
      <span className="sidebar-navigation-label">{t(hubTitle ? 'AgentProfiles.title' : 'ChatPlan.squad')}</span>
    </button>
  )
}

const leaderOf = (squad: Pick<Squad, 'members' | 'leaderId'>) => squad.members.find((member) => member.id === squad.leaderId) ?? null

function capabilityText(member: SquadMember, leader: boolean): string {
  if (leader) return t('SquadWorkPanel.leader')
  return member.capability === 'develop' ? t('Squads.developmentTesting') : t('Squads.readOnlyAnalysis')
}

// What a member runs on, in a line: the agent, its model (or the agent's default) and effort.
function engineText(member: SquadMember): string {
  return [agentLabel(member.agent), member.model ?? t('ChatPicker.defaultModel'), member.effort ? effortLabel(member.effort) : null].filter(Boolean).join(' · ')
}

type Tab = 'active' | 'archived'

function SquadList() {
  const squads = useCore((state) => state.squads)
  const all = Object.values(squads).sort((a, b) => b.updatedAt - a.updatedAt)
  const archived = all.filter((squad) => squad.archivedAt !== null)
  const [tab, setTab] = useState<Tab>('active')
  const tabsId = useId()
  const [query, setQuery] = useState('')
  const profiles = useCore((state) => state.agentProfiles)
  const needle = searchNeedle(query)
  const searching = needle !== ''
  const inTab = narrowList(all, tab, '')
  const shown = searching ? inTab.filter((squad) => matchesListSearch(squad, needle) ||
    squad.members.some((member) => member.name.toLowerCase().includes(needle) ||
      (member.profileId && profiles[member.profileId]?.name.toLowerCase().includes(needle)))) : inTab
  return (
    <section className="squads-section" aria-label={t('Squads.developmentSquads')}>
      <div className="squads-tabs">
        <span id={tabsId} className="visually-hidden">{t('RoutinesSection.show')}</span>
        <Segmented labelId={tabsId} value={tab} options={[{ value: 'active', label: t('Squads.inUse', { value1: all.length - archived.length }) }, { value: 'archived', label: t('Squads.archived', { value1: archived.length }) }]} onChange={setTab} />
        <ListSearch label={t('Squads.search')} hint={t('Squads.searchHint')} value={query} onChange={setQuery} />
      </div>
      {searching && shown.length === 0 ? <p className="worktrees-empty muted">{t('Squads.noSearchMatches', { query: query.trim() })}</p> : tab === 'archived' && shown.length === 0 ? <p className="worktrees-empty muted">{t('Squads.noArchivedSquads')}</p> : (
        <ul className="squad-cards squad-org-list">
          {shown.map((squad) => <SquadCard key={squad.id} squad={squad} />)}
          {tab === 'active' && !searching && shown.length === 0 && (
            <li>
              <button type="button" className="squad-card squad-card-new" onClick={() => selectSquad(null, true)}>{tr('Squads.newSquad', { value1: <span className="squad-card-plus"><PlusIcon /></span>, value2: <span className="squad-card-new-hint">{t('Squads.preFillLeaderDeveloperReviewerRoles')}</span> })}</button>
            </li>
          )}
        </ul>
      )}
    </section>
  )
}

// The most members drawn under the leader; the rest are counted, the card stays one size.
const ORG_SEATS = 4
// Seats a chart row held when a team had at most eight; more wrap under one bar instead of squeezing.
const CHART_ROW_SEATS = 7

function OrgSeat({ member, lead }: { member: SquadMember; lead?: boolean }) {
  const leaderLabel = t('SquadWorkPanel.leader')
  return (
    <span className="squad-org-seat" data-lead={lead || undefined} title={`${member.name} · ${engineText(member)}`}>
      <span className="squad-org-face">{member.profileId ? <ProfileAvatar profile={{ id: member.profileId, agent: member.agent }} /> : <AgentIcon agent={member.agent} />}</span>
      {lead ? <span className="squad-lead-info">
        <span className="squad-org-name"><span className="squad-lead-tag">{leaderLabel}</span>{member.name === leaderLabel ? agentLabel(member.agent) : member.name}</span>
        <small>{t('Squads.leadSummary')}</small>
      </span> : <span className="squad-org-name">{member.name}</span>}
    </span>
  )
}

// A squad at a glance: its name, what it is for, and who is in it as a small chart: the leader on
// top, the members under it.
function SquadCard({ squad }: { squad: Squad }) {
  const profiles = useCore((state) => state.agentProfiles)
  const resolved = { ...squad, members: resolveSquadRoster(squad, profiles) }
  const leader = leaderOf(resolved)
  const others = resolved.members.filter((member) => member !== leader)
  const shownOthers = others.length > ORG_SEATS ? others.slice(0, ORG_SEATS - 1) : others
  const unsupported = squadSeatIssues(resolved, useReadsByInstruction()).length > 0
  const host = useHostKey()
  const away = useHostAway()
  const archived = squad.archivedAt !== null
  const developers = others.filter((member) => member.capability === 'develop').length
  const readers = others.length - developers
  const badge = teamBadge(squad)
  return (
    <li>
      <article className="squad-card squad-team-card" style={badgeStyle(badge.color)} data-archived={archived || undefined}>
        <button type="button" className="squad-team-body" onClick={() => selectSquad(squad.id)}>
          <span className="squad-team-cap">
            <span className="squad-card-top">
              <TeamBadge badge={badge} />
              <strong className="squad-card-name" title={squad.name}>{squad.name}</strong>
              <span className="squad-team-total">{t('Squads.totalPeople', { count: resolved.members.length })}</span>
            </span>
            <span className="squad-card-description" data-empty={!squad.description || undefined}>{squad.description || t('Squads.noDescription')}</span>
            {archived && <span className="squad-tag">{t('ConversationList.archived')}</span>}
            {unsupported && <span className="squad-tag" data-kind="error">{t('Squads.readOnlyUnsupportedTag')}</span>}
          </span>
          <span className="squad-org">
            {leader && <OrgSeat member={leader} lead />}
            {leader && shownOthers.length > 0 && <span className="squad-org-stem" aria-hidden="true" />}
            <span className="squad-org-row">
              {shownOthers.map((member) => <OrgSeat key={member.id} member={member} />)}
              {others.length > shownOthers.length && <span className="squad-org-seat" title={others.slice(shownOthers.length).map((member) => member.name).join(t('labels.listSeparator'))}><span className="squad-org-face squad-org-more">+{others.length - shownOthers.length}</span><span className="squad-org-name">{t('Squads.moreMembers')}</span></span>}
            </span>
          </span>
          <span className="squad-team-stats">
            {[t('Squads.oneLeader'), t('Squads.developers', { developers }), t('Squads.readOnly', { readers })].join(' · ')}
          </span>
        </button>
        <footer className="squad-team-actions">
          {!archived && <button type="button" disabled={!!away || unsupported}
            onClick={() => openNewTask(host, { title: '', repos: [], agent: null, squadId: squad.id })}>
            <BoardIcon />{t('SettingsPage.newTask')}
          </button>}
          <button type="button" className="squad-team-open" onClick={() => selectSquad(squad.id)}>
            <SlidersIcon />{t('Squads.details')}
          </button>
        </footer>
      </article>
    </li>
  )
}

function SquadActions({ squad, onCopy, locked = false, unsupported = false }: { squad: Squad; onCopy: () => void; locked?: boolean; unsupported?: boolean }) {
  const away = useHostAway() !== null
  const archiveLabel = squad.archivedAt !== null ? t('Squads.restoreSquad') : t('Squads.archiveSquad')
  const host = useHostKey()
  const perform = usePerform()
  const [busy, setBusy] = useState(false)
  const [poster, setPoster] = useState(false)
  const archived = squad.archivedAt !== null
  const archive = async () => {
    setBusy(true)
    const changed = await perform((rpc) => rpc.call('squads.archive', { id: squad.id, archived: !archived }))
    if (changed) coreOf(host).setState((state) => ({ squads: { ...state.squads, [changed.id]: changed } }))
    setBusy(false)
  }
  return (
    <div className="squad-header-actions">
      {archived && <span className="squad-tag">{t('ConversationList.archived')}</span>}
      {!archived && <button type="button" className="button primary" disabled={busy || locked || away || unsupported}
        onClick={() => openNewTask(host, { title: '', repos: [], agent: null, squadId: squad.id })}>
        <BoardIcon />{t('SettingsPage.newTask')}
      </button>}
      <button type="button" className="tool-button" disabled={busy || locked} aria-label={t('CopyButton.copy')} data-tooltip={t('CopyButton.copy')} onClick={onCopy}><CopyIcon /></button>
      <button type="button" className="tool-button" disabled={busy || locked} aria-label={t('Poster.make')} data-tooltip={t('Poster.make')} onClick={() => setPoster(true)}><ImageIcon /></button>
      <button type="button" className="tool-button" disabled={busy || locked || away} aria-label={archiveLabel} data-tooltip={archiveLabel} onClick={() => void archive()}>{archived ? <RevertIcon /> : <ArchiveIcon />}</button>
      {poster && <SquadPosterDialog squad={squad} onClose={() => setPoster(false)} />}
    </div>
  )
}

// The chart as the editor draws it; a seat's engine and duties are its tooltip.
function ArchivedSquad({ squad }: { squad: Squad }) {
  const profiles = useCore((state) => state.agentProfiles)
  const resolved = { ...squad, members: resolveSquadRoster(squad, profiles) }
  const leader = leaderOf(resolved)
  const others = resolved.members.filter((member) => member !== leader)
  const issues = squadSeatIssues(resolved, useReadsByInstruction())
  const readOnlyIssue = issues[0]
  const seat = (member: SquadMember, lead?: boolean) => <ChartSeat key={member.id} member={member} lead={lead} selected={false} flagged={issues.some((issue) => issue.memberId === member.id)} />
  return (
    <div className="squad-page-body">
      {readOnlyIssue && <p className="modal-error" role="alert">{squadReadOnlyIssueText(readOnlyIssue)}</p>}
      <section className="squad-block" aria-label={t('Squads.teamMembers')}>
        <h3>{t('Squads.teamMembers')} <span className="muted">{resolved.members.length}</span></h3>
        <p className="muted squad-block-hint">{LEADER_DUTY()} {t('Squads.whoRunsAtOnce')}</p>
        <div className="squad-org squad-chart">
          {leader && seat(leader, true)}
          {leader && others.length > 0 && <span className="squad-org-stem" aria-hidden="true" />}
          <div className="squad-org-row" data-wrap={others.length > CHART_ROW_SEATS || undefined}>{others.map((member) => seat(member))}</div>
        </div>
      </section>
      <section className="squad-block" aria-label={t('Squads.instructionsForTheLeader')}>
        <h3>{t('Squads.instructionsForTheLeader')}</h3>
        {squad.instructions ? <p className="squad-instructions">{squad.instructions}</p> : <p className="muted squad-block-hint">{t('Squads.noneTheLeaderAssignsWorkBasedOnThe')}</p>}
      </section>
      <p className="muted squad-footnote">{t('Squads.runningTasksKeepTheirStartupConfigurationChangesHere')}</p>
    </div>
  )
}

// The settings of the member picked in the chart.
function MemberEditor({ member, leader, agents, disabled, onChange, onLead, onRemove }: {
  member: SquadMember; leader: boolean; agents: readonly AgentKind[]; disabled: boolean
  onChange(member: SquadMember): void; onLead(): void; onRemove(): void
}) {
  const profiles = useCore((state) => state.agentProfiles)
  const groups = useCore((state) => state.agentGroups)
  const agentDefaultModels = useCore((state) => state.chatSettings?.agentDefaultModels)
  const providersSupported = useCore((state) => state.rpc?.features.includes('provider-selection-v2') ?? false)
  const profile = member.profileId ? profiles[member.profileId] : null
  const effectiveAgent = profile ? profile.agent : member.agent
  const effectiveModel = profile ? profile.model : member.model
  const effectiveEffort = profile ? profile.effort : member.effort
  const modelProvider = profile ? profile.modelProvider : member.modelProvider ?? null
  const { catalog, refreshing, refreshFailed, refresh } = useProviderCatalogState(effectiveAgent, modelProvider, true)
  const provider = useCore((state) => providerFor(state.modelProviders, modelProvider, effectiveAgent))
  const modesSupported = useLastReached(useSquadMemberModesSupported())
  const byInstruction = useLastReached(useReadsByInstruction())
  const coordinatorLeads = useLastReached(useCore((state) => state.rpc?.features.includes('squad-coordinator-lead') ?? false))
  const takesSeat = (item: AgentProfile) => takesWork(item) || (leader && coordinatorLeads)
  const supportsReadOnly = readOnlySeat(effectiveAgent, byInstruction)
  const readOnlyUnsupported = !leader && member.capability === 'readOnly' && !supportsReadOnly
  const referenceIssue = !member.profileId ? null : !profile || forChannels(profile) ? 'Squads.unavailableMemberProfile'
    : profile.archivedAt !== null ? 'Squads.archivedMemberProfile'
    : !takesSeat(profile) ? leader ? 'Squads.coordinatorLeaderProfile' : 'Squads.coordinatorMemberProfile'
    : readOnlyUnsupported || (member.capability === 'develop' && profile.capability !== 'develop') ? 'Squads.conflictingMemberProfile' : null
  const referenceName = profile?.name ?? member.profileId ?? ''
  const profileOptions = Object.values(profiles).filter((item) => item.archivedAt === null && !forChannels(item) && takesSeat(item)
    && (item.id === member.profileId ? !referenceIssue : leader || (item.capability === 'readOnly' ? readOnlySeat(item.agent, byInstruction) : true)))
  return (
    <section className="squad-seat-detail" aria-label={member.name || t('Squads.untitled')}>
      <div className="squad-seat-detail-head">
        <span className="squad-member-icon">{profile ? <ProfileAvatar profile={profile} /> : <AgentIcon agent={effectiveAgent} />}</span>
        <span className="squad-member-main">
          <span className="squad-member-title">
            <strong>{member.name || t('Squads.untitled')}</strong>
            <span className="squad-tag" data-kind={leader ? 'leader' : member.capability}>{capabilityText(member, leader)}</span>
            {readOnlyUnsupported && <span className="squad-tag" data-kind="error">{t('Squads.readOnlyUnsupportedTag')}</span>}
            <span className="muted squad-member-engine">{engineText({ ...member, agent: effectiveAgent, model: effectiveModel, effort: effectiveEffort })}</span>
          </span>
          {referenceIssue && <span className="squad-member-role squad-member-reference-issue">{t(referenceIssue, { name: referenceName })}</span>}
        </span>
        {!leader && (
          <span className="squad-member-actions">
            <button type="button" className="link-button" disabled={disabled} onClick={onLead}>{t('Squads.makeLeader')}</button>
            <button type="button" className="link-button" disabled={disabled} onClick={onRemove}>{t('ChatQuoteCards.remove')}</button>
          </span>
        )}
      </div>
        <fieldset className="squad-seat-fields" disabled={disabled}>
          <label className="squad-field">{t('AgentProfiles.role')}
            <ChatPicker label={t('AgentProfiles.role')} value={member.profileId ?? ''} placeholder={t('AgentProfiles.customMember')} size="field" placement="below"
              search={profileOptions.length > 1 ? { label: t('ChatPicker.searchAgents'), empty: t('ChatPicker.noMatchingAgents') } : undefined}
              options={[{ value: '', label: t('AgentProfiles.customMember'), icon: <SlidersIcon /> },
                ...(referenceIssue && member.profileId ? [{ value: member.profileId, label: referenceName, disabled: true, icon: <ProfileAvatar profile={{ id: member.profileId, agent: effectiveAgent }} /> }] : []),
                ...withGroupSections(profileOptions, (item) => item.groupId, groups, t('AgentGroups.ungrouped')).map((item) => ({ value: item.id, label: item.name, description: item.description, section: item.section, icon: <ProfileAvatar profile={item} /> }))]}
              onChange={(id) => {
                const picked = profiles[id]
                onChange(picked ? { ...member, profileId: id, name: picked.name, agent: picked.agent, model: picked.model, effort: picked.effort, modelProvider: picked.modelProvider, capability: picked.capability } : { ...member, profileId: null, profile: undefined, agent: effectiveAgent, model: effectiveModel, effort: effectiveEffort, modelProvider })
              }} />
          </label>
          <div className="squad-member-options">
            <label className="squad-field">{tr('Squads.name', { value1: <input className="input" value={member.name} maxLength={60} required onChange={(event) => onChange({ ...member, name: event.target.value })} /> })}</label>
            <div className="squad-field squad-field-route">{t('AgentProfiles.engineRoute')}
              <AgentRoutePicker agent={effectiveAgent} agents={agents}
                onAgent={(agent) => { if (agent !== member.agent) onChange({ ...member, agent, model: null, effort: null, modelProvider: null }) }}
                catalog={catalog} choice={{ model: effectiveModel ?? undefined, effort: effectiveEffort ?? undefined }} defaultSelection={agentDefaultModelChoice(effectiveAgent, modelProvider, agentDefaultModels, catalog)} size="field" disabled={Boolean(profile) || disabled}
                modelProvider={modelProvider} providerLocked={Boolean(profile)}
                onProvider={providersSupported ? (value) => onChange({ ...member, modelProvider: value, model: null, effort: null }) : undefined}
                onRefresh={profile || disabled ? undefined : refresh} refreshing={refreshing} refreshFailed={refreshFailed}
                onChange={(next) => onChange({ ...member, model: next.model ?? null, effort: next.effort ?? null })} /></div>
            {!leader && <div className="squad-field">{tr('Squads.capability', { value1: <ChatPicker label={t('Squads.capability_1905')} disabled={Boolean(profile && profile.capability !== 'develop')} value={member.capability} placeholder={t('Squads.readOnlyAnalysisReview')} size="field" placement="below"
                options={[
                  { value: 'readOnly', label: t('Squads.readOnlyAnalysisReview'), disabled: !supportsReadOnly && member.capability === 'develop',
                    description: supportsReadOnly ? t('Squads.readAnalyzeAndReviewCodeWithoutEditingMultiple') : t('Squads.capabilityReadOnlyUnsupported', { agent: agentLabel(effectiveAgent) }) },
                  { value: 'develop', label: t('Squads.developmentTesting'), description: t('Squads.editCodeAndRunTestsSequentiallyWithOther') }
                ]}
                onChange={(value) => onChange({ ...member, capability: value === 'develop' ? 'develop' : 'readOnly' })} /> })}</div>}
            {/* A developer's own; its pick goes back to the agent's default where a new agent lacks it. */}
            {modesSupported && !leader && member.capability === 'develop' && <div className="squad-field">{tr('Squads.permissionMode', { value1: <MemberModePicker
                agent={effectiveAgent} model={resolveModel(catalog, resolveEffectiveModelChoice({ model: effectiveModel ?? undefined }, agentDefaultModelChoice(effectiveAgent, modelProvider, agentDefaultModels, catalog))).model} onProvider={Boolean(provider)} loading={catalog === undefined}
                value={member.permissionMode ?? undefined} size="field" placement="below" disabled={disabled}
                offer={(modes) => modes.filter((mode) => squadTakesMode(mode, true))}
                settle={(offered) => squadFormMode({ ...member, agent: effectiveAgent, profile: profile ?? undefined }, offered)}
                held={profile && agentMode(profile) ? (mode) => t('Squads.followsAgent', { mode: squadMemberModeLabel(effectiveAgent, mode) }) : null}
                onChange={(permissionMode) => onChange({ ...member, permissionMode })} /> })}</div>}
          </div>
          {readOnlyUnsupported && <p className="modal-error" role="alert">{t('Squads.capabilityReadOnlyUnsupported', { agent: agentLabel(effectiveAgent) })}</p>}
          <label className="squad-field">{tr('Squads.roleDescription', { value1: <textarea className="input" value={member.role} maxLength={2000} rows={5} placeholder={t('Squads.responsibilitiesExpertiseAndDeliveryRequirements')} onChange={(event) => onChange({ ...member, role: event.target.value })} /> })}</label>
        </fieldset>
    </section>
  )
}

// How a seat is dragged onto another to reorder the row; absent, the seat is a fixed one.
type SeatDrag = {
  dragging: boolean
  // Which side of the hovered seat the dragged one lands on: dropped at its index, so the mark is on
  // the left when moving up and the right when moving down.
  dropTarget: 'before' | 'after' | null
  movable: boolean
  onDragStart(id: string, event: DragEvent<HTMLButtonElement>): void
  onDragOver(id: string, event: DragEvent<HTMLElement>): void
  onDragLeave(event: DragEvent<HTMLElement>): void
  onDrop(id: string, event: DragEvent<HTMLElement>): void
  onDragEnd(): void
  onNudge(id: string, delta: -1 | 1): void
}

// A place on the chart: pick it to edit that member below, or just look at it when nothing is to pick.
function ChartSeat({ member, lead, selected, flagged, onSelect, drag }: { member: SquadMember; lead?: boolean; selected: boolean; flagged: boolean; onSelect?: () => void; drag?: SeatDrag }) {
  const title = [[`${member.name} · ${engineText(member)}`, member.role].filter(Boolean).join('\n'), drag?.movable ? t('Squads.dragToReorder') : null].filter(Boolean).join('\n')
  const nudge = drag?.movable ? (delta: -1 | 1) => drag.onNudge(member.id, delta) : undefined
  const content = (
    <>
      <span className="squad-org-face">{member.profileId ? <ProfileAvatar profile={{ id: member.profileId, agent: member.agent }} /> : <AgentIcon agent={member.agent} />}</span>
      <span className="squad-org-name">{member.name || t('Squads.untitled')}</span>
      <span className="squad-tag" data-kind={lead ? 'leader' : member.capability}>{capabilityText(member, !!lead)}</span>
      {flagged && <span className="squad-tag" data-kind="error">{t('Squads.readOnlyUnsupportedTag')}</span>}
    </>
  )
  return (
    <span
      className="squad-org-slot"
      data-dragging={drag?.dragging || undefined}
      data-drop-target={drag?.dropTarget ?? undefined}
      onDragOver={drag ? (event) => drag.onDragOver(member.id, event) : undefined}
      onDragLeave={drag?.onDragLeave}
      onDrop={drag ? (event) => drag.onDrop(member.id, event) : undefined}
    >
      {onSelect
        ? <button type="button" title={title} className="squad-org-seat squad-chart-seat" data-lead={lead || undefined} data-selected={selected || undefined} data-flagged={flagged || undefined} data-seat-id={member.id} aria-pressed={selected} aria-keyshortcuts={nudge ? 'ArrowLeft ArrowRight' : undefined} draggable={drag?.movable || undefined}
            onDragStart={drag ? (event) => drag.onDragStart(member.id, event) : undefined}
            onDragEnd={drag ? drag.onDragEnd : undefined}
            onKeyDown={nudge ? (event) => {
              const delta = event.key === 'ArrowLeft' ? -1 as const : event.key === 'ArrowRight' ? 1 as const : 0
              if (delta === 0) return
              event.preventDefault()
              nudge(delta)
            } : undefined}
            onClick={onSelect}>{content}</button>
        : <span title={title} className="squad-org-seat squad-chart-seat" data-lead={lead || undefined} data-flagged={flagged || undefined}>{content}</span>}
    </span>
  )
}

type SquadEditorProps =
  | { squad: Squad; onCopy: () => void; seed?: never; onDone?: never }
  | { squad: null; seed?: SquadFields; onDone: (saved: boolean) => void; onCopy?: never }

function SquadEditor({ squad, seed, onCopy, onDone }: SquadEditorProps) {
  const host = useHostKey()
  const away = useHostAway() !== null
  useKeepsInView()
  const installed = useLastReached(useInstalledAgents())
  const defaultProvider = (agent: AgentKind) => useHostPreferences.of(host).getState().defaultProviders[agent] ?? null
  const profiles = useCore((state) => state.agentProfiles)
  // Opened again with what could not be saved.
  const unsaved = useUnsavedSquad()
  const [kept] = useState(() => unsaved?.squadId === (squad?.id ?? null) ? unsaved : null)
  const baseline = kept?.fields ?? squad ?? seed
  const crests = useLastReached(useCore((state) => state.rpc?.features.includes('squad-crests') ?? false))
  const [initialBadge] = useState(() => squad ? defaultBadge(squad.id) : baseline?.badge ?? randomBadge(undefined, crests))
  const [badge, setBadge] = useState(baseline?.badge ?? initialBadge)
  const [name, setName] = useState(baseline?.name ?? '')
  const [description, setDescription] = useState(baseline?.description ?? '')
  const [instructions, setInstructions] = useState(baseline?.instructions ?? '')
  const [members, setMembers] = useState<SquadMember[]>(() => kept?.fields.members ?? squad?.members ?? seed?.members.map((member) => SquadMember.parse(member)) ?? defaultSquadMembers(installed, defaultProvider, {
    leader: t('SquadWorkPanel.leader'), leaderRole: t('Squads.breakDownWorkCoordinateDevelopmentAndReviewSummarize'),
    developer: t('Squads.development'), developerRole: t('Squads.implementFeaturesAndRunRelevantChecksAndTests'),
    reviewer: t('ConversationChat.review'), reviewerRole: t('Squads.reviewCorrectnessEdgeCasesAndCodeQualityReport')
  }))
  const [leaderId, setLeaderId] = useState(baseline?.leaderId ?? members[0]!.id)
  const formId = useId()
  const form = useRef<HTMLFormElement>(null)
  const saving = useRef(false)
  const [opened, setOpened] = useState(leaderId)
  const [busy, setBusy] = useState(false)
  const leader = members.find((member) => member.id === leaderId) ?? null
  const others = members.filter((member) => member.id !== leaderId)
  const byInstruction = useLastReached(useReadsByInstruction())
  const seatIssues = squadSeatIssues({ members: resolveSquadRoster({ members, leaderId }, profiles), leaderId }, byInstruction)
  const readOnlyIssue = seatIssues[0] ?? null
  const change = (next: SquadMember) => setMembers(members.map((each) => each.id === next.id ? next : each))
  const editor = (member: SquadMember) => (
    <MemberEditor key={member.id} member={member} leader={member.id === leaderId} agents={installed} disabled={busy} onChange={change}
      onLead={() => setLeaderId(member.id)}
      onRemove={() => { setMembers(members.filter((each) => each.id !== member.id)); setOpened(leaderId) }} />
  )
  const add = () => {
    const member = defaultAddedMember(installed, defaultProvider, t('Squads.member', { value1: members.length }))
    setMembers([...members, member])
    setOpened(member.id)
  }
  // The row reorders by dragging a seat onto another, or with ←/→ on a picked seat; the leader keeps
  // its place at the top.
  const [seatDrag, setSeatDrag] = useState<{ from: string; over: string | null } | null>(null)
  const chart = useRef<HTMLDivElement>(null)
  const refocusSeat = useRef<string | null>(null)
  // A keyboard move re-parents the seat's node, which drops focus; put it back on the moved seat.
  useLayoutEffect(() => {
    if (!refocusSeat.current) return
    chart.current?.querySelector<HTMLButtonElement>(`[data-seat-id="${CSS.escape(refocusSeat.current)}"]`)?.focus()
    refocusSeat.current = null
  }, [members])
  const moveMember = (fromId: string, toId: string) => {
    const next = reorderSquadMembers(members, leaderId, fromId, toId)
    if (next) setMembers(next)
  }
  const startSeatDrag = (id: string, event: DragEvent<HTMLButtonElement>) => {
    event.dataTransfer.effectAllowed = 'move'
    // Firefox starts no drag unless the transfer carries something.
    event.dataTransfer.setData('text/plain', id)
    setSeatDrag({ from: id, over: null })
  }
  const overSeat = (id: string, event: DragEvent<HTMLElement>) => {
    if (!seatDrag || seatDrag.from === id) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (seatDrag.over !== id) setSeatDrag({ ...seatDrag, over: id })
  }
  const leaveSeat = (event: DragEvent<HTMLElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
    setSeatDrag((current) => current && current.over !== null ? { ...current, over: null } : current)
  }
  const dropSeat = (id: string, event: DragEvent<HTMLElement>) => {
    event.preventDefault()
    if (seatDrag) moveMember(seatDrag.from, id)
    setSeatDrag(null)
  }
  const nudgeSeat = (id: string, delta: -1 | 1) => {
    const from = others.findIndex((member) => member.id === id)
    const beside = others[from + delta]
    if (!beside) return
    refocusSeat.current = id
    moveMember(id, beside.id)
  }
  const seatDragOf = (member: SquadMember): SeatDrag | undefined => {
    if (busy || others.length < 2) return undefined
    const from = others.findIndex((each) => each.id === seatDrag?.from)
    return {
      dragging: seatDrag?.from === member.id,
      dropTarget: seatDrag && seatDrag.over === member.id ? (others.findIndex((each) => each.id === member.id) > from ? 'after' : 'before') : null,
      movable: !busy,
      onDragStart: startSeatDrag,
      onDragOver: overSeat,
      onDragLeave: leaveSeat,
      onDrop: dropSeat,
      onDragEnd: () => setSeatDrag(null),
      onNudge: nudgeSeat
    }
  }
  // A team that exists saves itself a moment after each change, so there is no button to miss; a new
  // one is created on purpose.
  const autosave = squad !== null
  const [status, setStatus] = useState<{ state: 'saved' | 'saving' } | { state: 'error'; message: string }>({ state: 'saved' })
  const latest = useRef({ name, description, instructions, members, leaderId, badge })
  latest.current = { name, description, instructions, members, leaderId, badge }
  const lastSaved = useRef(kept?.saved ?? JSON.stringify(latest.current))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const changed = () => JSON.stringify(latest.current) !== lastSaved.current
  const settleSaved = () => setStatus((current) => current.state === 'saved' ? current : { state: 'saved' })
  const persist = async (): Promise<boolean> => {
    if (!squad || !changed()) {
      if (squad && !saving.current) settleSaved()
      return true
    }
    if (away) return false
    if (saving.current) return false
    const next = latest.current
    const issue = squadSeatIssues({ members: resolveSquadRoster(next, profiles), leaderId: next.leaderId }, byInstruction)[0]
    if (issue) { setStatus({ state: 'error', message: squadReadOnlyIssueText(issue) }); return false }
    const parsed = SquadFields.safeParse(next)
    if (!parsed.success) {
      setStatus({ state: 'error', message: squadProblemText(parsed.error.issues[0]) })
      return false
    }
    saving.current = true
    setStatus({ state: 'saving' })
    const failure: { message: string | null } = { message: null }
    const saved = await saveSquad(host, parsed.data, squad.id, () => false, (message) => { failure.message = message })
    saving.current = false
    if (!saved) {
      // A connection lost on the way does not tell whether it was saved, so nothing counts as saved
      // until a save goes through: what was typed since, even the old name again, is sent.
      lastSaved.current = ''
      if (JSON.stringify(latest.current) !== JSON.stringify(next)) return persistRef.current()
      setStatus({ state: 'error', message: failure.message ?? t('Squads.checkSquadConfiguration') })
      return false
    }
    lastSaved.current = JSON.stringify(next)
    if (changed()) return persistRef.current()
    setStatus({ state: 'saved' })
    return true
  }
  const persistRef = useRef(persist)
  persistRef.current = persist
  useEffect(() => {
    if (!autosave) return
    clearTimeout(timer.current)
    if (!changed()) {
      if (!saving.current) settleSaved()
      return
    }
    // What was typed while its computer was away is saved once it is back.
    if (away) return
    setStatus({ state: 'saving' })
    timer.current = setTimeout(() => void persistRef.current(), 600)
  }, [name, description, instructions, members, leaderId, badge, away])
  // Leaving the page keeps what was typed last; with its computer out of reach that takes asking.
  const leaving = useRef(() => {})
  leaving.current = () => {
    forgetUnsavedSquad()
    if (away && changed()) void askToDiscardSquad({ host, squadId: squad?.id ?? null, fields: latest.current, saved: lastSaved.current })
  }
  const open = useRef(false)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
      clearTimeout(timer.current)
      void persistRef.current()
      // Once it is certain that it is gone, and not only mounted anew as StrictMode does.
      setTimeout(() => { if (!open.current) leaving.current() })
    }
  }, [])
  const save = async () => {
    if (away || saving.current) return
    if (readOnlyIssue) {
      setOpened(readOnlyIssue.memberId)
      showSaveError(squadReadOnlyIssueText(readOnlyIssue))
      return
    }
    const parsed = SquadFields.safeParse({ name, description, instructions, members, leaderId, badge })
    if (!parsed.success) {
      const first = parsed.error.issues[0]
      const member = first?.path[0] === 'members' && typeof first.path[1] === 'number' ? members[first.path[1]] : undefined
      if (member) setOpened(member.id)
      showSaveError(squadProblemText(first))
      return
    }
    saving.current = true
    setBusy(true)
    const saved = await saveSquad(host, parsed.data, squad?.id, () => form.current !== null, (message) => {
      if (form.current) showSaveError(message)
    })
    saving.current = false
    if (!form.current) return
    setBusy(false)
    if (saved) onDone?.(true)
  }
  const picked = members.find((member) => member.id === opened)
  const nameField = <input aria-label={t('Squads.squadName', { value1: '' })} className="squad-inline" form={formId} disabled={busy} autoFocus={!squad} value={name} maxLength={200} required placeholder={t('Squads.forExampleWebsiteTeam')} onChange={(event) => setName(event.target.value)} />
  const descriptionField = <input aria-label={t('Squads.shortDescription', { value1: '' })} className="squad-inline" form={formId} disabled={busy} value={description} maxLength={2000} placeholder={t('Squads.whatThisSquadDoesShownInTheSquad')} onChange={(event) => setDescription(event.target.value)} />
  return (
    <div className="squad-detail" aria-label={squad ? undefined : t('Squads.newDevelopmentSquad')} role="group">
      <AgentsPageHeader mark={<SquadBadgePicker crests={crests} badge={badge} initial={initialBadge} disabled={busy} onChange={setBadge} />}
        title={nameField} description={descriptionField} hosted="named" closeDisabled={busy}
        back={squad ? { label: t('Squads.backToSquadList'), onClick: () => selectSquad(null) }
          : { label: t('ChatCommandSettings.cancel'), disabled: busy, onClick: () => onDone(false) }}
        actions={squad
          ? <SquadActions squad={squad} onCopy={onCopy} locked={changed() || status.state === 'saving'} unsupported={!!readOnlyIssue} />
          : <button className="button primary" type="submit" form={formId} disabled={busy || away || Boolean(readOnlyIssue)}>{busy ? t('SourceSettingsSection.saving') : t('Squads.createSquad')}</button>} />
      <form id={formId} ref={form} className="squad-page-body squad-editor-form" onSubmit={(event) => { event.preventDefault(); void (autosave ? persistRef.current() : save()) }}>
        <EditorAway />
        {autosave && !(away && changed()) && (
          <p className="squad-save-status" role="status" data-error={status.state === 'error' || undefined}>
            {status.state === 'error' ? t('Squads.notSaved', { message: status.message }) : status.state === 'saving' ? t('SourceSettingsSection.saving') : t('Squads.autosaved')}
          </p>
        )}
        <div className="squad-layout">
          <section className="squad-block" aria-label={t('Squads.teamMembers')}>
            <h3>{t('Squads.teamMembers')} <span className="muted">{members.length}</span></h3>
            <p className="muted squad-block-hint">{LEADER_DUTY()} {t('Squads.whoRunsAtOnce')}</p>
            <div ref={chart} className="squad-org squad-chart">
              {leader && <ChartSeat member={leader} lead selected={opened === leader.id} flagged={seatIssues.some((issue) => issue.memberId === leader.id)} onSelect={() => setOpened(leader.id)} />}
              <span className="squad-org-stem" aria-hidden="true" />
              <div className="squad-org-row" data-wrap={others.length + 1 > 4 || undefined}>
                {others.map((member) => <ChartSeat key={member.id} member={member} selected={opened === member.id} flagged={seatIssues.some((issue) => issue.memberId === member.id)} drag={seatDragOf(member)} onSelect={() => setOpened(member.id)} />)}
                <span className="squad-org-slot">
                  <button type="button" className="squad-org-seat squad-chart-add" disabled={busy} onClick={add}>
                    <span className="squad-org-face"><PlusIcon /></span>
                    <span className="squad-org-name">{t('Squads.addMember')}</span>
                  </button>
                </span>
              </div>
            </div>
          </section>
          {picked && editor(picked)}
          <section className="squad-block" aria-label={t('Squads.instructionsForTheLeader')}>
            <label className="squad-field"><span><b>{t('Squads.instructionsForTheLeader')}</b> <span className="muted">{t('Squads.optional')}</span></span>
              <textarea className="input" value={instructions} maxLength={10000} rows={3} disabled={busy} placeholder={t('Squads.assignmentRulesCollaborationAndAcceptanceCriteriaReadBy')} onChange={(event) => setInstructions(event.target.value)} />
            </label>
          </section>
        </div>
        {readOnlyIssue && <p className="modal-error" role="alert">{squadReadOnlyIssueText(readOnlyIssue)}</p>}
        {squad && <p className="muted squad-footnote">{t('Squads.runningTasksKeepTheirStartupConfigurationChangesHere')}</p>}
        {!baseline && <p className="squad-block-hint muted">{t('Squads.createWithAgentHint')}<button type="button" disabled={busy} className="link-button" onClick={() => openConversationDraft(host)}>{t('AgentsPageHeader.openNewConversation')}</button></p>}
      </form>
    </div>
  )
}

function PageHeader({ mark, title, description, back, actions }: { mark?: ReactNode; title: ReactNode; description: ReactNode; back: boolean; actions?: ReactNode }) {
  return <AgentsPageHeader mark={mark} title={title} description={description} hosted={back ? 'named' : 'choose'} back={back ? { label: t('Squads.backToSquadList'), onClick: () => selectSquad(null) } : undefined} actions={actions} />
}

// The team list's way to the built-in tools that decide what agents may do with teams. Both are
// left out against a core that does not let the user choose.
function TeamToolsButton() {
  const host = useHostKey()
  const known = useCore((s) => s.chatSettings?.antumiTools?.squadCalls !== undefined)
  if (!known) return null
  return <button type="button" className="button ghost" onClick={() => openHostSettings(host, TEAM_TOOLS_LINK)}><GearIcon />{t('Squads.teamToolSettings')}</button>
}

function TeamCallsOff() {
  const host = useHostKey()
  const off = useCore((s) => s.chatSettings?.antumiTools?.squadCalls === false)
  if (!off) return null
  return <div className="squad-calls-off" role="status">
    <span>{t('Squads.callsOff')}</span>
    <button type="button" className="link-button" onClick={() => openHostSettings(host, TEAM_TOOLS_LINK)}>{t('Squads.turnCallsOn')}</button>
  </div>
}

export function SquadsView() {
  const selected = useWindow((state) => state.selectedSquadId)
  const draft = useWindow((state) => state.squadDraft)
  const squads = useCore((state) => state.squads)
  const squad = selected ? squads[selected] ?? null : null
  const [copy, setCopy] = useState<{ sourceId: string; fields: SquadFields } | null>(null)
  const onCopy = () => {
    if (squad) setCopy({ sourceId: squad.id, fields: squadCopySeed(squad, Object.values(squads)) })
  }
  return (
    <section className="worktrees-page agents-page squads-page" aria-label={t('Squads.developmentSquads')}>
      {copy && squad?.id === copy.sourceId ? (
        <SquadEditor key="copy" squad={null} seed={copy.fields} onDone={() => setCopy(null)} />
      ) : draft ? (
        <SquadEditor key="new" squad={null} onDone={(saved) => { if (!saved) selectSquad(null) }} />
      ) : squad ? (
        squad.archivedAt === null ? <SquadEditor key={squad.id} squad={squad} onCopy={onCopy} /> : (
          <div className="squad-detail" key={squad.id}>
            <PageHeader mark={<TeamBadge badge={teamBadge(squad)} />} title={squad.name} description={squad.description} back actions={<SquadActions squad={squad} onCopy={onCopy} />} />
            <ArchivedSquad squad={squad} />
          </div>
        )
      ) : (
        <>
          <PageHeader title={t('Squads.developmentSquads')} description={t('Squads.aReadOnlyLeaderCoordinatesMembersBreaksDown')} back={false}
            actions={<>
              <TeamToolsButton />
              <button type="button" className="button primary" onClick={() => selectSquad(null, true)}>{tr('Squads.newSquad_1931', { value1: <PlusIcon /> })}</button>
            </>} />
          <TeamCallsOff />
          <SquadList />
        </>
      )}
    </section>
  )
}
