import { useEffect, useId, useMemo, useState } from 'react'
import type { AgentProfileFields, AgentProfile, AgentProfileDeletionBlocker } from '@antumi/protocol'
import type { AgentProfileTemplate } from '../agent-profile-templates'
import { openConversationTarget, selectTask, useAgentGroupsSupported, useCore, useDiscussionPresetsSupported, useHostKey, usePerform } from '../core-store'
import { selectSquad, useWindow } from '../window-store'
import { rememberConfigurationHost } from '../front-host'
import { askConfirm } from '../confirm-dialog'
import { agentProfileCopySeed } from '../configuration-copy'
import { PROFILE_DRAFTED_KEY, PROFILE_IMPORT_DRAFT_KEY, profileCopyDraftKey, profileProposalDraftKey, saveProfileDraft } from '../agent-profile-drafts'
import { downloadAgentProfileMarkdown, type AgentProfileMarkdownWarning } from '../agent-profile-markdown'
import { agentLabel } from '../labels'
import { t } from '../i18n'
import { agentStatus, useAgentFacts, type AgentState, type AgentStatus, type AgentStatusTarget } from '../agent-status'
import { suggestionCount, usePatrolSuggestions } from '../agent-suggestions'
import { useNow } from '../usage-format'
import { AgentChatActions } from './AgentChatActions'
import { AgentAvatar } from './AgentAvatar'
import { AgentIcon, ArchiveIcon, BookmarkIcon, ChannelPlatformIcon, CheckIcon, ChevronDownIcon, CommentAddIcon, CopyIcon, DocumentIcon, DownloadIcon, FolderIcon, ImageIcon, ListIcon, MoreIcon, PinIcon, PlusIcon, RevertIcon, SlidersIcon, TrashIcon } from './icons'
import { useUnsavedSquad } from '../squad-unsaved'
import { HostAway, useEditorOpen, useHostAway, useLastReached } from './HostAway'
import { AgentsPageHeader, PageTabs } from './AgentsPageHeader'
import { DiscussionPresetsView } from './DiscussionPresets'
import { SquadsView } from './Squads'
import { Segmented } from './SettingsControls'
import { AgentProfileTemplatesDialog } from './AgentProfileTemplates'
import { AgentProfileMarkdownDialog, type ImportedAgentMarkdown } from './AgentProfileMarkdownDialog'
import type { BatchImportResult } from './AgentMarkdownBatch'
import { runLimited } from '../agent-markdown-batch'
import { channelStateText } from './AgentChannels'
import { useChannels } from '../channels'
import { agentMode, channelOpenings, channelPlatform, coordinates, forChannels, allowsChannels } from '@antumi/protocol'
import { useHostPreferences } from '../host-preferences'
import { newAgentConversation, pinAgent } from '../pinned-agents'
import type { ProposalRef } from '../proposals'
import { agentHome, useAgentHomeSupported } from '../agent-home'
import { AgentProfileEditor, type ProfileEditorSection } from './AgentProfileEditor'
import { ListSearch } from './ListSearch'
import { narrowList, searchNeedle } from '../list-search'
import { ALL_GROUPS, UNGROUPED, currentGroupFilter, groupOf, inGroupFilter, type GroupFilter } from '../agent-groups'
import { AgentGroupBar, MoveToGroupMenu, menuBelow } from './AgentGroups'
import { AgentPosterDialog } from './PosterDialog'
import { ContextMenu, MenuItem, type MenuPoint } from './ContextMenu'
import './agent-profiles.css'
import { coreOf } from '../hosts'
import type { HostKey } from '../../../shared/backend-location'
import { createPerHostStore } from '../per-host-store'
import { ChatPicker } from './ChatPicker'

// section: the one the editor opens on, where something led here about it (an agent's memory).
// groupFilter: the group the list shows, kept while the user goes to other tabs and back.
// newGroupId: the group a profile being created goes in: the one shown, or the copied one's.
// describing: what the user wrote to have a new agent drafted, kept while they change the starting
// point. drafted: the words the form's draft came from. proposal: what an agent proposed that fills the
// form open under that key, and no other.
type ImportedOrigin = { sourceName: string | null; warnings: readonly AgentProfileMarkdownWarning[] }
const useProfileEditor = createPerHostStore<{ editorKey: string; view: 'list' | 'editor'; templatesOpen: boolean; importOpen: boolean; profile: AgentProfile | null; seed: AgentProfileFields | null; template: AgentProfileTemplate | null; copyFrom: string | null; imported: ImportedOrigin | null; drafted: string | null; describing: string; proposal: (ProposalRef & { editorKey: string }) | null; section?: ProfileEditorSection; groupFilter: GroupFilter; newGroupId: string | null }>(() => ({ editorKey: crypto.randomUUID(), view: 'list', templatesOpen: false, importOpen: false, profile: null, seed: null, template: null, copyFrom: null, imported: null, drafted: null, describing: '', proposal: null, groupFilter: ALL_GROUPS, newGroupId: null }))
export function openAgentProfile(host: HostKey, id: string, section?: ProfileEditorSection): void {
  const profile = coreOf(host).getState().agentProfiles[id]
  if (!profile) return
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ editorKey: crypto.randomUUID(), view: 'editor', templatesOpen: false, importOpen: false, profile, seed: null, template: null, copyFrom: null, imported: null, drafted: null, section })
}
export function editAgentProfile(host: HostKey, seed: AgentProfileFields, proposal: ProposalRef | null = null): void {
  const editorKey = crypto.randomUUID()
  if (proposal) saveProfileDraft(host, profileProposalDraftKey(proposal.requestId), null)
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ editorKey, proposal: proposal && { ...proposal, editorKey }, view: 'editor', templatesOpen: false, importOpen: false, profile: null, seed, template: null, copyFrom: null, imported: null, drafted: null, section: undefined, newGroupId: null })
}
// As the page's own 新建智能体, from elsewhere: the agents page, with its templates to start from.
export function createAgentProfile(host: HostKey): void {
  selectSquad(null)
  useWindow.setState({ agentProfilesTab: 'profiles' })
  rememberConfigurationHost(host)
  useProfileEditor.of(host).setState({ templatesOpen: true, importOpen: false })
}
// What the page was last set to open on: an agent's page, or the start of a new one.
export function openedAgentProfile(host: HostKey): { id: string; section: ProfileEditorSection | null } | 'new' | null {
  const { view, profile, section, templatesOpen } = useProfileEditor.of(host).getState()
  return templatesOpen ? 'new' : view === 'editor' && profile ? { id: profile.id, section: section ?? null } : null
}
export function AgentsView() {
  const tabsId = useId()
  // A team opened again with what could not be saved, on a page its computer has not answered.
  const reopened = useUnsavedSquad() !== null
  const { supported, squadsSupported, presetsSupported } = useLastReached({
    supported: useCore((state) => state.rpc?.features.includes('agent-profiles') ?? false) || reopened,
    squadsSupported: useCore((state) => state.rpc?.features.includes('squads') ?? false) || reopened,
    presetsSupported: useDiscussionPresetsSupported()
  })
  const tab = useWindow((state) => state.agentProfilesTab)
  const [presetSaving, setPresetSaving] = useState(false)
  // An editor stays as its host goes away, for what is typed in it; the lists give way to how it stands.
  const editing = useEditorOpen() || reopened
  if (useHostAway() !== null && !(editing && (supported || squadsSupported || presetsSupported))) return <section className="worktrees-page agents-page" aria-label={t('AgentProfiles.title')}>
    <AgentsPageHeader title={t('AgentProfiles.title')} hosted="choose" />
    <HostAway />
  </section>
  if (!supported && !presetsSupported) return <SquadsView />
  const activeTab =
    tab === 'squads' && squadsSupported ? 'squads'
    : tab === 'discussions' && presetsSupported ? 'discussions'
    : supported ? 'profiles'
    : squadsSupported ? 'squads'
    : 'discussions'
  const tabs = [
    supported && { value: 'profiles' as const, label: t('AgentProfiles.mine') },
    squadsSupported && { value: 'squads' as const, label: t('Squads.developmentSquads') },
    presetsSupported && { value: 'discussions' as const, label: t('AgentProfiles.discussions') }
  ].filter((each) => each !== false)
  const page = { title: t('AgentProfiles.title'), tabs: tabs.length > 1 && <>
    <span id={tabsId} className="visually-hidden">{t('AgentProfiles.title')}</span>
    <Segmented labelId={tabsId} value={activeTab} options={tabs} onChange={(next) => useWindow.setState({ agentProfilesTab: next })} />
  </> }
  return <section className="agents-hub">
    <PageTabs.Provider value={page}>
      {activeTab === 'squads' ? <SquadsView /> : activeTab === 'discussions' ? <DiscussionPresetsView editorBusy={presetSaving} onBusyChange={setPresetSaving} /> : <ProfilesView />}
    </PageTabs.Provider>
  </section>
}

// To what a status line names: the conversation or task itself, or the section of the agent's page.
function openAgentStatus(host: HostKey, profileId: string, target: AgentStatusTarget): void {
  if (target.kind === 'conversation') openConversationTarget(target.id)
  else if (target.kind === 'task') selectTask(target.id)
  else if (target.kind === 'section') openAgentProfile(host, profileId, target.section)
}

function AgentCardFace({ profile, status, selecting }: { profile: AgentProfile; status: AgentStatus; selecting: boolean }) {
  const host = useHostKey()
  const { state, target, text, unread, waiting } = status
  const label = unread ? `${t('OverviewView.unread')} · ${text}` : text
  const face = <><AgentAvatar id={profile.id} />
    {waiting ? <span className="agent-badge-count">{waiting}</span> : unread && <span className="agent-badge-unread" />}
  </>
  return !selecting
    ? <button type="button" className="agent-badge-photo" data-state={state} aria-label={label} data-tooltip={label} onClick={() => target ? openAgentStatus(host, profile.id, target) : openAgentProfile(host, profile.id)}>{face}</button>
    : <span className="agent-badge-photo" data-state={state} aria-hidden="true">{face}</span>
}

async function showDeletionBlockers(blockers: AgentProfileDeletionBlocker[]): Promise<void> {
  const lines = blockers.map(({ kind, name }) => `• ${t(`AgentProfiles.deleteBlocker.${kind}`)} · ${name}`)
  await askConfirm({
    title: t('AgentProfiles.deleteBlocked'),
    message: [t('AgentProfiles.deleteBlockedDescription'), '', ...lines].join('\n'),
    confirm: t('AgentProfiles.deleteBlockedClose'),
    cancel: false
  })
}

// Which tool it runs on, what it may do and where it answers, in one line under what matters more.
function AgentCardFacts({ profile, group }: { profile: AgentProfile; group: string | null }) {
  const channels = useChannels().filter((channel) => channel.profileId === profile.id)
  const facts = [
    agentLabel(profile.agent), profile.model,
    !forChannels(profile) && t(profile.capability === 'develop' ? 'AgentProfiles.develops' : 'AgentProfiles.readsOnly'),
    coordinates(profile) && t('AgentProfiles.dispatches'),
    forChannels(profile) && channels.length === 0 && t('ProfileEditor.platformOnly'),
    group, profile.archivedAt !== null && t('ConversationList.archived')
  ].filter(Boolean).join(' · ')
  const allowed = !forChannels(profile) && agentMode(profile) === 'bypass' ? t('ChatPlan.allowEverything') : null
  return <p className="agent-profile-facts" title={facts}>
    <AgentIcon agent={profile.agent} /><span title={[facts, allowed].filter(Boolean).join(' · ')}>{profile.model || t('ProfileEditor.defaultModel')}{allowed && <> · <span className="agent-profile-allowed">{allowed}</span></>}</span>
    {channels.map((channel) => {
      const said = t('AgentChannels.onPlatform', { platform: channelPlatform(channel.platform).label, state: channelStateText(channel) })
      return <span key={channel.id} className="agent-profile-channel" role="img" aria-label={said} title={said}><span className="agent-channel-dot" data-state={channel.enabled ? channel.state : 'off'} /><ChannelPlatformIcon platform={channel.platform} /></span>
    })}
  </p>
}

// memories, suggestions: how many of each wait on its page. group: the one to name, if any.
function AgentCard({ profile, status, selecting, picked, group, tone, memories, suggestions, menuOpen, onOpen, onMenu }: {
  profile: AgentProfile; status: AgentStatus; selecting: boolean; picked: boolean; group: string | null; tone: number; memories: number; suggestions: number; menuOpen: boolean
  onOpen(): void; onMenu(trigger: HTMLElement): void
}) {
  const host = useHostKey()
  const talks = profile.archivedAt === null && !forChannels(profile)
  const memoriesSaid = t('AgentMemories.callWaiting', { count: memories })
  const suggestionsSaid = t('AgentStatus.suggestions', { count: suggestions })
  return <li><article className="squad-card agent-profile-card" data-archived={profile.archivedAt !== null || undefined} data-selected={(selecting && picked) || undefined}>
    <div className="agent-badge-band" data-tone={group ? tone % 5 : undefined}>
      {selecting ? <span className="agent-profile-select" aria-hidden="true"><CheckIcon /></span> : <span title={group ?? undefined}>{group}</span>}
    </div>
    <AgentCardFace profile={profile} status={status} selecting={selecting} />
    <button type="button" className="agent-profile-card-main" aria-pressed={selecting ? picked : undefined} onClick={onOpen}>
      <span className="squad-card-name" title={profile.name}>{profile.name}</span>
    </button>
    <AgentCardFacts profile={profile} group={group} />
    <span className="squad-card-description" data-empty={!profile.description || undefined}>{profile.description || t('Squads.noDescription')}</span>
    {!selecting && <button type="button" className="tool-button agent-profile-more" aria-label={t('AgentProfiles.moreActions')} data-tooltip={t('AgentProfiles.moreActions')} aria-haspopup="menu" aria-expanded={menuOpen} onClick={(event) => onMenu(event.currentTarget)}><MoreIcon /></button>}
    <div className="agent-badge-actions">
      {!selecting && memories > 0 && <button type="button" className="agent-profile-mark" aria-label={memoriesSaid} data-tooltip={memoriesSaid} onClick={() => openAgentProfile(host, profile.id, 'memory')}><BookmarkIcon />{memories}</button>}
      {!selecting && suggestions > 0 && <button type="button" className="agent-profile-mark" aria-label={suggestionsSaid} data-tooltip={suggestionsSaid} onClick={() => openAgentProfile(host, profile.id, 'work')}><ListIcon />{suggestions}</button>}
    </div>
    {!selecting && <footer className="agent-badge-footer">
      {talks && <AgentChatActions id={profile.id} />}
      <button type="button" onClick={() => openAgentProfile(host, profile.id, 'config')}><SlidersIcon />{t('ProfileEditor.config')}</button>
    </footer>}
  </article></li>
}

function ProfilesView() {
  const host = useHostKey()
  const perform = usePerform()
  const profiles = useCore((state) => state.agentProfiles)
  const squads = useCore((state) => state.squads)
  const channels = useChannels()
  const pendingMemories = useCore((state) => state.agentMemoryPending)
  const pinnedIds = useHostPreferences((state) => state.pinnedAgentIds)
  // One locked down on every chat platform it answers on has no memory page to lead to (AgentProfileEditor).
  const memoriesWaiting = (item: AgentProfile) => !forChannels(item) || channels.some((channel) => channel.profileId === item.id && channelOpenings(channel).includes(true)) ? pendingMemories[item.id] ?? 0 : 0
  const canDelete = useCore((state) => state.rpc?.features.includes('agent-profile-deletion') ?? false)
  const canDeleteActive = useCore((state) => state.rpc?.features.includes('agent-profile-active-deletion') ?? false)
  const [tab, setTab] = useState<'active' | 'archived'>('active')
  const tabsId = useId()
  const { view, templatesOpen, importOpen, profile, seed, template, editorKey, copyFrom, imported, drafted, describing, proposal: filling, section, groupFilter, newGroupId } = useProfileEditor()
  const proposal = filling?.editorKey === editorKey ? filling : null
  // The agent whose page is open, as core has it now.
  const saved = profile && (profiles[profile.id] ?? profile)
  const editing = view === 'editor'
  const all = useMemo(() => Object.values(profiles).sort((a, b) => b.updatedAt - a.updatedAt), [profiles])
  const archived = all.filter((item) => item.archivedAt !== null)
  const [query, setQuery] = useState('')
  const groupsSupported = useAgentGroupsSupported()
  const groups = useCore((state) => state.agentGroups)
  const filter = groupsSupported ? currentGroupFilter(groupFilter, groups) : ALL_GROUPS
  const inTab = narrowList(all, tab, '')
  const now = useNow(60_000)
  const facts = useAgentFacts(null)
  const homes = useAgentHomeSupported()
  const [compact, setCompact] = useState(false)
  const [activity, setActivity] = useState<AgentState | 'all'>('all')
  const states = { all: t('AgentGroups.all'), awaiting: t('ConversationList.teamInput'), running: t('AgentProfiles.callState.running'), scheduled: t('AgentProfiles.scheduled'), idle: t('SquadWorkPanel.idle') }
  const rows = useMemo(() => {
    if (editing) return []
    return narrowList(all, tab, query).filter((item) => inGroupFilter(item, filter, groups)).map((item) => {
      const home = homes ? agentHome(item, facts.conversations)?.id ?? null : null
      const tone = groups.findIndex((group) => group.id === item.groupId)
      return { item, group: groups[tone], tone, status: agentStatus(item.id, { ...facts, home }, now) }
    })
  }, [editing, all, tab, query, filter, groups, homes, facts, now])
  const filtered = tab === 'active' && activity !== 'all'
  const visible = filtered ? rows.filter(({ status }) => status.state === activity) : rows
  const shown = visible.map(({ item }) => item)
  const searching = searchNeedle(query) !== ''
  const emptyText = filtered ? t('AgentProfiles.emptyStatus') : searching ? t('AgentProfiles.noSearchMatches', { query: query.trim() }) : filter !== ALL_GROUPS && inTab.length > 0 ? t('AgentGroups.empty') : tab === 'archived' ? t('AgentProfiles.noArchived') : t('AgentTemplates.emptyHint')
  const [busy, setBusy] = useState(false)
  // Choosing several agents to move at once; a click on a card then picks it rather than opening it.
  const [selecting, setSelecting] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const picked = chosen.filter((id) => shown.some((item) => item.id === id))
  const [moving, setMoving] = useState<{ at: MenuPoint; trigger: HTMLElement; ids: string[]; current?: string | null; batch: boolean } | null>(null)
  // An agent's ⋯ menu, from its card or its page: what is done to it less often.
  const [menu, setMenu] = useState<{ at: MenuPoint; trigger: HTMLElement; item: AgentProfile } | null>(null)
  const [poster, setPoster] = useState<AgentProfile | null>(null)
  const openMenu = (trigger: HTMLElement, item: AgentProfile) => setMenu(menu ? null : { at: { ...menuBelow(trigger), x: trigger.getBoundingClientRect().right }, trigger, item })
  const suggestions = usePatrolSuggestions(now)
  const stopSelecting = () => { setSelecting(false); setChosen([]) }
  // What a batch import did, said for a few seconds above the list.
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(null), 8000)
    return () => clearTimeout(timer)
  }, [notice])
  const toggle = (id: string) => setChosen((current) => current.includes(id) ? current.filter((each) => each !== id) : [...current, id])
  const setFilter = (next: GroupFilter) => { useProfileEditor.of(host).setState({ groupFilter: next }); setChosen([]) }
  const shownGroup = filter !== ALL_GROUPS && filter !== UNGROUPED ? filter : null
  const create = () => useProfileEditor.of(host).setState({ templatesOpen: true, importOpen: false, newGroupId: shownGroup })
  const openImport = () => useProfileEditor.of(host).setState({ templatesOpen: false, importOpen: true, newGroupId: shownGroup })
  const created = (saved: AgentProfile) => {
    setQuery('')
    setActivity('all')
    setTab('active')
    useProfileEditor.of(host).setState({ describing: '' })
    openAgentProfile(host, saved.id, 'config')
  }
  const applyImport = (result: ImportedAgentMarkdown) => {
    saveProfileDraft(host, PROFILE_IMPORT_DRAFT_KEY, null)
    useProfileEditor.of(host).setState({
      editorKey: crypto.randomUUID(), view: 'editor', templatesOpen: false, importOpen: false, profile: null,
      seed: result.fields, template: null, copyFrom: null, drafted: null,
      imported: { sourceName: result.sourceName, warnings: result.warnings }, section: undefined
    })
  }
  const copy = (source: AgentProfile) => useProfileEditor.of(host).setState({
    editorKey: crypto.randomUUID(), view: 'editor', templatesOpen: false, importOpen: false, profile: null,
    seed: agentProfileCopySeed(source, all), template: null, copyFrom: source.id, imported: null, drafted: null, section: undefined, newGroupId: source.groupId ?? null
  })
  const leave = () => {
    if (copyFrom) {
      saveProfileDraft(host, profileCopyDraftKey(copyFrom), null)
      setTab(profiles[copyFrom]?.archivedAt != null ? 'archived' : 'active')
    }
    if (imported) saveProfileDraft(host, PROFILE_IMPORT_DRAFT_KEY, null)
    if (drafted) saveProfileDraft(host, PROFILE_DRAFTED_KEY, null)
    if (proposal) saveProfileDraft(host, profileProposalDraftKey(proposal.requestId), null)
    useProfileEditor.of(host).setState({ view: 'list', templatesOpen: false, importOpen: false, copyFrom: null, imported: null, drafted: null })
    // Back to the chat it was proposed in, its card as it is now.
    if (proposal) openConversationTarget(proposal.conversationId)
  }
  // Back to the starting points, with what was written to draft from still in its box.
  const restart = () => { leave(); useProfileEditor.of(host).setState({ templatesOpen: true }) }
  const showSaved = (saved: AgentProfile) => {
    const current = useProfileEditor.of(host).getState()
    if (current.view !== 'editor' || current.editorKey !== editorKey) return
    if (proposal && !current.profile) return leave()
    if (!current.profile) { setQuery(''); setActivity('all') }
    setTab('active')
    useProfileEditor.of(host).setState({ profile: saved, seed: null, template: null, copyFrom: null, imported: null, drafted: null, ...(current.drafted ? { describing: '' } : {}) })
  }
  const batchImported = ({ count, groupId }: BatchImportResult) => {
    setTab('active')
    setActivity('all')
    setQuery('')
    useProfileEditor.of(host).setState({ importOpen: false, ...(groupId ? { groupFilter: groupId } : {}) })
    setChosen([])
    setNotice(t('AgentMarkdown.batchImported', { count }))
  }
  const routines = useCore((state) => state.routines)
  // One question for the lot; core pauses the routines of each, as it does for one.
  const archiveChosen = async () => {
    const ids = picked
    if (ids.length === 0 || !await askConfirm({ message: t('AgentProfiles.archiveSelectedQuestion', { count: ids.length }), confirm: t('AgentProfiles.archive') })) return
    setBusy(true)
    await runLimited(ids, 3, async (id) => {
      const saved = await perform((rpc) => rpc.call('agentProfiles.archive', { id, archived: true }))
      if (saved) coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [saved.id]: saved } }))
    })
    setBusy(false)
    stopSelecting()
  }
  // Each is checked as one is; those something still uses are named and left, the rest go on one question.
  const deleteChosen = async () => {
    const items = picked.flatMap((id) => profiles[id] ?? [])
    if (items.length === 0) return
    setBusy(true)
    try {
      const blocked: AgentProfileDeletionBlocker[] = []
      const clear: AgentProfile[] = []
      let failed = false
      await runLimited(items, 3, async (item) => {
        const blockers = await perform((rpc) => rpc.call('agentProfiles.deleteCheck', { id: item.id }))
        if (!blockers) { failed = true; return }
        if (blockers.length > 0) blocked.push({ kind: blockers[0]!.kind, name: item.name }); else clear.push(item)
      })
      if (failed) return
      if (clear.length > 0 && !await askConfirm({ title: t('AgentProfiles.deleteSelectedQuestion', { count: clear.length }), message: t('AgentProfiles.deleteSelectedDescription'), confirm: t('AgentProfiles.delete'), danger: true })) return
      await runLimited(clear, 3, async (item) => {
        const remaining = await perform((rpc) => rpc.call('agentProfiles.delete', { id: item.id }))
        if (remaining?.length) blocked.push({ kind: remaining[0]!.kind, name: item.name })
      })
      if (blocked.length > 0) await askConfirm({
        title: t('AgentProfiles.deleteBlocked'),
        message: [t('AgentProfiles.deleteSelectedBlocked', { count: blocked.length }), '', ...blocked.map(({ kind, name }) => `• ${t(`AgentProfiles.deleteBlocker.${kind}`)} · ${name}`)].join('\n'),
        confirm: t('AgentProfiles.deleteBlockedClose'), cancel: false
      })
      stopSelecting()
    } finally {
      setBusy(false)
    }
  }
  const archive = async (item: AgentProfile) => {
    // Core pauses the routines that run it; restoring it leaves them paused, for the user to start.
    const running = item.archivedAt === null ? routines.filter((routine) => routine.enabled && routine.target.kind === 'profile' && routine.target.profileId === item.id).length : 0
    if (running > 0 && !await askConfirm({ message: t('AgentProfiles.archiveWithRoutines', { name: item.name, count: running }), confirm: t('AgentProfiles.archive') })) return
    setBusy(true)
    const saved = await perform((rpc) => rpc.call('agentProfiles.archive', { id: item.id, archived: item.archivedAt === null }))
    if (saved) coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [saved.id]: saved } }))
    setBusy(false)
    if (saved?.archivedAt != null) closePage(item.id)
  }
  // Its page has nothing more to show once it is put away or gone.
  const closePage = (id: string) => { if (useProfileEditor.of(host).getState().profile?.id === id) useProfileEditor.of(host).setState({ view: 'list' }) }
  const deleteProfile = async (item: AgentProfile) => {
    setBusy(true)
    try {
      const blockers = await perform((rpc) => rpc.call('agentProfiles.deleteCheck', { id: item.id }))
      if (!blockers) return
      if (blockers.length) return await showDeletionBlockers(blockers)
      if (!await askConfirm({
        title: t('AgentProfiles.deleteQuestion', { name: item.name }),
        message: t('AgentProfiles.deleteDescription'),
        confirm: t('AgentProfiles.delete'),
        danger: true
      })) return
      const remaining = await perform((rpc) => rpc.call('agentProfiles.delete', { id: item.id }))
      if (remaining?.length) await showDeletionBlockers(remaining)
      else if (remaining) closePage(item.id)
    } finally {
      setBusy(false)
    }
  }
  // The card that starts a new agent, there even before the first one.
  const newCard = tab === 'active' && !filtered && !searching && !selecting
  return <section className="worktrees-page agents-page agent-profiles-page" data-editing={editing || undefined} aria-label={t('AgentProfiles.roles')}>
    {/* A saved agent's header is its own, drawn by the editor from what its form holds now. */}
    {!(editing && profile) && <AgentsPageHeader title={t(editing ? 'AgentProfiles.create' : 'AgentProfiles.roles')} hosted={editing ? 'named' : 'choose'}
      description={editing ? t('AgentProfiles.createSubtitle') : undefined}
      back={!editing ? undefined : copyFrom || proposal ? { label: t('AgentProfiles.back'), onClick: leave } : { label: t('AgentProfiles.restart'), labelled: true, onClick: restart }}
      actions={view === 'list' && <div className="agent-profiles-actions"><button type="button" className="button" onClick={openImport}><DocumentIcon />{t('AgentMarkdown.importButton')}</button><button type="button" className="button primary" data-tour-target="new-agent" onClick={create}><PlusIcon />{t('AgentProfiles.create')}</button></div>} />}
    {editing ? <AgentProfileEditor key={editorKey} profile={profile} seed={seed} template={template} copyFrom={copyFrom} imported={imported} drafted={drafted} groupId={newGroupId} draftKey={imported ? PROFILE_IMPORT_DRAFT_KEY : drafted ? PROFILE_DRAFTED_KEY : proposal ? profileProposalDraftKey(proposal.requestId) : undefined} proposal={proposal} actions={saved && <button type="button" className="tool-button" aria-label={t('AgentProfiles.moreActions')} data-tooltip={t('AgentProfiles.moreActions')} aria-haspopup="menu" aria-expanded={menu !== null} onClick={(event) => openMenu(event.currentTarget, saved)}><MoreIcon /></button>} initialSection={section} onCancel={leave} onSaved={showSaved} /> : <section className="agent-profiles-section" aria-label={t('AgentProfiles.roles')}>
      <div className="squads-tabs">
        <span id={tabsId} className="visually-hidden">{t('RoutinesSection.show')}</span>
        <Segmented labelId={tabsId} value={tab} options={[{ value: 'active', label: t('Squads.inUse', { value1: all.length - archived.length }) }, { value: 'archived', label: t('Squads.archived', { value1: archived.length }) }]} onChange={setTab} />
        <ListSearch label={t('AgentProfiles.search')} hint={t('ListSearch.byNameOrDescription')} value={query} onChange={setQuery} />
        <div className="agent-view-options">
          {tab === 'active' && (inTab.length > 0 || filtered) && <ChatPicker label={t('AgentProfiles.workStatus')} title={t('AgentProfiles.workStatus')} value={activity} placeholder="" size="large" placement="below" align="end"
            options={Object.entries(states).map(([key, label]) => ({ value: key, label: `${label} (${key === 'all' ? rows.length : rows.filter(({ status }) => status.state === key).length})` }))}
            onChange={(next) => {
              if (next === 'all' || next === 'awaiting' || next === 'running' || next === 'scheduled' || next === 'idle') { setActivity(next); setChosen([]) }
            }} />}
          <button type="button" className="tool-button" aria-pressed={compact} aria-label={t(compact ? 'AgentProfiles.badgeView' : 'AgentProfiles.listView')} data-tooltip={t(compact ? 'AgentProfiles.badgeView' : 'AgentProfiles.listView')} onClick={() => setCompact(!compact)}><ListIcon /></button>
        </div>
      </div>
      {notice && <p className="muted" role="status">{notice}</p>}
      {groupsSupported && <AgentGroupBar items={inTab} everything={all} filter={filter} onFilter={setFilter} end={selecting
        ? <div className="agent-selection-bar" role="toolbar" aria-label={t('AgentGroups.select')}>
          <span className="muted" role="status">{t('AgentGroups.selectedCount', { count: picked.length })}</span>
          <button type="button" className="button ghost" disabled={shown.length === 0} onClick={() => setChosen(picked.length === shown.length ? [] : shown.map((item) => item.id))}>{t('AgentGroups.selectAll')}</button>
          <button type="button" className="button" aria-haspopup="menu" disabled={picked.length === 0} onClick={(event) => { const trigger = event.currentTarget; setMoving({ at: menuBelow(trigger), trigger, ids: picked, batch: true }) }}><FolderIcon />{t('AgentGroups.moveTo')}<ChevronDownIcon /></button>
          {tab === 'active' && <button type="button" className="button" disabled={picked.length === 0 || busy} onClick={() => void archiveChosen()}><ArchiveIcon />{t('AgentProfiles.archive')}</button>}
          {canDelete && (tab === 'archived' || canDeleteActive) && <button type="button" className="button danger" disabled={picked.length === 0 || busy} onClick={() => void deleteChosen()}><TrashIcon />{t('AgentProfiles.deleteSelected')}</button>}
          <button type="button" className="button primary" onClick={stopSelecting}>{t('AgentGroups.done')}</button>
        </div>
        : shown.length > 0 && <button type="button" className="button ghost agent-select-button" onClick={() => setSelecting(true)}>{t('AgentGroups.select')}</button>} />}
      {shown.length === 0 && <p className={!searching && tab === 'active' && filter === ALL_GROUPS ? 'agent-templates-empty muted' : 'worktrees-empty muted'}>{emptyText}</p>}
      {(shown.length > 0 || newCard) && <ul className="squad-cards agent-profile-list" data-compact={compact || undefined} data-selecting={selecting || undefined}>{visible.map(({ item, status, group, tone }) => <AgentCard key={item.id} profile={item} status={status} selecting={selecting} picked={picked.includes(item.id)} group={group?.name ?? null} tone={tone}
        memories={memoriesWaiting(item)} suggestions={suggestionCount(suggestions.get(item.id))} menuOpen={menu?.item.id === item.id} onOpen={() => selecting ? toggle(item.id) : openAgentProfile(host, item.id)} onMenu={(trigger) => openMenu(trigger, item)} />)}
      {newCard && <li><button type="button" className="squad-card squad-card-new" onClick={create}><span className="squad-card-plus"><PlusIcon /></span>{t('AgentProfiles.create')}</button></li>}
      </ul>}
    </section>}
    {templatesOpen && <AgentProfileTemplatesDialog description={describing} onDescriptionChange={(text) => useProfileEditor.of(host).setState({ describing: text })} groupId={newGroupId} onCreated={created} onImportMarkdown={openImport} onClose={() => useProfileEditor.of(host).setState({ templatesOpen: false })} />}
    {menu && <ContextMenu at={menu.at} align="end" trigger={menu.trigger} label={t('AgentProfiles.moreActions')} onClose={() => setMenu(null)}>
      {menu.item.archivedAt === null && !forChannels(menu.item) && <>
        <MenuItem label={t('ConversationList.newConversation')} icon={<CommentAddIcon />} onSelect={() => { setMenu(null); newAgentConversation(host, menu.item.id) }} />
        <MenuItem label={t(pinnedIds.includes(menu.item.id) ? 'AgentProfiles.unpinFromSidebar' : 'AgentProfiles.pinToSidebar')} icon={<PinIcon />} onSelect={() => { setMenu(null); pinAgent(host, menu.item.id, !pinnedIds.includes(menu.item.id)) }} />
      </>}
      {menu.item.archivedAt !== null && <MenuItem label={t('AgentProfiles.restore')} icon={<RevertIcon />} disabled={busy} onSelect={() => { setMenu(null); void archive(menu.item) }} />}
      <div className="menu-separator" role="separator" />
      {groupsSupported && <MenuItem label={t('AgentGroups.moveTo')} icon={<FolderIcon />} onSelect={() => { const { trigger, item } = menu; setMenu(null); setMoving({ at: menuBelow(trigger), trigger, ids: [item.id], current: groupOf(item, groups), batch: false }) }} />}
      <MenuItem label={t('CopyButton.copy')} icon={<CopyIcon />} onSelect={() => { setMenu(null); copy(menu.item) }} />
      <MenuItem label={t('AgentMarkdown.exportButton')} icon={<DownloadIcon />} onSelect={() => { setMenu(null); downloadAgentProfileMarkdown(menu.item) }} />
      <MenuItem label={t('Poster.make')} icon={<ImageIcon />} onSelect={() => { setMenu(null); setPoster(menu.item) }} />
      {(menu.item.archivedAt === null || canDelete) && <>
        <div className="menu-separator" role="separator" />
        {menu.item.archivedAt === null && <MenuItem label={t('AgentProfiles.archive')} icon={<ArchiveIcon />} disabled={busy} onSelect={() => { setMenu(null); void archive(menu.item) }} />}
        {canDelete && (menu.item.archivedAt !== null || canDeleteActive) && <MenuItem label={t('AgentProfiles.delete')} icon={<TrashIcon />} danger disabled={busy} onSelect={() => { setMenu(null); void deleteProfile(menu.item) }} />}
      </>}
    </ContextMenu>}
    {poster && <AgentPosterDialog profile={poster} onClose={() => setPoster(null)} />}
    {moving && <MoveToGroupMenu at={moving.at} trigger={moving.trigger} ids={moving.ids} current={moving.current} onClose={() => setMoving(null)} onMoved={moving.batch ? stopSelecting : undefined} />}
    {importOpen && <AgentProfileMarkdownDialog onImported={applyImport} onBatchImported={batchImported} onClose={() => useProfileEditor.of(host).setState({ importOpen: false })} />}
  </section>
}
