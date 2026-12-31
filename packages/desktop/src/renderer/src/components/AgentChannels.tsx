import { SupportActions } from './ContactAuthor'
import { Suspense, lazy, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  CHANNEL_DEFAULTS, CHANNEL_LIMITS, CHANNEL_PLATFORMS, ChannelInput, MAX_OPEN_TURN_TIMEOUT_SEC, channelOpenings, channelPlatform, checkChannelProfile, groupsMayAsk, othersMayAsk, translatedText,
  type AgentKind, type Channel, type ChannelCredentialKey, type ChannelPlatform, type ChannelProfileBlocker, type ChannelRequest, type DocAccess, type DocLocation, type TaskCardReview
} from '@antumi/protocol'
import { setChannels, useChannelFollowUpsSupported, useChannelGroupMembersSupported, useChannelOpenSupported, useChannelOwnerSupported, useChannelPlatformToolsSupported, useChannelReadiness, useChannels, useChannelsSupported, useChannelTaskCardsSupported, useChannelTaskProfileSupported, useChannelTaskReportsSupported, useChannelTasksSupported } from '../channels'
import { askConfirm } from '../confirm-dialog'
import { CHANNEL_LIMIT_LABELS, refusedLimit, type ChannelLimit } from '../channel-limits'
import { timeAgo } from '../conversation-state'
import { selectConversation, useCore, usePerform, useHostKey } from '../core-store'
import { useWindow } from '../window-store'
import { t, useLocale } from '../i18n'
import { agentLabel, channelBlockerText, channelProblemText } from '../labels'
import { opensConnection } from '../agent-permission-fields'
import { useOccludesBrowser } from '../browser-occlusion'
import { useGitShortfall } from '../git-requirement'
import { CopyButton } from './CopyButton'
import { ChannelOwnerRow } from './ChannelOwnerRow'
import { ChannelRequestDetail } from './ChannelRequestDetail'
import { ChatPicker } from './ChatPicker'
import { ChannelPlatformIcon, ChatIcon, CloseIcon, InfoIcon, PlusIcon } from './icons'
import { InfoTip } from './InfoTip'
import { Segmented, Toggle } from './SettingsControls'
import { executorValue, pickedExecutor, profileOptions, useTaskProfiles } from './TaskExecutorPicker'
import { NamedTitle } from './HostPicker'
import './agent-channels.css'
import { parenthesized } from '../text-punctuation'
import { useHostPlace } from '../host-place'

// The whole chat, loaded when a question's conversation is opened: the agent page does without it.
const ChannelConversationDialog = lazy(() => import('./ChannelConversationDialog').then((module) => ({ default: module.ChannelConversationDialog })))

// An agent's channels on chat platforms, in its own page: where colleagues may ask it, who, and
// what it reads to answer (docs/CHANNELS.md). The agent says who it is; this says where it is.

const lines = (text: string) => [...new Set(text.split(/[\s,，]+/).map((each) => each.trim()).filter(Boolean))]
const folder = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
// Past this many projects, a list to scroll needs a filter.
const FILTER_FROM = 8

export function channelStateText(channel: Pick<Channel, 'state' | 'error' | 'tenantName' | 'enabled'>): string {
  if (!channel.enabled) return t('AgentChannels.stateDisabled')
  // DingTalk does not say its organisation's name.
  if (channel.state === 'connected') return channel.tenantName ? t('AgentChannels.stateConnected', { name: channel.tenantName }) : t('AgentChannels.stateConnectedUnnamed')
  if (channel.state === 'failed') return t('AgentChannels.stateFailed', { error: channelProblemText(channel.error ?? '') })
  return t(channel.state === 'connecting' ? 'AgentChannels.stateConnecting' : 'AgentChannels.stateOff')
}

// blocker: what keeps the agent off its connections on its agent kind (checkChannelConnections), as
// this core reads it. how: how it runs on a connection the user opened, in words. connects: whether
// the agent is set to answer on platforms; onUse sets it so with its first connection, and back with its last gone.
export function AgentChannels({ profileId, connects, onUse, agent, capability, hasProvider, blocker, how }: { profileId: string | null; connects: boolean; onUse: (audience: 'user' | 'both') => Promise<boolean>; agent: AgentKind; capability: Capability; hasProvider: boolean; blocker: ChannelProfileBlocker | null; how: string }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const supported = useChannelsSupported()
  const openSupported = useChannelOpenSupported()
  const ownerSupported = useChannelOwnerSupported()
  const all = useChannels()
  const readiness = useChannelReadiness()
  const [open, setOpen] = useState<{ id: string | null; platform: ChannelPlatform; view: 'edit' | 'requests' } | null>(null)
  if (!supported) return null
  const channels = all.filter((each) => each.profileId === profileId)
  const able = blocker === null
  const remove = async (channel: Channel) => {
    if (!await askConfirm({ message: t('AgentChannels.removeConfirm'), confirm: t('AgentChannels.remove'), danger: true })) return
    const left = await perform((rpc) => rpc.call('channels.remove', { id: channel.id }))
    setOpen(null)
    if (!left) return
    setChannels(host, left)
    if (!left.some((each) => each.profileId === profileId)) await onUse('user')
  }
  const toggle = async (channel: Channel, enabled: boolean) => {
    const { id, profileId: owner, platform, projectPaths, allowedUsers, allowedPlaces, allowGroupMembers, allowDirect, allowTaskCreation, dailyPerUser, dailyTotal, maxConcurrent, turnTimeoutSec } = channel
    const saved = await perform((rpc) => rpc.call('channels.save', { id, profileId: owner, platform, enabled, projectPaths, allowedUsers, allowedPlaces, ...(allowGroupMembers ? { allowGroupMembers } : {}), allowDirect, allowTaskCreation, dailyPerUser, dailyTotal, maxConcurrent, turnTimeoutSec }))
    if (saved) setChannels(host, all.map((each) => (each.id === saved.id ? saved : each)))
  }
  const missing = CHANNEL_PLATFORMS.filter((platform) => !channels.some((each) => each.platform === platform))
  return <section className="agent-card agent-channels" aria-label={t('ProfileEditor.channels')}>
    <header className="agent-card-head">
      <span className="agent-card-icon"><ChatIcon /></span>
      <div>
        <h3 className="agent-profile-resource-heading">{t('ProfileEditor.channels')}<span className="agent-profile-info" tabIndex={0} aria-label={t(openSupported ? 'AgentChannels.hintDetailEach' : 'AgentChannels.hintDetail', at)} data-tooltip={t(openSupported ? 'AgentChannels.hintDetailEach' : 'AgentChannels.hintDetail', at)} data-tooltip-side="top"><InfoIcon /></span></h3>
        {openSupported && able && <p>{t(ownerSupported ? 'AgentChannels.eachLineOwner' : 'AgentChannels.eachLine', { how })}</p>}
      </div>
    </header>
    {/* A row of their own: beside the heading, five platforms squeeze it to a column. */}
    {able && profileId && missing.length > 0 && <div className="agent-channel-adds">{missing.map((platform) =>
      <button key={platform} type="button" className="button" onClick={() => setOpen({ id: null, platform, view: 'edit' })}><PlusIcon />{t('AgentChannels.add', { platform: channelPlatform(platform).label })}</button>)}</div>}
    {blocker && <p className="agent-channel-warning" role="alert">{channelBlockerText(blocker, openSupported)}</p>}
    {able && readiness?.daemon === 'outdated' && <p className="agent-channel-warning" role="alert">{t('AgentChannels.daemonOutdated', { ...at, pid: readiness.pid ?? '?' })}</p>}
    {able && !profileId && <p className="agent-channel-empty">{t('AgentChannels.saveFirst')}</p>}
    {able && profileId && channels.length === 0 && <p className="agent-channel-empty">{t('AgentChannels.none')}</p>}
    {/* Kept in view though its agent kind no longer suits one of them, so that one can be changed or taken off. */}
    {profileId && channels.length > 0 && <ul className="agent-channel-list">
      {channels.map((channel) => <li key={channel.id} className="agent-channel">
        <ChannelRow channel={channel} openShown={openSupported} ownerShown={ownerSupported} requestsOpen={open?.id === channel.id && open.view === 'requests'}
          onToggle={(enabled) => void toggle(channel, enabled)}
          onRequests={() => setOpen(open?.id === channel.id && open.view === 'requests' ? null : { id: channel.id, platform: channel.platform, view: 'requests' })}
          onEdit={() => setOpen({ id: channel.id, platform: channel.platform, view: 'edit' })}
          onRemove={() => void remove(channel)} />
        {ownerSupported && <ChannelOwnerRow channel={channel} how={how} />}
        {open?.id === channel.id && open.view === 'requests' && <ChannelRequests channel={channel} />}
      </li>)}
    </ul>}
    {profileId && open?.view === 'edit' && (able || open.id) && <ChannelDialog key={open.id ?? open.platform} profileId={profileId} platform={open.platform} agent={agent} capability={capability} hasProvider={hasProvider} how={how}
      connect={connects ? null : onUse}
      channel={channels.find((each) => each.id === open.id) ?? null} onClose={() => setOpen(null)} />}
  </section>
}

// openShown: whether this core lets a connection be open, so each says which it is. ownerShown:
// whether it sets the owner apart, so it says it for each of them who can ask.
function ChannelRow({ channel, openShown, ownerShown, requestsOpen, onToggle, onRequests, onEdit, onRemove }: { channel: Channel; openShown: boolean; ownerShown: boolean; requestsOpen: boolean; onToggle: (enabled: boolean) => void; onRequests: () => void; onEdit: () => void; onRemove: () => void }) {
  const labelId = useId()
  const ready = channelPlatform(channel.platform).credentials.every(({ key }) => channel.stored.includes(key))
  const shown = channel.enabled ? channel.state : 'off'
  const run = (open: boolean | undefined) => t(open ? 'AgentChannels.openChip' : 'AgentChannels.lockedChip')
  const runs = !openShown ? [] : !ownerShown ? [{ open: channel.open === true, text: run(channel.open) }] : [
    ...(channel.owner ? [{ open: (channel.ownerOpen ?? channel.open) === true, text: t('AgentChannels.ownerChip', { run: run(channel.ownerOpen ?? channel.open) }) }] : []),
    ...(othersMayAsk(channel) ? [{ open: channel.open === true, text: t('AgentChannels.othersChip', { run: run(channel.open) }) }] : [])
  ]
  const chips = [
    t('AgentChannels.scopeProjects', { count: channel.projectPaths.length }),
    ...(groupsMayAsk(channel) ? [t('AgentChannels.groupMembersChip')] : []),
    // Nobody named says nothing where whole groups may ask.
    ...(channel.allowedUsers.length > 0 || !groupsMayAsk(channel) ? [t('AgentChannels.scopeAskers', { count: channel.allowedUsers.length })] : []),
    t('AgentChannels.scopeDaily', { count: channel.dailyPerUser }),
    ...(channel.allowTaskCreation ? [t('AgentChannels.taskCreationChip')] : []),
    ...(channel.allowTaskCreation && channel.reportTasks ? [t('AgentChannels.reportTasksChip')] : []),
    ...(channel.reportTasks && channel.taskCards ? [t('AgentChannels.cardsChip')] : []),
    ...(channel.platformTools?.length ? [t('AgentChannels.toolsChip', { count: channel.platformTools.length })] : []),
    ...(channel.followUps ? [t('AgentChannels.followUpsChip')] : [])
  ]
  return <div className="agent-channel-row">
    <span className="agent-channel-logo" aria-hidden="true"><ChannelPlatformIcon platform={channel.platform} /></span>
    <div className="agent-channel-name">
      <span className="agent-channel-title"><strong id={labelId}>{channelPlatform(channel.platform).label}</strong>
        <span className="agent-channel-state" data-state={shown}><span className="agent-channel-dot" data-state={shown} aria-hidden="true" />{ready ? channelStateText(channel) : t('AgentChannels.missingCredentials')}</span></span>
      <span className="agent-channel-chips">{runs.map(({ open, text }) => <span key={text} data-open={open ? '' : undefined}>{text}</span>)}{chips.map((chip) => <span key={chip}>{chip}</span>)}</span>
    </div>
    <div className="agent-channel-actions">
      <button type="button" className="button small" aria-expanded={requestsOpen} onClick={onRequests}>{t('AgentChannels.requests')}</button>
      <button type="button" className="button small" onClick={onEdit}>{t('AgentChannels.edit')}</button>
      <button type="button" className="button small ghost" onClick={onRemove}>{t('AgentChannels.remove')}</button>
      <Toggle labelId={labelId} checked={channel.enabled} onChange={onToggle} />
    </div>
  </div>
}

// A switch with its why beside it, outside the label so pointing at the why does not flip the switch.
function Option({ checked, onChange, label, info }: { checked: boolean; onChange: (checked: boolean) => void; label: string; info?: string }) {
  return <div className="agent-channel-option">
    <label className="agent-profile-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>
    {info && <InfoTip text={info} />}
  </div>
}

// How it runs for one kind of asker: the choice on the right, what it means underneath. A way its
// agent kind cannot run says why once picked, and is not kept.
function AskerRun({ title, open, unfit, openHint, note, onChange }: { title: string; open: boolean | null; unfit: { locked: ChannelProfileBlocker | null; open: ChannelProfileBlocker | null }; openHint: string; note: string | null; onChange: (open: boolean) => void }) {
  const at = useHostPlace()
  const id = useId()
  const [refused, setRefused] = useState<ChannelProfileBlocker | null>(null)
  return <div className="agent-channel-asker">
    <div className="agent-channel-asker-head"><strong id={id}>{title}</strong>
      <Segmented labelId={id} value={open === null ? '' : open ? 'open' : 'locked'} options={[{ value: 'locked', label: t('AgentChannels.runLocked') }, { value: 'open', label: t('AgentChannels.runOpen') }]}
        onChange={(value) => {
          const blocker = value === 'open' ? unfit.open : unfit.locked
          setRefused(blocker)
          if (!blocker) onChange(value === 'open')
        }} /></div>
    <p>{open === null ? t('AgentChannels.runRequired') : open ? openHint : t('AgentChannels.runLockedHint', at)}</p>
    {note && <p>{note}</p>}
    {refused && <p className="agent-channel-asker-refused" role="alert">{channelBlockerText(refused, true)}</p>}
  </div>
}

type Capability = 'readOnly' | 'develop' | undefined

type Draft = {
  credentials: Partial<Record<ChannelCredentialKey, string>>
  // Locked down or open, the user's to choose: null on a new connection until they do.
  // Everyone else's where the owner is set apart, with locked down to begin with.
  open: boolean | null
  ownerOpen: boolean
  projectPaths: string[]; users: string; places: string; allowGroupMembers: boolean; allowDirect: boolean; allowTaskCreation: boolean
  // undefined until chosen: turning task creation on then ticks it.
  reportTasks: boolean | undefined
  taskProfileId: string | null
  cards: boolean; owners: string; cardStart: boolean; cardReview: TaskCardReview | 'none'
  showExecutionStats: boolean
  tools: string[]; docKind: DocLocation['kind']; docValue: string; docAccess: DocAccess
  followUps: boolean
  dailyPerUser: string; dailyTotal: string; maxConcurrent: string; turnTimeoutSec: string
  // An open agent's own limit: as the answer's, none, or these minutes.
  openTimeout: 'follow' | 'none' | 'minutes'; openTimeoutMinutes: string
}

// Minutes typed, as seconds: anything under the least a limit may be is no number, so the save says
// which field is wrong rather than taking an empty box for no limit at all.
function openTimeoutSeconds(minutes: string): number {
  const seconds = Math.round(Number(minutes) * 60)
  return minutes.trim() && seconds >= 30 ? seconds : Number.NaN
}

// openTurnTimeoutSec as the dialog holds it: absent or null follows turnTimeoutSec, 0 is no limit.
function openTimeoutDraft(seconds: number | null | undefined): Pick<Draft, 'openTimeout' | 'openTimeoutMinutes'> {
  if (seconds == null) return { openTimeout: 'follow', openTimeoutMinutes: String(CHANNEL_DEFAULTS.turnTimeoutSec / 60) }
  return seconds === 0 ? { openTimeout: 'none', openTimeoutMinutes: String(CHANNEL_DEFAULTS.turnTimeoutSec / 60) } : { openTimeout: 'minutes', openTimeoutMinutes: String(seconds / 60) }
}

// Its own view, with its own save: a channel is kept apart from the agent's form.
// connect: sets the agent to answer on platforms, before its first connection is saved; null when it is.
function ChannelDialog({ profileId, platform, channel, agent, capability, hasProvider, how, connect, onClose }: { profileId: string; platform: ChannelPlatform; channel: Channel | null; agent: AgentKind; capability: Capability; hasProvider: boolean; how: string; connect: ((audience: 'user' | 'both') => Promise<boolean>) | null; onClose: () => void }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const formId = useId()
  const descriptor = channelPlatform(platform)
  const all = useChannels()
  const [projects, setProjects] = useState<string[]>([])
  const taskCreationSupported = useChannelTasksSupported() && descriptor.features.tasks !== false
  const reportsSupported = useChannelTaskReportsSupported() && taskCreationSupported
  const taskProfileSupported = useChannelTaskProfileSupported() && taskCreationSupported
  const taskProfiles = useTaskProfiles()
  const cardsSupported = useChannelTaskCardsSupported() && descriptor.features.cards
  const toolCatalog = useChannelPlatformToolsSupported() ? descriptor.tools : undefined
  const followUpsSupported = useChannelFollowUpsSupported() && descriptor.features.followUps
  const groupMembersSupported = useChannelGroupMembersSupported()
  // A core that cannot open a connection keeps every one locked down, and is not asked.
  const openSupported = useChannelOpenSupported()
  const ownerSupported = useChannelOwnerSupported()
  // What the agent's kind allows each way, so a way it cannot run is not offered.
  const unfit = { locked: checkChannelProfile({ agent, capability }, false), open: checkChannelProfile({ agent, capability }, true) }
  const locale = useLocale((state) => state.locale)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>(() => ({
    credentials: {}, open: channel ? channel.open === true : openSupported && !(ownerSupported && !unfit.locked) ? null : false,
    ownerOpen: channel ? (channel.ownerOpen ?? channel.open) === true : !unfit.open,
    projectPaths: channel?.projectPaths ?? [], users: (channel?.allowedUsers ?? []).join('\n'), places: (channel?.allowedPlaces ?? []).join('\n'), allowGroupMembers: channel?.allowGroupMembers ?? false, allowDirect: channel?.allowDirect ?? false, allowTaskCreation: channel?.allowTaskCreation ?? false,
    reportTasks: channel?.reportTasks,
    taskProfileId: channel?.taskProfileId ?? null,
    cards: !!channel?.taskCards, owners: (channel?.ownerUsers ?? []).join('\n'),
    cardStart: channel?.taskCards?.start ?? true,
    cardReview: channel?.taskCards ? channel.taskCards.review ?? 'none' : 'ownerOrAsker',
    showExecutionStats: channel?.showExecutionStats === true,
    followUps: channel?.followUps ?? false,
    tools: channel?.platformTools ?? [], docKind: channel?.docLocation?.kind ?? 'wikiNode', docValue: channel?.docLocation?.value ?? '', docAccess: channel?.docAccess ?? 'edit',
    dailyPerUser: String(channel?.dailyPerUser ?? CHANNEL_DEFAULTS.dailyPerUser), dailyTotal: String(channel?.dailyTotal ?? CHANNEL_DEFAULTS.dailyTotal),
    maxConcurrent: String(channel?.maxConcurrent ?? CHANNEL_DEFAULTS.maxConcurrent), turnTimeoutSec: String(channel?.turnTimeoutSec ?? CHANNEL_DEFAULTS.turnTimeoutSec),
    ...openTimeoutDraft(channel?.openTurnTimeoutSec)
  }))
  useEffect(() => {
    void perform((rpc) => rpc.call('projects.recent', {})).then((recent) => setProjects(recent ?? []))
  }, [perform])
  const [filter, setFilter] = useState('')
  // One it was given and is no longer recent still shows, so it can be seen and taken off. Ordered by what
  // it had on opening, so a project ticked now does not jump to the top.
  const offered = [...new Set([...(channel?.projectPaths ?? []), ...projects, ...draft.projectPaths])]
  const query = filter.trim().toLowerCase()
  const shown = query ? offered.filter((project) => project.toLowerCase().includes(query)) : offered
  const others = draft.open === true
  const askers = { allowedUsers: lines(draft.users), allowedPlaces: lines(draft.places), allowGroupMembers: draft.allowGroupMembers }
  // Open for anyone who may ask: what the rest of the form says of working rather than answering.
  const opened = ownerSupported ? channelOpenings({ open: others, ownerOpen: draft.ownerOpen, ...askers }).includes(true) : others
  // Core refuses a project that is not a git repo; one ticked says so beside it, before saving.
  // Only ticked ones are asked: the recent list can be long.
  const picked = useGitShortfall(draft.projectPaths)
  const gitNote = (project: string) => !draft.projectPaths.includes(project) ? null
    : picked.gitMissing ? t('gitRequirement.gitNotFound') : picked.nonGit.has(project) ? t('GitInspector.thisProjectIsNotInAGitRepository') : null
  const save = async () => {
    // Nobody else let in, there is nothing to choose for them yet.
    if (draft.open === null && !(ownerSupported && !othersMayAsk(askers))) { setError(t('AgentChannels.runRequired')); return }
    const credentials = Object.fromEntries(descriptor.credentials.flatMap(({ key }) => (draft.credentials[key]?.trim() ? [[key, draft.credentials[key].trim()]] : [])))
    const parsed = ChannelInput.safeParse({
      ...(channel ? { id: channel.id } : {}), profileId, platform, enabled: channel?.enabled ?? true, credentials,
      projectPaths: draft.projectPaths, allowedUsers: lines(draft.users), allowedPlaces: lines(draft.places), ...(groupMembersSupported ? { allowGroupMembers: draft.allowGroupMembers } : {}), allowDirect: draft.allowDirect, allowTaskCreation: draft.allowTaskCreation,
      ...(reportsSupported && draft.reportTasks !== undefined ? { reportTasks: draft.reportTasks } : {}),
      ...(taskProfileSupported ? { taskProfileId: draft.taskProfileId } : {}),
      ...(followUpsSupported ? { followUps: draft.followUps } : {}),
      ...(toolCatalog ? {
        platformTools: draft.tools,
        docLocation: draft.docValue.trim() ? { kind: draft.docKind, value: draft.docValue.trim() } : null,
        docAccess: draft.docAccess
      } : {}),
      ...(cardsSupported ? {
        ownerUsers: lines(draft.owners),
        taskCards: draft.cards ? { start: draft.cardStart, review: draft.cardReview === 'none' ? null : draft.cardReview } : null,
        showExecutionStats: draft.showExecutionStats
      } : {}),
      dailyPerUser: Number(draft.dailyPerUser), dailyTotal: Number(draft.dailyTotal), maxConcurrent: Number(draft.maxConcurrent), turnTimeoutSec: Number(draft.turnTimeoutSec),
      // Left out where it is not offered, which keeps what the channel has.
      ...(opened ? { openTurnTimeoutSec: draft.openTimeout === 'follow' ? null : draft.openTimeout === 'none' ? 0 : openTimeoutSeconds(draft.openTimeoutMinutes) } : {}),
      ...(openSupported ? { open: others } : {}),
      ...(ownerSupported ? { ownerOpen: draft.ownerOpen } : {})
    })
    if (!parsed.success) {
      // A number out of range says which box it is and what it takes; anything else, its field as before.
      const path = parsed.error.issues[0]?.path ?? []
      const limit = refusedLimit(path)
      setError(limit ? t('AgentChannels.limitRange', { field: t(CHANNEL_LIMIT_LABELS[limit]), min: CHANNEL_LIMITS[limit].min, max: CHANNEL_LIMITS[limit].max })
        : path[0] === 'openTurnTimeoutSec' ? t('AgentChannels.openTimeoutRange', { min: 1, max: MAX_OPEN_TURN_TIMEOUT_SEC / 60 })
          : t('AgentChannels.invalid', { field: path.join('.') }))
      return
    }
    // Opening it is said out loud once, before it takes effect: allowed people's words then drive the agent.
    if (opensConnection(channel, { open: others, ...askers }) && !await askConfirm({ message: t(groupsMayAsk(askers) ? 'AgentChannels.confirmOpenGroups' : 'AgentChannels.confirmOpen', { platform: descriptor.label, how }), confirm: t('AgentChannels.openConfirm') })) return
    setBusy(true); setError(null)
    if (connect && !await connect('both')) { setBusy(false); setError(useWindow.getState().error); return }
    const saved = await perform((rpc) => rpc.call('channels.save', parsed.data))
    if (!saved) {
      const problem = useWindow.getState().error
      // Not connected after all: the agent is the user's alone again.
      if (connect) await connect('user')
      setBusy(false); setError(problem); return
    }
    setBusy(false)
    setChannels(host, all.some((each) => each.id === saved.id) ? all.map((each) => (each.id === saved.id ? saved : each)) : [...all, saved])
    onClose()
  }
  // Enter in a field here saves the channel, not the agent's form around it.
  const onEnter = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    void save()
  }
  const number = (key: ChannelLimit) => {
    const limit = CHANNEL_LIMITS[key]
    return <div className="squad-field"><label htmlFor={`${formId}-${key}`}>{t(CHANNEL_LIMIT_LABELS[key])}</label><input id={`${formId}-${key}`} className="input" type="number" min={limit.min} max={limit.max} value={draft[key]} onKeyDown={onEnter} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></div>
  }
  // Steps after the credentials are numbered as they appear: core may not open a connection, the
  // platform may have no tools, core no tasks.
  const projectsStep = 3 + Number(openSupported)
  const toolsStep = projectsStep + 2 + Number(taskCreationSupported)
  const limitsStep = toolsStep + Number(Boolean(toolCatalog))
  const heading = (step: number, text: string, info?: string, extra?: ReactNode) =>
    <h4><span className="agent-channel-step-number" aria-hidden="true">{step}</span>{text}{info && <InfoTip text={info} />}{extra}</h4>
  const title = t(channel ? 'AgentChannels.editTitle' : 'AgentChannels.add', { platform: descriptor.label })
  return <dialog ref={dialog} className="modal agent-channel-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <div className="modal-body">
    <header className="modal-header"><NamedTitle id={titleId}>{title}</NamedTitle><button type="button" className="icon-button modal-close" aria-label={t('AgentChannels.cancel')} onClick={onClose}><CloseIcon /></button></header>
    <div className="agent-channel-steps" data-tip-area="">
    <div className="agent-channel-step">
      {heading(1, t('AgentChannels.step1'))}
      <p className="squad-block-hint muted">{t(`AgentChannels.${platform}.create`)}</p>
      <div className="agent-channel-step-actions">
        <a className="button" href={descriptor.console} target="_blank" rel="noreferrer">{t('AgentChannels.openConsole')}</a>
        {descriptor.manifest && <CopyButton text={descriptor.manifest} label={t('AgentChannels.copyManifest')}>{t('AgentChannels.copyManifest')}</CopyButton>}
      </div>
    </div>
    <div className="agent-channel-step">
      {heading(2, t('AgentChannels.step2'))}
      <p className="squad-block-hint muted">{t(`AgentChannels.${platform}.tokens`)}</p>
      <div className="agent-channel-grid">
        {descriptor.credentials.map(({ key, label, prefix }) => <div key={key} className="squad-field">
          <label htmlFor={`${formId}-${key}`}>{label}</label>
          <input id={`${formId}-${key}`} className="input" type="password" autoComplete="off" spellCheck={false} disabled={key === 'botId' && !!channel} placeholder={channel?.stored.includes(key) ? t('AgentChannels.tokenStored') : prefix ? `${prefix}…` : ''}
            value={draft.credentials[key] ?? ''} onKeyDown={onEnter} onChange={(event) => setDraft({ ...draft, credentials: { ...draft.credentials, [key]: event.target.value } })} />
        </div>)}
      </div>
    </div>
    {openSupported && <div className="agent-channel-step">
      {heading(3, t('AgentChannels.stepRun'), t(ownerSupported ? 'AgentChannels.stepRunHintOwner' : 'AgentChannels.stepRunHint'))}
      {ownerSupported ? <div className="agent-channel-askers">
        <AskerRun title={t('AgentChannels.runOwner')} open={draft.ownerOpen} unfit={unfit} openHint={t('AgentChannels.runOwnerOpenHint', { how })} note={channel?.owner ? null : t('AgentChannels.runOwnerUnpaired')} onChange={(ownerOpen) => setDraft({ ...draft, ownerOpen })} />
        <AskerRun title={t('AgentChannels.runOthers')} open={draft.open} unfit={unfit} openHint={t('AgentChannels.runOpenHint', { how })} note={null} onChange={(open) => setDraft({ ...draft, open })} />
      </div> : <div className="agent-channel-run" role="radiogroup" aria-label={t('AgentChannels.stepRun')}>
        {([false, true] as const).map((open) => {
          const blocked = unfit[open ? 'open' : 'locked']
          return <label key={String(open)} className="agent-channel-run-choice" data-checked={draft.open === open ? '' : undefined} data-disabled={blocked ? '' : undefined}>
            <input type="radio" name={`${formId}-run`} checked={draft.open === open} disabled={blocked !== null} onChange={() => setDraft({ ...draft, open })} />
            <span><strong>{t(open ? 'AgentChannels.runOpen' : 'AgentChannels.runLocked')}</strong>
              <span className="muted">{blocked ? channelBlockerText(blocked, true) : open ? t('AgentChannels.runOpenHint', { how }) : t('AgentChannels.runLockedHint', at)}</span></span>
          </label>
        })}
      </div>}
    </div>}
    <div className="agent-channel-step">
      {heading(projectsStep, t('AgentChannels.step3'), t(opened ? 'AgentChannels.projectsHintOpen' : 'AgentChannels.projectsHint'), draft.projectPaths.length > 0 && <span className="agent-channel-step-count">{t('AgentChannels.projectsPicked', { count: draft.projectPaths.length })}</span>)}
      {offered.length > FILTER_FROM && <input className="input" type="search" value={filter} onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} onChange={(event) => setFilter(event.target.value)} placeholder={t('AgentChannels.filterProjects')} aria-label={t('AgentChannels.filterProjects')} />}
      {offered.length === 0 ? <p className="squad-block-hint muted">{t('AgentChannels.noProjects')}</p> : <div className="agent-channel-projects">
        {shown.map((project) => <label key={project} className="agent-profile-check" title={project}>
          <input type="checkbox" checked={draft.projectPaths.includes(project)} onChange={(event) => setDraft({ ...draft, projectPaths: event.target.checked ? [...draft.projectPaths, project] : draft.projectPaths.filter((each) => each !== project) })} />
          <span className="agent-channel-project">{folder(project)} <span className="muted">{project}</span></span>
          {gitNote(project) && <span className="agent-channel-project-note">{gitNote(project)}</span>}
        </label>)}
        {shown.length === 0 && <p className="squad-block-hint muted">{t('AgentChannels.noMatch')}</p>}
      </div>}
    </div>
    <div className="agent-channel-step">
      {heading(projectsStep + 1, t('AgentChannels.step4'))}
      <div className="agent-channel-grid">
        <div className="squad-field"><label htmlFor={`${formId}-users`}>{t(ownerSupported ? 'AgentChannels.usersOthers' : 'AgentChannels.users')}</label><textarea id={`${formId}-users`} className="input" rows={3} spellCheck={false} value={draft.users} onChange={(event) => setDraft({ ...draft, users: event.target.value })} /></div>
        <div className="squad-field"><label htmlFor={`${formId}-places`}>{t('AgentChannels.places')}</label><textarea id={`${formId}-places`} className="input" rows={3} spellCheck={false} value={draft.places} onChange={(event) => setDraft({ ...draft, places: event.target.value })} /></div>
      </div>
      {ownerSupported && <p className="squad-block-hint muted">{t('AgentChannels.ownerMayAsk')}</p>}
      <p className="squad-block-hint muted">{t(`AgentChannels.${platform}.ids`)}</p>
      {groupMembersSupported && <Option checked={draft.allowGroupMembers} onChange={(allowGroupMembers) => setDraft({ ...draft, allowGroupMembers })} label={t('AgentChannels.allowGroupMembers')} info={t('AgentChannels.allowGroupMembersHint')} />}
      <Option checked={draft.allowDirect} onChange={(allowDirect) => setDraft({ ...draft, allowDirect })} label={t('AgentChannels.allowDirect')} />
      {followUpsSupported && <Option checked={draft.followUps} onChange={(followUps) => setDraft({ ...draft, followUps })} label={t('AgentChannels.followUps')} info={t('AgentChannels.followUpsHint')} />}
      {cardsSupported && <Option checked={draft.showExecutionStats} onChange={(showExecutionStats) => setDraft({ ...draft, showExecutionStats })} label={t('AgentChannels.showExecutionStats')} info={t('AgentChannels.showExecutionStatsHint')} />}
      {followUpsSupported && draft.followUps && descriptor.followUpScopes && <div className="agent-channel-needs">
        <p className="squad-block-hint muted">{t('AgentChannels.followUpsScope', { scope: descriptor.followUpScopes.join(t('labels.listSeparator')) })}</p>
        <CopyButton text={JSON.stringify({ scopes: { tenant: descriptor.followUpScopes, user: [] } }, null, 2)} label={t('AgentChannels.copyScopes')}>{t('AgentChannels.copyScopes')}</CopyButton>
      </div>}
    </div>
    {taskCreationSupported && <div className="agent-channel-step">
      {heading(projectsStep + 2, t('AgentChannels.stepTasks'), t('AgentChannels.stepTasksHint', at))}
      <Option checked={draft.allowTaskCreation} onChange={(allowTaskCreation) => setDraft({ ...draft, allowTaskCreation, reportTasks: draft.reportTasks ?? (allowTaskCreation || undefined) })} label={t('AgentChannels.allowTaskCreation')} info={t('AgentChannels.taskCreationHint')} />
      {/* The one set stays in view with collecting off, so it can be seen and taken off. */}
      {taskProfileSupported && (draft.allowTaskCreation || draft.taskProfileId) && (taskProfiles.length > 0 || draft.taskProfileId) && <div className="squad-field agent-channel-task-profile">
        <span className="agent-channel-option"><span>{t('AgentChannels.taskProfile')}</span><InfoTip text={t('AgentChannels.taskProfileHint')} /></span>
        <ChatPicker label={t('AgentChannels.taskProfile')} value={executorValue({ agent: null, profileId: draft.taskProfileId })} placeholder={t('AgentChannels.taskProfileGone')} size="field" placement="below"
          options={[
            { value: '', label: t('AgentChannels.taskProfileNone'), description: t('AgentChannels.taskProfileNoneHint') },
            ...profileOptions(taskProfiles, draft.taskProfileId)
          ]}
          onChange={(value) => {
            const picked = pickedExecutor(value)
            setDraft({ ...draft, taskProfileId: picked.kind === 'profile' ? picked.id : null })
          }} />
      </div>}
      {/* Still there with collecting off: tasks collected before go on reporting until it is turned off. */}
      {reportsSupported && (draft.allowTaskCreation || draft.reportTasks) && <Option checked={draft.reportTasks ?? false} onChange={(reportTasks) => setDraft({ ...draft, reportTasks })} label={t('AgentChannels.reportTasks')} info={t('AgentChannels.reportTasksHint')} />}
      {/* Cards are a kind of report: with reports off there is nothing to put on them. */}
      {cardsSupported && draft.reportTasks && <Option checked={draft.cards} onChange={(cards) => setDraft({ ...draft, cards })} label={t('AgentChannels.cards')} info={t('AgentChannels.cardsHint')} />}
      {cardsSupported && draft.reportTasks && draft.cards && <div className="agent-channel-grid">
        <div className="squad-field">
          <span className="agent-channel-option"><label htmlFor={`${formId}-owners`}>{t(ownerSupported ? 'AgentChannels.cardHandlers' : 'AgentChannels.owners')}</label><InfoTip text={t(ownerSupported ? 'AgentChannels.cardHandlersHint' : 'AgentChannels.ownersHint')} /></span>
          <textarea id={`${formId}-owners`} className="input" rows={2} spellCheck={false} value={draft.owners} onChange={(event) => setDraft({ ...draft, owners: event.target.value })} />
          {lines(draft.owners).length === 0 && !channel?.owner && <p className="squad-block-hint agent-channel-warning">{t(ownerSupported ? 'AgentChannels.cardHandlersMissing' : 'AgentChannels.ownersMissing')}</p>}
        </div>
        <div className="squad-field">
          <Option checked={draft.cardStart} onChange={(cardStart) => setDraft({ ...draft, cardStart })} label={t('AgentChannels.cardStart')} info={t('AgentChannels.cardStartHint', at)} />
          <span>{t('AgentChannels.cardReview')}</span>
          <ChatPicker label={t('AgentChannels.cardReview')} value={draft.cardReview} placeholder="" size="field" placement="below"
            options={[
              { value: 'ownerOrAsker', label: t('AgentChannels.cardReviewOwnerOrAsker'), description: t('AgentChannels.cardReviewOwnerOrAskerHint') },
              { value: 'owner', label: t('AgentChannels.cardReviewOwner'), description: t('AgentChannels.cardReviewOwnerHint') },
              { value: 'none', label: t('AgentChannels.cardReviewNone'), description: t('AgentChannels.cardReviewNoneHint') }
            ]}
            onChange={(value) => setDraft({ ...draft, cardReview: value === 'owner' || value === 'ownerOrAsker' ? value : 'none' })} />
        </div>
      </div>}
      {cardsSupported && draft.reportTasks && draft.cards && <div className="agent-channel-needs">
        <p className="squad-block-hint muted">{t('AgentChannels.cardsSetupShort')}</p>
        <InfoTip text={t('AgentChannels.cardsSetup')} />
      </div>}
    </div>}
    {toolCatalog && <div className="agent-channel-step">
      {heading(toolsStep, t('AgentChannels.tools'), t('AgentChannels.toolsHint'))}
      {[false, true].map((write) => <div key={String(write)} className="agent-channel-projects">
        <p className="squad-block-hint muted">{t(write ? 'AgentChannels.toolsWrite' : 'AgentChannels.toolsRead')}</p>
        {toolCatalog.catalog.filter((tool) => tool.write === write).map((tool) => <label key={tool.name} className="agent-profile-check">
          <input type="checkbox" checked={draft.tools.includes(tool.name)} onChange={(event) => setDraft({ ...draft, tools: event.target.checked ? [...draft.tools, tool.name] : draft.tools.filter((each) => each !== tool.name) })} />
          {translatedText(tool, locale).label} <span className="muted">{tool.name}</span>
        </label>)}
      </div>)}
      {draft.tools.length > 0 && (() => {
        const picked = toolCatalog.catalog.filter((tool) => draft.tools.includes(tool.name))
        const writes = picked.some((tool) => tool.write)
        const scopes = [...new Set([...picked.flatMap((tool) => tool.scopes), ...(writes && draft.docAccess !== 'none' ? toolCatalog.accessScopes : [])])]
        return <>
          {/* What it risks stays in view, in a line; the rest of it is a hover away. */}
          <div className="agent-channel-needs">
            <p className="squad-block-hint agent-channel-warning">{t(writes ? 'AgentChannels.toolsRiskWrite' : 'AgentChannels.toolsRiskRead')}</p>
            <InfoTip text={[t('AgentChannels.toolsRiskInstructions'), t('AgentChannels.toolsRiskShown'), t('AgentChannels.toolsRiskSecret')].join(' ')} />
          </div>
          <div className="agent-channel-needs">
            <p className="squad-block-hint muted">{t('AgentChannels.toolsScopesShort', { count: scopes.length })}</p>
            <InfoTip text={t('AgentChannels.toolsScopes', { count: scopes.length })} />
            <CopyButton text={JSON.stringify({ scopes: { tenant: scopes, user: [] } }, null, 2)} label={t('AgentChannels.copyScopes')}>{t('AgentChannels.copyScopes')}</CopyButton>
          </div>
          {writes && <div className="agent-channel-grid">
            <div className="squad-field">
              <span className="agent-channel-option"><label htmlFor={`${formId}-doc`}>{t('AgentChannels.docLocation')}</label><InfoTip text={t('AgentChannels.docLocationHint')} /></span>
              <ChatPicker label={t('AgentChannels.docLocationKind')} value={draft.docKind} placeholder="" size="field" placement="below"
                options={[{ value: 'wikiNode', label: t('AgentChannels.docWikiNode') }, { value: 'wikiSpace', label: t('AgentChannels.docWikiSpace') }, { value: 'folder', label: t('AgentChannels.docFolder') }]}
                onChange={(value) => setDraft({ ...draft, docKind: value === 'wikiSpace' || value === 'folder' ? value : 'wikiNode' })} />
              <input id={`${formId}-doc`} className="input" spellCheck={false} value={draft.docValue} placeholder={t('AgentChannels.docLocationPlaceholder')} onKeyDown={onEnter} onChange={(event) => setDraft({ ...draft, docValue: event.target.value })} />
            </div>
            <div className="squad-field">
              <label htmlFor={`${formId}-access`}>{t('AgentChannels.docAccess')}</label>
              <ChatPicker id={`${formId}-access`} label={t('AgentChannels.docAccess')} value={draft.docAccess} placeholder="" size="field" placement="below"
                options={[{ value: 'edit', label: t('AgentChannels.docAccessEdit') }, { value: 'view', label: t('AgentChannels.docAccessView') }, { value: 'none', label: t('AgentChannels.docAccessNone') }]}
                onChange={(value) => setDraft({ ...draft, docAccess: value === 'view' || value === 'none' ? value : 'edit' })} />
            </div>
          </div>}
        </>
      })()}
    </div>}
    <div className="agent-channel-step">
      {heading(limitsStep, t('AgentChannels.step5'))}
      <div className="agent-channel-grid agent-channel-limits">
        {number('dailyPerUser')}
        {number('dailyTotal')}
        {number('maxConcurrent')}
        {number('turnTimeoutSec')}
      </div>
      {opened && <div className="agent-channel-grid agent-channel-limits">
        <div className="squad-field">
          <span className="agent-channel-option"><label htmlFor={`${formId}-openTimeout`}>{t('AgentChannels.openTimeout')}</label><InfoTip text={t('AgentChannels.openTimeoutHint')} /></span>
          <ChatPicker id={`${formId}-openTimeout`} label={t('AgentChannels.openTimeout')} value={draft.openTimeout} placeholder="" size="field" placement="below"
            options={[{ value: 'follow', label: t('AgentChannels.openTimeoutFollow') }, { value: 'minutes', label: t('AgentChannels.openTimeoutCustom') }, { value: 'none', label: t('AgentChannels.openTimeoutNone') }]}
            onChange={(value) => setDraft({ ...draft, openTimeout: value === 'none' || value === 'minutes' ? value : 'follow' })} />
        </div>
        {draft.openTimeout === 'minutes' && <div className="squad-field"><label htmlFor={`${formId}-openTimeoutMinutes`}>{t('AgentChannels.openTimeoutMinutes')}</label>
          <input id={`${formId}-openTimeoutMinutes`} className="input" type="number" min={1} max={MAX_OPEN_TURN_TIMEOUT_SEC / 60} value={draft.openTimeoutMinutes} onKeyDown={onEnter} onChange={(event) => setDraft({ ...draft, openTimeoutMinutes: event.target.value })} /></div>}
      </div>}
      {!hasProvider && <p className="squad-block-hint muted">{t('AgentChannels.quotaHint', { agent: agentLabel(agent) })}</p>}
    </div>
    <ul className="agent-channel-notes muted">
      <li>{t('AgentChannels.instructionsHint')}</li>
      <li>{t('AgentChannels.offlineHint', at)}</li>
    </ul>
    </div>
    {error && <p className="modal-error" role="alert">{error}<SupportActions error={error} /></p>}
    <footer className="modal-footer agent-channel-footer">
      <button type="button" className="button ghost" disabled={busy} onClick={onClose}>{t('AgentChannels.cancel')}</button>
      <button type="button" className="button primary" disabled={busy} onClick={() => void save()}>{t('AgentChannels.save')}</button>
    </footer>
    </div>
  </dialog>
}

const PAGE = 30

export function ChannelRequests({ channel }: { channel: Channel }) {
  const perform = usePerform()
  const [items, setItems] = useState<ChannelRequest[] | null>(null)
  const [before, setBefore] = useState<number | null>(null)
  const [opened, setOpened] = useState<string | null>(null)
  const now = Date.now()
  const load = async (from: number | null) => {
    const page = await perform((rpc) => rpc.call('channels.requests', { channelId: channel.id, limit: PAGE, ...(from === null ? {} : { before: from }) }))
    if (!page) return
    setItems((current) => (from === null ? page.items : [...(current ?? []), ...page.items]))
    setBefore(page.before)
  }
  useEffect(() => { void load(null) }, [channel.id])
  if (items === null) return null
  return <div className="agent-channel-panel">
    <div className="agent-channel-actions"><button type="button" className="button small" onClick={() => void load(null)}>{t('AgentChannels.refresh')}</button></div>
    {items.length === 0 ? <p className="squad-block-hint muted">{t('AgentChannels.noRequests')}</p> : <ul className="agent-channel-requests">
      {items.map((request) => <li key={request.id}>
        <button type="button" className="agent-channel-request" aria-expanded={opened === request.id} onClick={() => setOpened(opened === request.id ? null : request.id)}>
          <span className="agent-channel-request-heading"><span className="agent-channel-request-text">{request.text || t('AgentChannels.imagesOnly')}</span><span className="agent-channel-request-toggle">{t(opened === request.id ? 'AgentChannels.collapseDetail' : 'AgentChannels.viewDetail')}</span></span>
          <span className="agent-channel-request-meta">
            <span data-state={request.state}>{t(`AgentChannels.request.${request.state}`)}{request.refusal ? parenthesized(refusalText(request.refusal)) : ''}</span>
            <span>{request.asker}{request.direct ? ` · ${t('AgentChannels.direct')}` : ` · ${request.place}`}</span>
            <span>{timeAgo(request.createdAt, now)}</span>
            {request.images > 0 && <span>{t('AgentChannels.images', { count: request.images })}</span>}
            {request.endedAt !== null && request.startedAt !== null && <span>{t('AgentChannels.seconds', { count: Math.max(1, Math.round((request.endedAt - request.startedAt) / 1000)) })}</span>}
            {request.totalTokens !== null && <span>{t('AgentChannels.tokens', { count: request.totalTokens })}</span>}
            {request.delivery && <span data-state={request.delivery.state === 'failed' ? 'failed' : undefined}>
              {t(`AgentChannels.delivery.${request.delivery.state}`, { sent: request.delivery.sent, total: request.delivery.total })}
            </span>}
            {request.redacted && <span data-state="failed">{t('AgentChannels.redacted')}</span>}
          </span>
        </button>
        {opened === request.id && <>
          <ChannelRequestDetail request={request} />
          {request.conversationId && <FullConversation conversationId={request.conversationId} />}
        </>}
      </li>)}
    </ul>}
    {before !== null && <div className="agent-channel-actions"><button type="button" className="button small" onClick={() => void load(before)}>{t('AgentChannels.earlier')}</button></div>}
  </div>
}

// Everything the agent did for the request, not just its answer: a conversation opened for the
// asker is in the list and opens there; a locked one is read over this page.
function FullConversation({ conversationId }: { conversationId: string }) {
  const listed = useCore((s) => Boolean(s.conversations[conversationId]))
  const [reading, setReading] = useState(false)
  return <div className="agent-channel-actions">
    <button type="button" className="button small" onClick={() => (listed ? selectConversation(conversationId) : setReading(true))}>{t('ChannelConversation.viewFull')}</button>
    {reading && <Suspense fallback={null}><ChannelConversationDialog conversationId={conversationId} onClose={() => setReading(false)} /></Suspense>}
  </div>
}

function refusalText(refusal: string): string {
  return refusal === 'quota' ? t('AgentChannels.refusalQuota') : refusal === 'restarted' ? t('AgentChannels.refusalRestarted') : refusal === 'acl' ? t('AgentChannels.refusalAcl') : refusal
}
