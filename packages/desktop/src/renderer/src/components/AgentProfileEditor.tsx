import { SupportActions } from './ContactAuthor'
import { Fragment, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { agentDescriptor, agentMode, MAX_CALLABLE_TARGETS, agentSupportsReadOnly, AgentProfileFields, DELEGATION_MODES, AGENT_KINDS, delegatesUnattended, forChannels, channelOpenings, unattendedPermission, savesMemoryDirectly, takesWork, type AgentKind, type AgentProfile, type DelegationMode, type SkillRef, type SkillRepo } from '@antumi/protocol'
import { agentDefaultModelChoice, useAgentCatalogState } from '../agent-models'
import { agentProfileTemplateModel, startingAgent, type AgentProfileTemplate } from '../agent-profile-templates'
import { draftAskers, draftedText, redrafted, redraftOverwrites, requestAgentProfileDraft, type DraftFailure } from '../agent-profile-drafting'
import { dispatchesToNobody, helpSummary, runtimeSummary, withCapability } from '../agent-profile-form'
import { newAgentConversation } from '../pinned-agents'
import { acceptProposal, type ProposalRef } from '../proposals'
import { composerDraft, newConversationSlot } from '../composer-drafts'
import { insertIntoComposer } from '../composer-insertions'
import { useReadsByInstruction, useAgentAvatarSupported, useAgentCoordinatorSupported, useAgentMemorySupported, useAgentPermissionsSupported, useCodingRulesEnabled, useCore, useProfileDelegationModeSupported, useHostKey, usePerform } from '../core-store'
import { useWindow } from '../window-store'
import { coordinatesNow, newlyCoordinating } from '../agent-coordinator-fields'
import { useInstalledAgents } from '../installed-agents'
import { agentLabel, channelBlockerText } from '../labels'
import { t } from '../i18n'
import { useHostPreferences } from '../host-preferences'
import { useAgentProfileDraft } from '../agent-profile-drafts'
import type { AgentProfileMarkdownWarning } from '../agent-profile-markdown'
import { askConfirm } from '../confirm-dialog'
import { channelAgentChoices, channelBlocker, newlyAllowed, openChannelRun, withMemory, withMode, withUnattendedDelegation } from '../agent-permission-fields'
import { AgentChatActions } from './AgentChatActions'
import { MascotAvatar } from './AgentAvatar'
import { AvatarPicker } from './AvatarPicker'
import { randomAvatar, rememberAvatarStyle } from '../avatar-style'
import { AgentIcon, BoardIcon, BookmarkIcon, ChatIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon, ClockIcon, GroupChatIcon, PencilIcon, PersonIcon, PuzzleIcon, RefreshIcon, ShieldCheckIcon, SlidersIcon, SquadIcon, WarningIcon } from './icons'
import { Spinner } from './Spinner'
import { agentStatus, useAgentFacts } from '../agent-status'
import { useAgentWork, useAgentWorkSupported } from '../agent-work'
import { useNow } from '../usage-format'
import { agentPageSection, agentPageSections, type AgentPageSection } from '../agent-page-sections'
import { conversationState } from '../conversation-state'
import { AgentWork } from './AgentWork'
import { AgentRoutePicker } from './AgentRoutePicker'
import { ChatPicker } from './ChatPicker'
import { modeLabel, modeOptions } from './ChatOptionsBar'
import { AgentWechatAccess } from './AgentWechatAccess'
import { CountBadge } from './CountBadge'
import { InfoTip } from './InfoTip'
import { Segmented, Toggle } from './SettingsControls'
import { GroupedChecklist } from './GroupedChecklist'
import type { ChecklistGroup } from '../grouped-checklist'
import { AgentChannels } from './AgentChannels'
import { AgentsPageHeader } from './AgentsPageHeader'
import { EditorAway, useHostAway, useKeepsInView, useLastReached } from './HostAway'
import { useChannelOpenSupported, useChannels, useChannelsSupported } from '../channels'
import { AgentMemories } from './AgentMemories'
import { ProjectPicker } from './ProjectPicker'
import { agentHome, openAgentHome, resetAgentHome, useAgentHomeSupported } from '../agent-home'
import { useAgentMemories } from '../agent-memories'
import { useAgentPatrolSupported } from '../agent-patrol'
import { AgentPatrol } from './AgentPatrol'
import { AgentRoutines } from './AgentRoutines'
import { AgentHomeStatus } from './AgentHomeStatus'
import { AgentChannelThreads } from './AgentChannelThreads'
import { groupSections } from '../agent-groups'
import './agent-profile-editor.css'
import { coreOf, hostKeys } from '../hosts'
import { useHostPlace, type HostPlace } from '../host-place'

// A skill as the checklist names it, and the skills of each repository as its groups.
const skillId = (ref: SkillRef) => `${ref.repo}/${ref.skill}`
function skillGroups(repos: readonly SkillRepo[]): ChecklistGroup[] {
  return repos.flatMap((repo) => {
    const items = repo.skills.filter((skill) => skill.problem === null).map((skill) => ({ id: skillId({ repo: repo.id, skill: skill.name }), label: skill.name, detail: skill.description }))
    return items.length > 0 ? [{ id: repo.id, label: repo.plugin?.name ?? repo.id, items }] : []
  })
}

// The skills picked, back from the checklist's names: one no longer installed keeps its reference.
function skillRefs(ids: readonly string[], repos: readonly SkillRepo[], current: readonly SkillRef[]): SkillRef[] {
  const known = new Map([...current, ...repos.flatMap((repo) => repo.skills.map((skill) => ({ repo: repo.id, skill: skill.name })))].map((ref) => [skillId(ref), ref]))
  return ids.flatMap((id) => known.get(id) ?? [])
}

// The modes a developing profile can be delegated in: those of its agent's that Antumi may pick for it.
const delegationModes = (agent: AgentKind): DelegationMode[] => DELEGATION_MODES.filter((mode) => mode in agentDescriptor(agent).modes)
const CALLER_MODE = 'caller'
// Allowing everything also needs a native bypass or an unattended mode Antumi can answer for.
const HELD_MODES: readonly DelegationMode[] = ['ask', 'acceptEdits', 'auto']
const heldModes = (agent: AgentKind): DelegationMode[] => HELD_MODES.filter((mode) => mode in agentDescriptor(agent).modes)

// How an agent open on chat platforms runs there, in words (openChannelRun): an agent held to no
// mode runs everything allowed, which a bare "in its permission mode" would hide.
function openChannelRunText(fields: Parameters<typeof openChannelRun>[0]): string {
  const run = openChannelRun(fields)
  return run.kind === 'reads' ? t('AgentPermissions.channelsRunReads')
    : run.kind === 'waits' ? t('AgentPermissions.channelsRunWaits', { mode: modeLabel(fields.agent, run.mode) })
    : t(run.modeSet ? 'AgentPermissions.channelsRunAllowed' : 'AgentPermissions.channelsRunUnset')
}

export type ProfileEditorSection = AgentPageSection

function markdownWarningText(warning: AgentProfileMarkdownWarning, at: HostPlace): string {
  if (warning.kind === 'truncated') {
    const field = warning.field === 'name' ? t('AgentProfiles.name')
      : warning.field === 'description' ? t('ProfileEditor.when')
      : warning.field === 'instructions' ? t('ProfileEditor.instructions')
      : warning.field === 'skills' ? t('AgentProfiles.skills')
      : 'MCP'
    return t('AgentMarkdown.warningTruncated', { field, limit: warning.limit })
  }
  if (warning.kind === 'unmatched-skills') return t('AgentMarkdown.warningUnmatchedSkills', { ...at, names: warning.names.join(', ') })
  return t('AgentMarkdown.warningUnmatchedMcp', { ...at, names: warning.names.join(', ') })
}

// A setting's name with a line under it saying what it is, and its control at the row's end.
function SettingRow({ id, label, hint, tip, fit, after, children }: { id: string; label: string; hint?: string | null; tip?: string | null; fit?: boolean; after?: ReactNode; children: ReactNode }) {
  return <div className="profile-editor-row">
    <div className="profile-editor-row-text"><span id={id} className="profile-editor-label">{label}{tip && <InfoTip text={tip} />}</span>{hint && <small>{hint}</small>}</div>
    <div className="profile-editor-row-control" data-fit={fit || undefined}>{children}</div>
    {after}
  </div>
}

// A list to pick from, folded into a row that says what is picked. open: something inside needs the
// user. It opens for that and stays as the user leaves it, so putting it right does not fold it away.
function ListRow({ label, hint, value, warn, open = false, children }: { label: string; hint: string; value: string; warn?: boolean; open?: boolean; children: ReactNode }) {
  const [shown, setShown] = useState(open)
  useEffect(() => { if (open) setShown(true) }, [open])
  return <details className="profile-editor-resource" open={shown} onToggle={(event) => setShown(event.currentTarget.open)}>
    <summary><span className="profile-editor-row-text"><span className="profile-editor-label">{label}</span><small>{hint}</small></span><span className="profile-editor-resource-value" data-warn={warn || undefined}>{warn && <WarningIcon />}{value}<ChevronRightIcon /></span></summary>
    <div className="profile-editor-resource-body">{children}</div>
  </details>
}

// initialSection: the one to open on, for whatever leads here about one of them. groupId: the group
// a new profile goes in; the form has no group field, and saving an existing profile keeps its own.
// drafted: the user's words a new agent's draft came from (agentProfiles.draft). proposal: the one a
// new agent's form was filled from, which making it settles. actions: what the page's header offers
// beside its close.
export function AgentProfileEditor({ profile, seed, template, copyFrom, imported, drafted = null, proposal = null, draftKey, onCancel, initialSection, groupId = null, actions, onSaved }: { profile: AgentProfile | null; seed: AgentProfileFields | null; template: AgentProfileTemplate | null; copyFrom?: string | null; imported?: { sourceName: string | null; warnings: readonly AgentProfileMarkdownWarning[] } | null; drafted?: string | null; proposal?: ProposalRef | null; draftKey?: string; onCancel?: () => void; initialSection?: ProfileEditorSection; groupId?: string | null; actions?: ReactNode; onSaved: (profile: AgentProfile) => void }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const away = useHostAway() !== null
  useKeepsInView()
  const formId = useId()
  const installed = useLastReached(useInstalledAgents())
  const agentDefaultModels = useCore((s) => s.chatSettings?.agentDefaultModels)
  const draft = useAgentProfileDraft(profile, seed, template?.id, startingAgent(installed), copyFrom, draftKey)
  const { fields, setFields, replaceBaseline } = draft
  // Until its first save the page is only the form: what the other sections hold needs a saved agent,
  // so they are left out rather than shown as waiting for one.
  const creating = profile === null
  const [moreOpen, setMoreOpen] = useState(() => Boolean(imported || copyFrom))
  const [picked, setSection] = useState<ProfileEditorSection | null>(initialSection ?? null)
  const [panel, setPanel] = useState<'basics' | 'model' | 'tools' | 'collaboration'>('basics')
  const content = useRef<HTMLDivElement>(null)
  const instructionDialog = useRef<HTMLDialogElement>(null)
  const instructionText = useRef<HTMLTextAreaElement>(null)
  const [saved, setSaved] = useState(false)
  const profiles = useCore((state) => state.agentProfiles)
  const squads = useCore((state) => state.squads)
  const groups = useCore((state) => state.agentGroups)
  const groupIndex = groups.findIndex((group) => group.id === (profile ? profile.groupId : groupId))
  const groupName = groups[groupIndex]?.name ?? null
  const repos = useCore((state) => state.skillRepos)
  // Only once the library has loaded: before, every picked skill would read as gone.
  const skillsMissing = repos.length > 0 && !!fields.skills?.some((ref) => !repos.some((repo) => repo.id === ref.repo && repo.skills.some((skill) => skill.name === ref.skill && skill.problem === null)))
  const servers = useCore((state) => state.mcpServers)
  const provider = useCore((state) => state.modelProviders.find((item) => item.id === fields.modelProvider) ?? null)
  const hasProviders = agentDescriptor(fields.agent).capabilities.modelProviders.length > 0
  const modeSupported = useLastReached(useProfileDelegationModeSupported())
  const permissionsSupported = useLastReached(useAgentPermissionsSupported())
  const coordinatorSupported = useLastReached(useAgentCoordinatorSupported())
  const codingRulesEnabled = useCodingRulesEnabled()
  // A face can be changed only on a core that keeps it.
  const faces = useLastReached(useAgentAvatarSupported())
  // A new agent has no id to draw its face from yet: it gets a random one now, which the user may
  // change and which is saved with it, so the face seen here is the one it keeps.
  const [faceKey] = useState(() => crypto.randomUUID())
  const [newFace] = useState(() => randomAvatar())
  const homes = useLastReached(useAgentHomeSupported())
  const patrols = useLastReached(useAgentPatrolSupported())
  // The agent as core has it now, which names its home conversation once one is open.
  const home = useCore((state) => { const current = profile ? state.agentProfiles[profile.id] : null; return current ? agentHome(current, state.conversations) : null })
  // Left out where the agent never had any, so a form opened and closed again is not a change.
  const setProjects = (paths: string[]) => {
    const { projectPaths: _none, ...rest } = fields
    setFields(paths.length > 0 || profile?.projectPaths ? { ...rest, projectPaths: paths } : rest)
  }
  const channels = useChannels()
  // A core that tells one that only reads to read takes any agent kind for it.
  const readsByInstruction = useLastReached(useReadsByInstruction())
  const readOnlyUnsupported = !readsByInstruction && !forChannels(fields) && fields.capability !== 'develop' && !agentSupportsReadOnly(fields.agent)
  const { catalog, refreshing, refreshFailed, refresh } = useAgentCatalogState(readOnlyUnsupported ? null : fields.agent, true, provider, fields.modelProvider)
  const quickPreference = useHostPreferences((state) => state.quickModels[fields.agent])
  const [modelPending, setModelPending] = useState(Boolean(template && !fields.model && !fields.effort))
  // Only check imported model/effort while still targeting the imported engine/provider; if a
  // restored draft already switched engines, checking baseline against the new catalog would
  // wipe a valid model from the imported baseline.
  const [importedModelCheck, setImportedModelCheck] = useState(Boolean(
    imported && (seed?.model || seed?.effort)
    && fields.agent === seed?.agent
    && (fields.modelProvider ?? null) === (seed?.modelProvider ?? null)
  ))
  useEffect(() => {
    if (!template || !modelPending || catalog === undefined) return
    setFields((current) => ({ ...current, ...agentProfileTemplateModel(template, current.agent, catalog, provider?.smallModel ?? quickPreference, Boolean(provider)) }))
    setModelPending(false)
  }, [template, modelPending, catalog, provider, quickPreference])
  useEffect(() => {
    if (!importedModelCheck || readOnlyUnsupported || catalog === undefined) return
    setImportedModelCheck(false)
    if (!catalog?.models.length) return
    replaceBaseline((current) => {
      if (!current.model && !current.effort) return current
      const matched = current.model
        ? catalog.models.find((item) => item.id === current.model)
        : catalog.models.find((item) => item.isDefault) ?? catalog.models[0]
      if (!matched) return { ...current, model: null, effort: null }
      if (current.effort && !matched.efforts.includes(current.effort)) return { ...current, effort: null }
      return current
    })
  }, [importedModelCheck, readOnlyUnsupported, catalog, replaceBaseline])
  const nameBeforeEdit = useRef('')
  const lastNameInput = useRef<HTMLInputElement | null>(null)
  const form = useRef<HTMLFormElement>(null)
  const usage = useRef<HTMLElement>(null)
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const [trying, setTrying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // tryIt: then start a conversation with it, its first question written for the user to send.
  const save = async (tryIt = false) => {
    if (away || modelPending || importedModelCheck || readOnlyUnsupported || platformUnsupported || saving.current) return
    if (!fields.name.trim()) {
      setError(t('ProfileEditor.nameRequired'))
      const last = lastNameInput.current
      if (last?.offsetWidth) last.focus()
      else {
        const root = form.current?.closest('.agent-profiles-page')
        const inputs = root?.querySelectorAll<HTMLInputElement>('.profile-inline-name, .profile-editor-identity input')
        Array.from(inputs ?? []).find((input) => input.offsetWidth)?.focus()
      }
      return
    }
    const parsed = AgentProfileFields.safeParse(permissionsSupported ? { ...fields, permissions: fields.permissions ?? null } : fields)
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? ''); return }
    // Allowing everything, and memory taking effect at once, are said out loud once more before they
    // take effect, however they got into the form: picked here, copied from another agent or read
    // from a file. Opening a chat platform is said where its connection is opened (AgentChannels).
    // Turned down, the form stays as it is.
    const opening = newlyAllowed(profile, parsed.data)
    if (permissionsSupported && opening.bypass && !await askConfirm({
      message: t('AgentPermissions.confirmEverything', { name: parsed.data.name }) + (opening.memory ? t('AgentPermissions.confirmMemory') : ''), confirm: t('ChatPlan.allowEverything')
    })) return
    if (permissionsSupported && opening.memory && !opening.bypass && !await askConfirm({
      message: t('AgentPermissions.confirmMemoryOnly', { name: parsed.data.name }), confirm: t('AgentPermissions.memoryDirect')
    })) return
    // Coming to only coordinate changes where its conversations work and what it takes, said once;
    // going back to doing the work itself is not asked about.
    if (coordinatorSupported && newlyCoordinating(profile, parsed.data) && !await askConfirm({
      message: t('AgentCoordinator.confirm', { name: parsed.data.name }), confirm: t('ProfileEditor.dispatchOnly')
    })) return
    if (saving.current || !form.current) return
    saving.current = true
    setBusy(true)
    setTrying(tryIt)
    setError(null)
    const made = { ...parsed.data, ...(!profile && faces && !parsed.data.avatar ? { avatar: newFace } : {}) }
    const accepted = !profile && proposal ? await acceptProposal(host, proposal, { kind: 'agent', fields: made }) : null
    const saved = !profile && proposal ? accepted?.kind === 'agent' ? accepted.profile : null
      : await perform((rpc) => rpc.call('agentProfiles.save', { ...made, ...(profile ? { id: profile.id } : groupId ? { groupId } : {}) }))
    saving.current = false
    if (saved) {
      coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [saved.id]: saved } }))
      if (faces && (saved.avatar?.mascot !== profile?.avatar?.mascot || saved.avatar?.color !== profile?.avatar?.color)) rememberAvatarStyle(saved.avatar)
      draft.commit(saved, saved.id)
    }
    if (!form.current) return
    setBusy(false)
    if (!saved) { setError(useWindow.getState().error); return }
    setSaved(true)
    if (creating) setSection('config')
    onSaved(saved)
    if (!tryIt) return
    // Into the new conversation's own input, only where nothing written there would be added to.
    const slot = newConversationSlot(host, hostKeys())
    if (!composerDraft(slot).text.trim()) insertIntoComposer(slot, { text: t('ProfileEditor.tryPrompt'), images: [] })
    newAgentConversation(host, saved.id)
  }
  const agents = installed.includes(fields.agent) ? installed : [fields.agent, ...installed]
  const channelsSupported = useLastReached(useChannelsSupported())
  const audience = fields.audience ?? 'user'
  const toChannels = audience === 'channels'
  const channelsEnabled = audience !== 'user'
  // Open on a connection of its, which is the user's choice for each (ChannelFields.open): there it
  // runs as it does anywhere else. Locked down on all, an agent that only answers on chat platforms
  // has no tools, mode or memory of its own to set.
  const channelOpen = useLastReached(useChannelOpenSupported())
  const ownedChannels = channels.filter((channel) => channel.profileId === profile?.id)
  const opened = channelOpen && ownedChannels.some((channel) => channelOpenings(channel).includes(true))
  const lockedDown = toChannels && !opened
  const antumiMcp = agentDescriptor(fields.agent).capabilities.antumiMcp !== false
  const targets = [
    {
      field: 'callableProfiles', label: t('ProfileEditor.callable'), empty: t('ProfileEditor.noAgents'),
      records: profiles, available: Object.values(profiles).filter((item) => item.archivedAt === null && !forChannels(item) && takesWork(item) && item.id !== profile?.id)
    },
    {
      field: 'callableSquads', label: t('ProfileEditor.callableTeams'), empty: t('ProfileEditor.noTeams'),
      records: squads, available: Object.values(squads).filter((item) => item.archivedAt === null)
    }
  ] as const
  // Agents it may call under their groups' names; teams have no groups.
  const targetSections = (field: (typeof targets)[number]['field'], available: readonly { id: string; name: string; groupId?: string | null }[]) =>
    field === 'callableProfiles' ? groupSections(available, (item) => item.groupId, groups, t('AgentGroups.ungrouped')) : [{ id: field, label: null, items: available }]
  const targetGroups = antumiMcp ? targets.map((group) => {
    const selected = fields[group.field] ?? []
    const missing = selected.filter((id) => !group.available.some((item) => item.id === id))
    return { ...group, selected, missing }
  }) : []
  // Adds or drops a run of targets at once; what is past the limit stays unselected.
  const withTargets = (selected: readonly string[], ids: readonly string[], on: boolean) =>
    on ? [...selected, ...ids.filter((id) => !selected.includes(id))].slice(0, MAX_CALLABLE_TARGETS) : selected.filter((id) => !ids.includes(id))
  // Connecting it is what lets it answer there, and taking its last connection off gives it back to
  // the user alone. Saved at once, as connections are; the page is clean then (the fieldset below).
  const useOn = async (next: 'user' | 'both') => {
    if (!profile) return false
    const saved = await perform((rpc) => rpc.call('agentProfiles.save', { ...fields, audience: next, id: profile.id }))
    if (!saved) return false
    coreOf(host).setState((state) => ({ agentProfiles: { ...state.agentProfiles, [saved.id]: saved } }))
    draft.commit(saved, saved.id)
    onSaved(saved)
    return true
  }
  // An agent for a chat platform is one its agent kind can run on each of its connections as set.
  const opens = channelOpen ? ownedChannels.flatMap((channel) => channelOpenings(channel)) : null
  const blocker = channelsEnabled ? channelBlocker(fields, opens) : null
  const platformUnsupported = blocker !== null
  const problem = error ?? (blocker ? channelBlockerText(blocker, channelOpen) : readOnlyUnsupported ? t('AgentTemplates.readOnlyUnsupported') : null)
  // Who has a memory is core's to say, a conversation at a time (docs/ARCHITECTURE.md, 智能体记忆);
  // this only leaves out a page that would stay empty. A saved agent's conversations have one
  // except those a chat platform opens locked down, and an agent that only answers there locked
  // down has no others. core still keeps and lists one for it, should it come to work for the user.
  const memoryOn = useLastReached(useAgentMemorySupported()) && (!forChannels(profile ?? fields) || opened)
  const remembering = memoryOn ? profile : null
  const memory = useAgentMemories(remembering?.id ?? null)
  const waiting = memory?.memories.filter((each) => each.status === 'pending').length ?? 0
  const memoryCount = !remembering ? t('ProfileEditor.afterSaving') : !memory ? '' : !memory.enabled ? t('ProfileEditor.memoryOff')
    : t('ProfileEditor.memoryCount', { count: memory.memories.length - waiting })
  // What it has on its hands is read from what is saved, so an agent being made has none to show.
  const workSupported = useLastReached(useAgentWorkSupported())
  const working = workSupported ? profile : null
  // Read while the page is open: its work, its routines' runs and its threads on chat platforms.
  const work = useAgentWork(working?.id ?? null, true)
  // The same line its card and its pinned row have.
  const now = useNow(60_000)
  const facts = useAgentFacts(profile)
  const threads = work?.threads ?? []
  const threadsWaiting = threads.filter((thread) => thread.awaiting).length
  // What the user lets it do, wherever it runs. An agent that only reads has no mode to be held to.
  const develops = fields.capability === 'develop'
  // One that only reads has a mode of its own on a core that holds it to reading by its instructions.
  const holdsMode = develops || readsByInstruction
  const mode = agentMode(fields)
  const direct = savesMemoryDirectly(fields)
  // What this core has come to read beyond the mode and the memory: offered once there is an entry that reads it.
  const routineProfiles = useLastReached(useCore((state) => state.rpc?.features.includes('routine-profiles') ?? false))
  const offers = { unattendedDelegation: routineProfiles && antumiMcp }
  const delegating = delegatesUnattended(fields)
  // How it works, for a developing agent of the user's own: doing the work too, or coordinating only.
  const workModes = coordinatorSupported && develops && !toChannels
  const coordinating = workModes && coordinatesNow(fields)
  // Left out where the agent never had it, so picking it and back again is no change.
  const setCoordinating = (on: boolean) => {
    const { coordinator: _none, ...rest } = fields
    setFields(on || profile?.coordinator !== undefined ? { ...rest, coordinator: on } : rest)
  }
  const inheritCodingRules = fields.inheritCodingRules !== false
  const setInheritCodingRules = (on: boolean) => {
    const { inheritCodingRules: _none, ...rest } = fields
    setFields(!on || profile?.inheritCodingRules !== undefined ? { ...rest, inheritCodingRules: on } : rest)
  }
  const coordinatorHint = coordinating ? [
    t('AgentCoordinator.coordinatesHint'),
    ...(offers.unattendedDelegation && !delegating ? [t('AgentCoordinator.unattendedHint')] : [])
  ].join('') : null
  const widest = unattendedPermission(fields.agent, 'bypass', Object.keys(agentDescriptor(fields.agent).modes))
  const ownBypass = 'bypass' in agentDescriptor(fields.agent).modes
  const modeShown = permissionsSupported && holdsMode && !lockedDown
  const modeSummary = !permissionsSupported || !mode ? null : mode === 'bypass' && !ownBypass ? t('ChatPlan.allowEverything') : modeLabel(fields.agent, mode)
  const memoryWriteShown = permissionsSupported && memoryOn
  const memorySummary = [memoryCount, memoryWriteShown && direct && t('AgentPermissions.memoryDirect')].filter(Boolean).join(' · ')
  const routines = useCore((state) => profile ? state.routines.filter((routine) => routine.target.kind === 'profile' && routine.target.profileId === profile.id).length : 0)
  const shown = agentPageSections({
    home: homes, work: workSupported, routines: routineProfiles, channels: channelsSupported, memory: memoryOn
  })
  const configDetail = lockedDown ? t('ProfileEditor.platformOnly')
    : [t(fields.capability === 'develop' ? 'ProfileEditor.develops' : 'ProfileEditor.readOnly'), coordinating && t('ProfileEditor.dispatchOnly'), modeSummary].filter(Boolean).join(' · ')
  const homeDetail = toChannels ? t('ProfileEditor.platformOnly') : !profile ? t('ProfileEditor.afterSaving') : home ? conversationState(home).label : t('ProfileEditor.homeNone')
  const status = working ? agentStatus(working.id, facts, now) : null
  const workDetail = status?.text ?? t('ProfileEditor.afterSaving')
  const routinesDetail = toChannels ? t('ProfileEditor.platformOnly') : !profile ? t('ProfileEditor.afterSaving') : routines > 0 ? t('ProfileEditor.routineCount', { count: routines }) : t('ProfileEditor.none')
  const channelsDetail = !profile ? t('ProfileEditor.afterSaving')
    : [ownedChannels.length > 0 ? t('ProfileEditor.connectionCount', { count: ownedChannels.length }) : t('ProfileEditor.none'), threadsWaiting > 0 && t('ProfileEditor.workWaiting', { count: threadsWaiting })].filter(Boolean).join(' · ')
  const nav: Record<ProfileEditorSection, { title: string; detail: string; icon: typeof PersonIcon; waiting?: number }> = {
    config: { title: t('ProfileEditor.config'), detail: configDetail, icon: SlidersIcon },
    home: { title: t('AgentHome.title'), detail: homeDetail, icon: ChatIcon },
    work: { title: t('ProfileEditor.work'), detail: workDetail, icon: BoardIcon },
    routines: { title: t('ProfileEditor.routines'), detail: routinesDetail, icon: ClockIcon },
    channels: { title: t('ProfileEditor.channels'), detail: channelsDetail, icon: GroupChatIcon },
    memory: { title: t('ProfileEditor.memory'), detail: memorySummary, icon: BookmarkIcon, waiting }
  }
  const sections = shown.map((id) => ({ id, ...nav[id] }))
  const section = creating ? 'config' : agentPageSection(shown, picked)
  // Where an ability that needs it used elsewhere points: the setting that turns it on.
  const showUsage = () => { setSection('channels'); requestAnimationFrame(() => usage.current?.scrollIntoView({ block: 'start' })) }
  const usagePointer = (text: string) => <p className="profile-editor-note">{text}<button type="button" className="link-button" onClick={showUsage}>{t('ProfileEditor.goTo', { section: t('ProfileEditor.channels') })}</button></p>
  // A field's name with its why behind an info icon, so the form reads as a list of choices.
  const named = (text: string, tip?: string | null) => <span className="profile-editor-label">{text}{tip && <InfoTip text={tip} />}</span>
  const capabilityTip = t(fields.capability !== 'develop' ? (readsByInstruction ? 'AgentTemplates.readOnlyByInstructionHint' : 'AgentTemplates.readOnlyHint')
    : permissionsSupported ? 'AgentPermissions.developHint' : !modeSupported || !fields.delegationMode ? 'AgentTemplates.developHint' : fields.delegationMode === 'bypass' ? 'AgentTemplates.developBypassHint' : 'AgentTemplates.developModeHint')
  const modeTip = !mode ? t(develops ? 'AgentPermissions.modeUnsetHint' : 'AgentPermissions.modeUnsetReadOnly')
    : t(mode !== 'bypass' ? 'AgentPermissions.modeHeldHint' : ownBypass ? 'AgentPermissions.modeBypassHint' : 'AgentPermissions.modeBypassAnsweredHint', { agent: agentLabel(fields.agent), mode: widest ? modeLabel(fields.agent, widest) : '' })
  const discard = async () => {
    if (!draft.dirty || !await askConfirm({ message: t('ProfileEditor.discardQuestion'), confirm: t('ProfileEditor.discard'), danger: true })) return
    draft.reset()
    if (imported && (seed?.model || seed?.effort)) setImportedModelCheck(true)
    setError(null)
    setSaved(false)
  }
  const capability = fields.capability ?? 'readOnly'
  const setCapability = (value: 'readOnly' | 'develop') => { if (value !== capability) setFields(withCapability(fields, value, permissionsSupported)) }
  // Drafting again from the same words: asked of the agent and provider the form is on now first.
  const rpc = useCore((state) => state.rpc)
  const draftSupported = useLastReached(useCore((state) => state.rpc?.features.includes('agent-profile-draft') ?? false))
  const quickModels = useHostPreferences((state) => state.quickModels)
  const lastDraft = useRef(drafted && seed ? draftedText(seed) : null)
  const [redrafting, setRedrafting] = useState<{ asking: boolean; failure: DraftFailure | null }>({ asking: false, failure: null })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const redraft = async () => {
    const previous = lastDraft.current
    if (!rpc || !drafted || !previous || redrafting.asking) return
    if (redraftOverwrites(fields, previous) && !await askConfirm({ message: t('ProfileEditor.redraftOverwrite'), confirm: t('ProfileEditor.redraft') })) return
    setRedrafting({ asking: true, failure: null })
    const outcome = await requestAgentProfileDraft(rpc, drafted, draftAskers({ agent: fields.agent, modelProvider: fields.modelProvider ?? null, providerSmallModel: provider?.smallModel }, installed, quickModels))
    if (!mounted.current) return
    if (!('draft' in outcome)) { setRedrafting({ asking: false, failure: outcome.failure }); return }
    setRedrafting({ asking: false, failure: null })
    setFields((current) => redrafted(current, previous, outcome.draft, (each, value) => withCapability(each, value, permissionsSupported)))
    lastDraft.current = draftedText(outcome.draft)
  }
  // How it asks before acting, said in the folded settings' one-line summary where it has a say.
  const legacyModeShown = modeSupported && !permissionsSupported && !lockedDown && develops
  const asking = lockedDown ? null
    : modeShown ? (mode ? t('ProfileEditor.askMode', { mode: modeSummary ?? '' }) : t('ProfileEditor.askFollows'))
    : legacyModeShown ? (fields.delegationMode ? t('ProfileEditor.askMode', { mode: modeLabel(fields.agent, fields.delegationMode) }) : t('ProfileEditor.askFollows'))
    : null
  const modelName = catalog?.models.find((item) => item.id === fields.model)?.label ?? fields.model
  const callable = (field: (typeof targets)[number]['field']) => { const group = targetGroups.find((each) => each.field === field); return group ? group.selected.length - group.missing.length : 0 }
  const helpers = { agents: callable('callableProfiles'), teams: callable('callableSquads') }
  const dispatchWarning = dispatchesToNobody(coordinating, helpers)
  const targetsMissing = targetGroups.some((group) => group.missing.length > 0)
  const needsAttention = creating && (targetsMissing || dispatchWarning || readOnlyUnsupported || blocker !== null || skillsMissing)
  useEffect(() => { if (needsAttention) setMoreOpen(true) }, [needsAttention])
  // A new agent for the user's own use can be tried at once; one only for chat platforms cannot.
  const tries = creating && !forChannels(fields)
  const saveBlocked = away || busy || modelPending || importedModelCheck || readOnlyUnsupported || platformUnsupported
  const createNote = draft.dirty && (copyFrom || imported || drafted) ? 'ProfileEditor.unsavedNewDiscarded' : draft.dirty && !draft.persisted ? 'ProfileEditor.draftMemory' : tries && !proposal ? 'ProfileEditor.createHint' : 'ProfileEditor.saveHint'
  const sameAsAgent = t('ProfileEditor.sameAsAgent', { agent: agentLabel(fields.agent) })
  const whenField = <div className="squad-field">
    <div className="profile-editor-field-head" data-hint=""><label htmlFor={`${formId}-description`} className="profile-editor-label">{t('ProfileEditor.when')}</label><small>{t('ProfileEditor.whenHint')}</small></div>
    <textarea id={`${formId}-description`} className="input" rows={2} maxLength={2000} value={fields.description ?? ''} onChange={(event) => setFields({ ...fields, description: event.target.value })} />
  </div>
  const runnerRow = <>
    <SettingRow id={`${formId}-model`} label={t(creating ? 'ProfileEditor.createRoute' : 'ProfileEditor.engineRoute')} hint={creating ? agentLabel(fields.agent) : t('ProfileEditor.engineRouteHint')} tip={[lockedDown ? t('AgentProfiles.channelsRunHint') : null, template ? t('AgentTemplates.modelHint') : null, agentDescriptor(fields.agent).capabilities.keepsOwnMemory ? t('AgentProfiles.engineOwnMemory', { agent: agentLabel(fields.agent) }) : null].filter(Boolean).join(' ') || null}>
      <AgentRoutePicker agent={fields.agent} agents={agents} remember={!creating} onAgent={(agent) => { setImportedModelCheck(false); setFields({ ...fields, agent, model: null, effort: null, modelProvider: null, ...(permissionsSupported ? {} : { delegationMode: fields.delegationMode && delegationModes(agent).includes(fields.delegationMode) ? fields.delegationMode : null }) }); setModelPending(Boolean(template)) }}
        agentBlocker={(agent) => channelsEnabled && channelAgentChoices(fields, [agent], opens)[0]?.blocker ? t(ownedChannels.length > 0 ? 'ProfileEditor.agentUnfitForConnections' : 'labels.agentNoLockdown') : null}
        catalog={catalog} choice={{ model: fields.model ?? undefined, effort: fields.effort ?? undefined }} defaultSelection={agentDefaultModelChoice(fields.agent, fields.modelProvider, agentDefaultModels, catalog)} modelProvider={fields.modelProvider ?? null} size="field" disabled={busy} onRefresh={busy || readOnlyUnsupported ? undefined : refresh} refreshing={refreshing} refreshFailed={refreshFailed}
        onProvider={hasProviders ? (modelProvider) => { setImportedModelCheck(false); setFields({ ...fields, modelProvider, model: null, effort: null }); setModelPending(Boolean(template)) } : undefined}
        onChange={(choice) => { setImportedModelCheck(false); setModelPending(false); setFields({ ...fields, model: choice.model ?? null, effort: choice.effort ?? null }) }} />
    </SettingRow>
    {blocker && <p className="modal-error" role="alert">{channelBlockerText(blocker, channelOpen)}</p>}
    {lockedDown && <p className="profile-editor-note">{t('ProfileEditor.channelToolsNotice')}</p>}
  </>
  const abilityRows = !lockedDown && <>
    {/* A selection kept for an agent that cannot take skills would read as working: it is kept, not shown. */}
    {agentDescriptor(fields.agent).capabilities.skills
      ? <ListRow label={t('AgentProfiles.skills')} hint={t('ProfileEditor.skillsHint')} value={fields.skills == null ? sameAsAgent : fields.skills.length > 0 ? t('ProfileEditor.selectedCount', { count: fields.skills.length }) : t('ProfileEditor.noneSelected')} open={!creating || skillsMissing}>
        <p className="muted">{t('AgentTemplates.toolsHint')}</p>
        <label className="agent-profile-check"><input type="checkbox" checked={fields.skills == null} onChange={(event) => setFields({ ...fields, skills: event.target.checked ? null : [] })} />{sameAsAgent}</label>
        {fields.skills != null && <GroupedChecklist groups={skillGroups(repos)} selected={fields.skills.map(skillId)} searchLabel={t('AgentProfiles.searchSkills')} onChange={(ids) => setFields({ ...fields, skills: skillRefs(ids, repos, fields.skills ?? []) })} />}
      </ListRow>
      : <ListRow label={t('AgentProfiles.skills')} hint={t('ProfileEditor.skillsHint')} value={t('AgentProfiles.skillsUnsupportedShort')}>
        <p className="muted">{t('AgentProfiles.skillsUnsupported', { agent: agentLabel(fields.agent) })}</p>
      </ListRow>}
    {antumiMcp && <ListRow open={!creating} label="MCP" hint={t('ProfileEditor.mcpHint')} value={fields.mcpServers == null ? sameAsAgent : fields.mcpServers.length > 0 ? t('ProfileEditor.selectedCount', { count: fields.mcpServers.length }) : t('ProfileEditor.noneSelected')}>
      <p className="muted">{t('AgentTemplates.toolsHint')}</p>
      <label className="agent-profile-check"><input type="checkbox" checked={fields.mcpServers == null} onChange={(event) => setFields({ ...fields, mcpServers: event.target.checked ? null : [] })} />{sameAsAgent}</label>
      {fields.mcpServers != null && <GroupedChecklist groups={[{ id: 'mcp', label: '', items: servers.map((server) => ({ id: server.name, label: server.name })) }]} selected={fields.mcpServers} searchLabel={t('AgentProfiles.searchMcp')} onChange={(mcpServers) => setFields({ ...fields, mcpServers })} />}
    </ListRow>}
  </>
  const helpShown = targetsMissing || (!lockedDown && (targetGroups.length > 0 || workModes))
  const help = helpSummary({ ...helpers, coordinating, away: delegating && !lockedDown })
  const permissions = <>
    {legacyModeShown && <SettingRow id={`${formId}-delegation-mode`} label={t('ProfileEditor.ask')} hint={t('ProfileEditor.askHint')}>
      <ChatPicker label={t('ProfileEditor.ask')} value={fields.delegationMode ?? CALLER_MODE} placeholder="" size="field" placement="below"
        options={[{ value: CALLER_MODE, label: t('AgentProfiles.delegationModeCaller') }, ...modeOptions(fields.agent, delegationModes(fields.agent))]}
        onChange={(value) => setFields({ ...fields, delegationMode: delegationModes(fields.agent).find((mode) => mode === value) ?? null })} />
    </SettingRow>}
    {modeShown && <SettingRow id={`${formId}-mode`} label={t('ProfileEditor.ask')} hint={t('ProfileEditor.askHint')} tip={modeTip}>
      <ChatPicker label={t('ProfileEditor.ask')} value={mode ?? CALLER_MODE} placeholder="" size="field" placement="below"
        options={[{ value: CALLER_MODE, label: t('AgentPermissions.modeUnset'), description: t(develops ? 'AgentPermissions.modeUnsetHint' : 'AgentPermissions.modeUnsetReadOnly') }, ...modeOptions(fields.agent, heldModes(fields.agent)),
          ...(ownBypass ? modeOptions(fields.agent, ['bypass']) : widest ? [{ value: 'bypass', label: t('ChatPlan.allowEverything'), description: t('AgentPermissions.bypassAnswered', { mode: modeLabel(fields.agent, widest) }) }] : [])]}
        onChange={(value) => setFields(withMode(fields, [...heldModes(fields.agent), 'bypass' as const].find((each) => each === value) ?? null))} />
    </SettingRow>}
  </>
  const collaboration = <>
    {helpShown && <ListRow label={t('ProfileEditor.help')} hint={t('ProfileEditor.helpHint')} value={help ?? t('ProfileEditor.helpNone')} warn={dispatchWarning} open={!creating || targetsMissing || dispatchWarning}>
      <div className="profile-editor-help">
        {workModes && <SettingRow id={`${formId}-work-mode`} label={t('ProfileEditor.dispatchOnly')} hint={t('ProfileEditor.workModeHint')} tip={coordinatorHint ?? t('AgentCoordinator.coordinatesHint')} fit>
          <Toggle labelId={`${formId}-work-mode`} checked={coordinating} onChange={setCoordinating} />
        </SettingRow>}
        {dispatchWarning && <p className="profile-editor-warning" role="status"><WarningIcon /><span>{t('ProfileEditor.dispatchNobody')}</span></p>}
        {targetGroups.filter((group) => !lockedDown || group.missing.length > 0).map(({ field, label, empty, records, available, selected, missing }) => <div key={field} className="profile-editor-targets" role="group" aria-labelledby={`${formId}-${field}`}>
          <div className="profile-editor-targets-head">
            <strong id={`${formId}-${field}`}>{label}</strong>
            {!lockedDown && available.length > 1 && <div className="profile-editor-bulk">
              <button type="button" className="link-button" onClick={() => setFields({ ...fields, [field]: withTargets(selected, available.map((item) => item.id), true) })}>{t('ProfileEditor.selectAllTargets')}</button>
              <button type="button" className="link-button" disabled={selected.length === missing.length} onClick={() => setFields({ ...fields, [field]: withTargets(selected, available.map((item) => item.id), false) })}>{t('ProfileEditor.selectNoTargets')}</button>
              {selected.length >= MAX_CALLABLE_TARGETS && available.some((item) => !selected.includes(item.id)) && <span className="muted" role="status">{t('ProfileEditor.targetLimit', { count: MAX_CALLABLE_TARGETS })}</span>}
            </div>}
          </div>
          {!lockedDown && available.length === 0 && <p className="muted">{empty}</p>}
          <div className="profile-editor-targets-list">
            {missing.map((id) => <label key={id} className="agent-profile-check"><input type="checkbox" checked onChange={() => setFields({ ...fields, [field]: selected.filter((each) => each !== id) })} />{t('ProfileEditor.unavailableTarget', { name: records[id]?.name ?? id })}</label>)}
            {!lockedDown && targetSections(field, available).map((section) => <Fragment key={section.id}>
              {section.label && <p className="profile-editor-group-heading">{section.label}
                {section.items.length > 1 && (() => {
                  const ids = section.items.map((item) => item.id)
                  const all = ids.every((id) => selected.includes(id))
                  return <button type="button" className="link-button" onClick={() => setFields({ ...fields, [field]: withTargets(selected, ids, !all) })}>{t(all ? 'ProfileEditor.clearGroup' : 'ProfileEditor.selectGroup')}</button>
                })()}
              </p>}
              {section.items.map((item) => <label key={item.id} className="agent-profile-check"><input type="checkbox" checked={selected.includes(item.id)} onChange={(event) => setFields({ ...fields, [field]: event.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id) })} />{item.name}</label>)}
            </Fragment>)}
          </div>
        </div>)}
        {permissionsSupported && offers.unattendedDelegation && !lockedDown && <SettingRow id={`${formId}-unattended`} label={t('ProfileEditor.unattended')} hint={t('ProfileEditor.unattendedHint')} tip={t(delegating ? 'AgentPermissions.unattendedDelegationOnHint' : 'AgentPermissions.unattendedDelegationOffHint')} fit>
          <Toggle labelId={`${formId}-unattended`} checked={delegating} onChange={(on) => setFields(withUnattendedDelegation(fields, on))} />
        </SettingRow>}
      </div>
    </ListRow>}
  </>
  const rules = <>
    {codingRulesEnabled && !lockedDown && <SettingRow id={`${formId}-coding-rules`} label={t('CodingRules.profileInherit')} hint={t('ProfileEditor.codingRulesHint')} tip={t(inheritCodingRules ? 'CodingRules.profileInheritOnHint' : 'CodingRules.profileInheritOffHint')} fit>
      <Toggle labelId={`${formId}-coding-rules`} checked={inheritCodingRules} onChange={setInheritCodingRules} />
    </SettingRow>}
  </>
  const panels = [
    { id: 'basics', icon: PersonIcon, label: t('ProfileEditor.basics'), show: true, warn: false },
    { id: 'model', icon: ShieldCheckIcon, label: t('ProfileEditor.modelPermissions'), show: true, warn: readOnlyUnsupported || !!blocker },
    { id: 'tools', icon: PuzzleIcon, label: t('ProfileEditor.skillsTools'), show: !lockedDown, warn: skillsMissing },
    { id: 'collaboration', icon: SquadIcon, label: t('ProfileEditor.collaboration'), show: helpShown, warn: targetsMissing || dispatchWarning }
  ] as const
  const activePanel = panels.some((item) => item.id === panel && item.show) ? panel : 'basics'
  useEffect(() => { if (content.current) content.current.scrollTop = 0 }, [section, activePanel])
  // The new-agent form keeps its advanced options together.
  const summary = runtimeSummary({ agent: agentLabel(fields.agent), model: modelName, asking })
  const more = (body: ReactNode) => <section className="profile-editor-more" data-open={moreOpen || undefined}>
    <button type="button" className="profile-editor-more-head" aria-expanded={moreOpen} aria-controls={`${formId}-more`} onClick={() => setMoreOpen(!moreOpen)}>
      <strong>{t('ProfileEditor.moreSettings')}</strong>
      <span className="profile-editor-more-summary" title={moreOpen ? undefined : summary}>{moreOpen ? null : summary}</span>
      <ChevronDownIcon />
    </button>
    <div id={`${formId}-more`} className="profile-editor-more-body" hidden={!moreOpen}>{body}</div>
  </section>
  // A new agent is asked in two cards whether it may change files; a saved one has it as a row, with
  // the other settings it is changed among.
  const capabilityError = readOnlyUnsupported && <p className="modal-error" role="alert">{t('AgentTemplates.readOnlyUnsupported')}</p>
  const capabilityHelp = t(capability === 'develop' ? 'ProfileEditor.developHelp' : 'ProfileEditor.readOnlyHelp')
  const nameField = profile && <input className="profile-inline-name" aria-label={t('AgentProfiles.name')} title={t('ProfileEditor.rename')}
    disabled={busy} maxLength={60} value={fields.name} placeholder={profile.name}
    onFocus={(event) => {
      lastNameInput.current = event.currentTarget
      nameBeforeEdit.current = fields.name
      event.currentTarget.select()
    }}
    onChange={(event) => {
      setFields({ ...fields, name: event.target.value })
      if (error === t('ProfileEditor.nameRequired')) setError(null)
    }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Escape') {
        event.stopPropagation()
        setFields({ ...fields, name: nameBeforeEdit.current })
        if (error === t('ProfileEditor.nameRequired')) setError(null)
      } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        if (draft.dirty && !saveBlocked) form.current?.requestSubmit()
        return
      } else if (event.key !== 'Enter') return
      event.preventDefault()
      event.currentTarget.blur()
    }} />
  const avatar = profile && (faces
    ? <AvatarPicker id={profile.id} avatar={fields.avatar} disabled={busy} onChange={(avatar) => setFields({ ...fields, avatar })} />
    : <MascotAvatar id={profile.id} avatar={fields.avatar} />)
  return <>
    {profile && <AgentsPageHeader mark={avatar} title={nameField} hosted="named"
      actions={<>{!away && profile.archivedAt === null && !forChannels(profile) && <AgentChatActions id={profile.id} />}{actions}</>}
      back={onCancel && { label: t('AgentProfiles.roles'), labelled: true, onClick: onCancel }}
      description={[agentLabel(fields.agent), modelName, toChannels && t('ProfileEditor.platformOnly'), permissionsSupported && !lockedDown && mode === 'bypass' && t('ChatPlan.allowEverything'), groupName && t('AgentGroups.inGroup', { name: groupName })].filter(Boolean).join(' · ')} />}
    {profile && <dialog ref={instructionDialog} className="modal profile-instructions-dialog" aria-label={t('ProfileEditor.instructions')}>
      <h3>{t('ProfileEditor.instructions')}</h3>
      <textarea ref={instructionText} className="input" aria-label={t('ProfileEditor.instructions')} maxLength={20000} />
      <div className="modal-actions">
        <button type="button" className="button ghost" onClick={() => instructionDialog.current?.close()}>{t('ChatCommandSettings.cancel')}</button>
        <button type="button" className="button primary" onClick={() => {
          setFields({ ...fields, instructions: instructionText.current?.value ?? '' })
          instructionDialog.current?.close()
        }}>{t('ProfileEditor.updateDraft')}</button>
      </div>
    </dialog>}
    <EditorAway />
    <div className="squad-page-body profile-editor" data-creating={creating || undefined} onKeyDown={(event) => { if (event.target instanceof HTMLElement && event.target.closest('dialog')) return; if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); if (!busy && (draft.dirty || !profile)) event.currentTarget.querySelector('form')?.requestSubmit() } }}>
    <div className="profile-editor-layout">
      {profile && <aside className="profile-editor-sidebar">
        <div className="profile-editor-badge">
          <div className="agent-badge-band" data-tone={groupName ? groupIndex % 5 : undefined}><span title={groupName ?? undefined}>{groupName}</span></div>
          <span className="agent-badge-photo" data-state={status?.state} title={status?.text}>
            {avatar}
            {status?.waiting ? <span className="agent-badge-count">{status.waiting}</span> : status?.unread && <span className="agent-badge-unread" />}
          </span>
          {nameField}
          <p className="agent-profile-facts" title={agentLabel(fields.agent)}><AgentIcon agent={fields.agent} /><span>{modelName || t('ProfileEditor.defaultModel')}</span></p>
          <span className="squad-card-description">{fields.description || t('Squads.noDescription')}</span>
        </div>
        <nav className="profile-editor-nav" aria-label={t('ProfileEditor.navigation')}>
          {sections.map(({ id, title, detail, icon: Icon, waiting: count }) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)} title={detail} data-section={id}>
            <Icon /><strong>{title}</strong>
            {count ? <CountBadge count={count} role="img" aria-label={t('AgentMemories.callWaiting', { count })} title={t('AgentMemories.callWaiting', { count })} /> : null}
            {id === 'work' && status?.waiting ? <CountBadge count={status.waiting} role="img" aria-label={workDetail} /> : null}
            {id === 'routines' && routines > 0 && <small>{routines}</small>}
            {id === 'channels' && ownedChannels.length > 0 && <small>{ownedChannels.length}</small>}
            {id === 'memory' && !count && memory?.enabled && <small>{memory.memories.length}</small>}
          </button>)}
        </nav>
      </aside>}
      <div ref={content} className="profile-editor-content" data-tip-area="">
  <form hidden={section !== 'config' && section !== 'home'} ref={form} id={formId} className="profile-editor-fields" onInvalidCapture={(event) => { event.preventDefault(); setSection('config'); setPanel('basics'); setError(t('ProfileEditor.nameRequired')); const field = event.target; if (field instanceof HTMLElement) requestAnimationFrame(() => field.focus()) }}
    onSubmit={(event) => { event.preventDefault(); const submitter = event.nativeEvent instanceof SubmitEvent ? event.nativeEvent.submitter : null; void save(submitter instanceof HTMLElement && submitter.dataset.tryIt !== undefined) }}>
    <fieldset className="squad-fields" disabled={busy}>
    <div hidden={section !== 'config'} className="profile-editor-basics">
      {!creating && <>
        <div className="profile-editor-section-heading"><h3>{t('ProfileEditor.config')}</h3><p>{t(faces ? 'ProfileEditor.previewHint' : 'ProfileEditor.rename')}</p></div>
        <div className="profile-config-tabs">
          {panels.filter((item) => item.show).map(({ id, icon: Icon, label, warn }) => <button key={id} type="button" className="button ghost" aria-pressed={activePanel === id} onClick={() => setPanel(id)}><Icon />{label}{warn && <WarningIcon />}</button>)}
        </div>
      </>}
      <div className="profile-identity-fields" hidden={!creating && activePanel !== 'basics'}>
        {imported && <div className="agent-template-origin">
          <strong>{imported.sourceName ? t('AgentMarkdown.fromFile', { name: imported.sourceName }) : t('AgentMarkdown.fromMarkdown')}</strong>
          {imported.warnings.length > 0 && <ul>{imported.warnings.map((warning, index) => <li key={index}>{markdownWarningText(warning, at)}</li>)}</ul>}
        </div>}
        {creating && <div className="squad-field">
          <div className="profile-editor-field-head"><label htmlFor={`${formId}-name`} className="profile-editor-label">{t('AgentProfiles.name')}</label></div>
          <div className="profile-editor-identity">
            {faces
              ? <AvatarPicker id={faceKey} avatar={fields.avatar ?? newFace} disabled={busy} onChange={(avatar) => setFields({ ...fields, avatar })} />
              : <span className="profile-editor-avatar" aria-hidden="true"><AgentIcon agent={fields.agent} /></span>}
            <input id={`${formId}-name`} className="input" required autoFocus maxLength={60} value={fields.name} onChange={(event) => setFields({ ...fields, name: event.target.value })} />
          </div>
        </div>}
        {creating ? <div className="profile-create-route">{runnerRow}</div> : whenField}
        <div className="squad-field">
          <div className="profile-editor-field-head"><label htmlFor={`${formId}-instructions`} className="profile-editor-label">{t('ProfileEditor.instructions')}</label>{creating ? <small>{t('ProfileEditor.editable')}</small> : <button className="link-button" type="button" onClick={() => {
            if (instructionText.current) instructionText.current.value = fields.instructions ?? ''
            instructionDialog.current?.showModal()
            instructionText.current?.focus()
          }}>{t('ProfileEditor.expandEditor')}</button>}</div>
          <textarea id={`${formId}-instructions`} className="input" rows={6} maxLength={20000} value={fields.instructions ?? ''} onChange={(event) => setFields({ ...fields, instructions: event.target.value })} />
          {!creating && <small className="profile-instructions-size">{(fields.instructions ?? '').length} / 20000</small>}
          {drafted && <div className="profile-editor-origin">
            <span title={drafted}>{t('ProfileEditor.fromDescription', { text: drafted })}</span>
            {draftSupported && <button type="button" className="button ghost" disabled={redrafting.asking || away} onClick={() => void redraft()}>{redrafting.asking ? <><Spinner />{t('ProfileEditor.redrafting')}</> : <><RefreshIcon />{t('ProfileEditor.redraft')}</>}</button>}
          </div>}
          {redrafting.failure && <p className="modal-error" role="alert">{redrafting.failure.unsupported ? t('AgentDraft.unsupported', at) : t('AgentDraft.failed', { detail: redrafting.failure.detail })}</p>}
          {template && <p className="profile-editor-origin">{t('ProfileEditor.fromTemplate', { name: template.name })}</p>}
        </div>
      </div>
      {creating && !lockedDown && <div className="squad-field">
        <span id={`${formId}-capability`} className="profile-editor-label">{t('ProfileEditor.capability')}{!readOnlyUnsupported && <InfoTip text={capabilityTip} />}</span>
        <div className="profile-editor-capabilities" role="radiogroup" aria-labelledby={`${formId}-capability`}>
          {([['readOnly', ShieldCheckIcon, 'ProfileEditor.readOnly'], ['develop', PencilIcon, 'ProfileEditor.develops']] as const).map(([value, Icon, label]) =>
            <button key={value} type="button" role="radio" aria-checked={capability === value} className="profile-editor-capability" onClick={() => setCapability(value)}>
              <span className="profile-editor-capability-icon"><Icon /></span>
              <strong>{t(label)}</strong>
              <span className="profile-editor-capability-check" aria-hidden="true"><CheckIcon /></span>
            </button>)}
        </div>
        <small className="profile-editor-hint">{capabilityHelp}</small>
        {capabilityError}
      </div>}
      {creating ? more(<>{whenField}<div className="profile-editor-group">{abilityRows}{permissions}{collaboration}{rules}</div></>)
        : <>
          <div className="profile-editor-group" hidden={activePanel !== 'model'}>
            {runnerRow}
            {!lockedDown && <SettingRow id={`${formId}-capability`} label={t('ProfileEditor.capability')} hint={capabilityHelp} tip={readOnlyUnsupported ? null : capabilityTip} fit after={capabilityError}>
              <Segmented labelId={`${formId}-capability`} value={capability} options={[{ value: 'readOnly', label: t('ProfileEditor.readOnly') }, { value: 'develop', label: t('ProfileEditor.develops') }]} disabled={busy} onChange={setCapability} />
            </SettingRow>}
            {permissions}
            {rules}
          </div>
          {!lockedDown && <div className="profile-editor-group" hidden={activePanel !== 'tools'}>{abilityRows}</div>}
          {helpShown && <div className="profile-editor-group" hidden={activePanel !== 'collaboration'}>{collaboration}</div>}
      </>}
      {creating && (channelsSupported || routineProfiles || memoryOn) && <p className="profile-editor-later">{t('ProfileEditor.laterNote')}</p>}
    </div>
    {!creating && homes && <div hidden={section !== 'home'}>
      <section className="profile-editor-section">
        <div className="profile-editor-section-heading"><h3>{t('AgentHome.title')}<InfoTip text={`${t('AgentHome.hint')}${t('AgentHome.followsHint')}`} /></h3></div>
        {toChannels ? usagePointer(t('AgentHome.forChannels')) : <>
          {profile && <AgentHomeStatus profile={profile} />}
          {!profile ? <div className="agent-home-actions">
            <p className="muted" role="status">{t('ProfileEditor.afterSaving')}</p>
            <button type="button" className="button" disabled>{t('AgentHome.open')}</button>
          </div> : profile.archivedAt === null && <div className="agent-home-actions">
            <p className="muted" role="status">{home ? null : t('AgentHome.none')}</p>
            {home && <button type="button" className="button" onClick={() => void resetAgentHome(host, profile.id)}>{t('AgentHome.reset')}</button>}
            <button type="button" className="button" onClick={() => void openAgentHome(host, profile.id)}>{t('AgentHome.open')}</button>
          </div>}
          {profile && <AgentWechatAccess profile={profile} />}
          <div className="squad-field">{named(t('AgentHome.projects'), t('AgentHome.projectsHint'))}<ProjectPicker projects={(fields.projectPaths ?? []).map((path) => ({ path, worktreePath: null }))} onChange={setProjects} locked={busy} /></div>
        </>}
      </section>
    </div>}
    </fieldset>
  </form>
  {!creating && workSupported && <div hidden={section !== 'work'}>{working ? <AgentWork profile={working} work={work} memories={waiting} onMemory={() => setSection('memory')} />
    : <section className="profile-editor-section"><div className="profile-editor-section-heading"><h3>{t('ProfileEditor.work')}</h3></div><p className="profile-editor-note">{t('ProfileEditor.afterSaving')}</p></section>}</div>}
  {!creating && routineProfiles && <div hidden={section !== 'routines'}>
    <section className="agent-work">
      <div className="profile-editor-section-heading"><h3>{t('ProfileEditor.routines')}<InfoTip text={t('AgentRoutines.hint')} /></h3></div>
      {toChannels ? usagePointer(t('ProfileEditor.routinesForChannels')) : <>
        {patrols && <AgentPatrol profile={profile} />}
        {profile ? <AgentRoutines profile={profile} work={work} /> : !patrols && <p className="profile-editor-note">{t('ProfileEditor.afterSaving')}</p>}
      </>}
    </section>
  </div>}
  {!creating && channelsSupported && <div hidden={section !== 'channels'} className="profile-editor-connections">
      {profile && draft.dirty && <p className="profile-editor-note">{t('ProfileEditor.saveBeforeConnect')}</p>}
      <fieldset className="profile-editor-connection" disabled={away || draft.dirty || busy} aria-label={t('ProfileEditor.channels')}><AgentChannels profileId={profile?.id ?? null} connects={channelsEnabled} onUse={useOn} agent={profile?.agent ?? fields.agent} hasProvider={Boolean(profile ? profile.modelProvider : fields.modelProvider)}
        capability={profile?.capability ?? fields.capability} blocker={channelBlocker(profile ?? fields, opens)} how={openChannelRunText(profile ?? fields)} /></fieldset>
      {(ownedChannels.length > 0 || toChannels) && <section ref={usage} className="profile-editor-only-channels">
        <div><h4 id={`${formId}-only-channels`}>{t('ProfileEditor.onlyChannels')}</h4><p>{t('ProfileEditor.onlyChannelsHint')}</p></div>
        <Toggle labelId={`${formId}-only-channels`} checked={toChannels} onChange={(on) => setFields({ ...fields, audience: on ? 'channels' : ownedChannels.length > 0 ? 'both' : 'user' })} />
      </section>}
      <AgentChannelThreads work={work} />
  </div>}
  {!creating && remembering && <div hidden={section !== 'memory'}><AgentMemories profile={remembering} direct={memoryWriteShown ? { on: direct, onChange: (on) => setFields(withMemory(fields, on)) } : undefined} /></div>}
      </div>
    </div>
    {/* Said where nothing shows it: the bar with the save goes as the form is saved. */}
    <p className="visually-hidden" role="status">{saved && !draft.dirty ? t('ProfileEditor.saved') : ''}</p>
    {(creating || draft.dirty || error) && <footer className="profile-editor-save">
      <div role="status">{problem ? <p className="modal-error" role="alert">{problem}<SupportActions error={problem} /></p>
        : <><strong>{t(draft.dirty ? 'ProfileEditor.unsaved' : 'ProfileEditor.newDraft')}</strong><p>{t(creating ? createNote : draft.persisted ? 'ProfileEditor.draftRetained' : 'ProfileEditor.draftMemory')}</p></>}</div>
      {creating ? <>
        <button type="button" className="button ghost" disabled={busy} onClick={onCancel}>{t('ChatCommandSettings.cancel')}</button>
        {/* First in the form's order, so Enter in a field saves without starting a conversation. */}
        <button type="submit" form={formId} className="button primary" disabled={saveBlocked}>{t(busy && !trying ? 'ProfileEditor.saving' : proposal ? 'FileEditor.save' : 'ProfileEditor.createDetails')}</button>
        {tries && <button type="submit" form={formId} data-try-it="" className="button ghost" disabled={saveBlocked}>{t(busy && trying ? 'ProfileEditor.saving' : 'ProfileEditor.saveAndTry')}</button>}
      </> : <>
        <button type="button" className="button ghost" disabled={busy || !draft.dirty} onClick={() => void discard()}>{t('ProfileEditor.discard')}</button>
        <button type="submit" form={formId} className="button primary" disabled={saveBlocked || !draft.dirty}>{t(busy ? 'ProfileEditor.saving' : 'FileEditor.save')}</button>
      </>}
    </footer>}
  </div>
  </>
}
