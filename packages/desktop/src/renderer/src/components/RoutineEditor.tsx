import { agentDefaultModelChoice, useProviderCatalog } from '../agent-models'
import { AgentRoutePicker } from './AgentRoutePicker'
import { useHostPreferences } from '../host-preferences'
import { hostName } from '../host-links'
import { createdOn } from '../new-work-host'
import { moveRoutine, PROFILE, routineDraft, SQUAD, type MovedRoutine, type RoutineDraft } from '../routine-draft'
import type { HostKey } from '../../../shared/backend-location'
import { SupportActions } from './ContactAuthor'
import { getLanguage, localized, t, tr } from '../i18n'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { agentDescriptor, agentMode, AgentKind, checkRoutineProfile, DEFAULT_CHAT_IMAGES, HOURLY_EVERY, MAX_CRON_LENGTH, MAX_PRECHECK_TIMEOUT_SECONDS, nextOccurrence, precheckFolder, PRECHECK_TIMEOUT_SECONDS, RoutinePrecheck, routineProfileRun, routineReads, RoutineAgent, type CronPreview, type Routine, type RoutineConversationMode, type RoutineFields, type RoutineHandoff, type RoutineSchedule } from '@antumi/protocol'
import type { RoutineTemplate } from '../routine-templates'
import { useChatOptionsSupported, useCore, useHostKey } from '../core-store'
import { useHostsToChoose } from '../host-choice'
import { inShort, useHostPlace } from '../host-place'
import { useHosts } from '../host-scope'
import { dismissError, showError, useWindow } from '../window-store'
import { useInstalledAgents } from '../installed-agents'
import { agentLabel } from '../labels'
import { isShortcut, useShortcutLabel } from '../keyboard-shortcuts'
import { acceptProposal, type ProposalRef } from '../proposals'
import { createRoutine, AUTO_AGENT_LABEL, updateRoutine, WEEKDAY_LABEL } from '../routines'
import { scheduleTime, UNATTENDED_LABEL } from '../schedules'
import { AgentAvatar } from './AgentAvatar'
import { AgentQuotaHint } from './AgentQuota'
import { ChatAddMenu, ChatImageStrip, useComposerImages } from './ChatImages'
import { effortLabel, modeLabel } from './ChatOptionsBar'
import { ChatPicker } from './ChatPicker'
import { ChangedHint, ProjectsHint } from './ChangedHint'
import { HandoffTargetPicker, handoffIsTeam, HANDOFF_START_OPTIONS } from './HandoffTargetPicker'
import { EditorAway, useHostAway, useLastReached } from './HostAway'
import { HostPicker, NamedTitle } from './HostPicker'
import { ChevronRightIcon } from './icons'
import { ProjectPicker, projectNames } from './ProjectPicker'
import { useSettingsLink } from './SchedulePicker'
import { Segmented } from './SettingsControls'
import { useOccludesBrowser } from '../browser-occlusion'
import { agentHome, useAgentHomeSupported } from '../agent-home'

type Kind = RoutineSchedule['kind']
const KIND_OPTIONS: readonly { value: Kind; label: string }[] = localized(() => ([
  { value: 'daily', label: t('RoutineEditor.daily') },
  { value: 'weekdays', label: t('RoutineEditor.weekdays') },
  { value: 'weekly', label: t('RoutineEditor.weekly') },
  { value: 'hourly', label: t('RoutineEditor.hourly') },
  { value: 'cron', label: t('RoutineEditor.cron') },
  { value: 'manual', label: t('RoutineEditor.manual') }
]))
const CONVERSATION_MODES: readonly { value: RoutineConversationMode; label: string }[] = localized(() => ([
  { value: 'new', label: t('RoutineEditor.newConversationEachRun') },
  { value: 'reuse', label: t('RoutineEditor.reuseConversation') }
]))
// Monday first, as the week is read here.
const WEEK = [1, 2, 3, 4, 5, 6, 0] as const

function scheduleFrom(kind: Kind, time: string, days: readonly number[], every: number, minute: number, expression: string): RoutineSchedule {
  switch (kind) {
    case 'daily':
      return { kind, time }
    case 'weekdays':
      return { kind, time }
    case 'weekly':
      return { kind, days: [...days], time }
    case 'hourly':
      return { kind, every, minute }
    case 'cron':
      return { kind, expression }
    case 'manual':
      return { kind }
  }
}

// Makes a routine, or changes one: what to do, which agent in which projects, and when. Runs go
// unattended in the mode the settings give every scheduled run. A new one may start from a
// template, or from another routine's fields when it is copied, all to change at will. Set to another
// host, a new one opens again there with what was `moved`. One an agent proposed is made as saved here,
// which settles the proposal.
export function RoutineEditor({ routine, seed = null, template = null, moved = null, proposal = null, onMove, onClose }: { routine: Routine | null; seed?: RoutineFields | null; template?: RoutineTemplate | null; moved?: MovedRoutine | null; proposal?: ProposalRef | null; onMove?: (host: HostKey, moved: MovedRoutine) => void; onClose: () => void }) {
  const host = useHostKey()
  const submitKey = useShortcutLabel('submit-form')
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const ids = useId()
  const error = useWindow((s) => s.error)
  const connected = useCore((s) => s.connection === 'connected')
  const mode = useCore((s) => s.chatSettings?.unattendedMode ?? 'acceptEdits')
  const settingsLink = useSettingsLink()
  const rpc = useCore((s) => s.rpc)
  const away = useHostAway() !== null
  const features = useLastReached(rpc?.features)
  const optionsSupported = useLastReached(useChatOptionsSupported())
  const providersSupported = features?.includes('provider-selection-v2') ?? false
  const cronSupported = features?.includes('routine-cron') ?? false
  const conversationModeSupported = features?.includes('routine-conversation-mode') ?? false
  const installed = useLastReached(useInstalledAgents()).filter((agent) => agentDescriptor(agent).capabilities.unattended)
  // A copy starts from the fields of the routine it came from, without that routine's id or history.
  const [start] = useState(() => moved?.draft ?? routineDraft(host, routine ?? seed, template, installed[0] ?? 'auto'))
  const [conversationMode, setConversationMode] = useState<RoutineConversationMode>(start.conversationMode)
  const [title, setTitle] = useState(start.title)
  const [text, setText] = useState(start.text)
  // A routine runs a bare agent, or one of the user's saved agents, which brings its own model.
  const profiles = useCore((s) => s.agentProfiles)
  const profilesSupported = features?.includes('routine-profiles') ?? false
  const runnable = profilesSupported ? Object.values(profiles).filter((each) => checkRoutineProfile(each, { into: 'new' }) === null).sort((a, b) => a.name.localeCompare(b.name)) : []
  const [profileId, setProfileId] = useState<string | null>(start.profileId)
  const [readOnly, setReadOnly] = useState(start.readOnly)
  const profile = runnable.find((each) => each.id === profileId) ?? null
  // Where a saved agent's runs go: a conversation of each run's own, or the agent's home, which
  // works in the agent's projects. Either may only look, which the run's message says.
  const homes = useLastReached(useAgentHomeSupported())
  const [into, setInto] = useState<'new' | 'home'>(start.into)
  const home = profile !== null && homes && into === 'home'
  // A run with a conversation of its own may be noted in the agent's home (feature routine-home-notes).
  const notesSupported = features?.includes('routine-home-notes') ?? false
  const hasHome = useCore((s) => profile !== null && agentHome(profile, s.conversations) !== null)
  const [noteHome, setNoteHome] = useState(start.noteHome)
  const notesHome = noteHome ?? hasHome
  const reads = readOnly
  const [agent, setAgent] = useState<RoutineAgent>(start.agent)
  const [projectPaths, setProjectPaths] = useState<string[]>(() => [...start.projectPaths])
  const [model, setModel] = useState<string | null>(start.model)
  const [effort, setEffort] = useState<string | null>(start.effort)
  const [modelProvider, setModelProvider] = useState<string | null>(start.modelProvider)
  const catalog = useProviderCatalog(profileId || agent === 'auto' ? null : agent, modelProvider)
  const [kind, setKind] = useState<Kind>(start.kind)
  const [time, setTime] = useState(start.time)
  const [days, setDays] = useState<number[]>(() => [...start.days])
  const [every, setEvery] = useState(start.every)
  const [minute, setMinute] = useState(start.minute)
  const [expression, setExpression] = useState(start.expression)
  const [preview, setPreview] = useState<{ expression: string; rpc: typeof rpc; result: CronPreview | null } | null>(null)
  // What becomes of a run that ends well (feature routine-handoff): its result goes on as a task
  // to a named agent, saved agent or team, started at once or kept for the user.
  const handoffSupported = features?.includes('routine-handoff') ?? false
  const [handoffOn, setHandoffOn] = useState(start.handoffOn)
  const [handoffTarget, setHandoffTarget] = useState<string | null>(start.handoffTarget)
  const [handoffAutoStart, setHandoffAutoStart] = useState(start.handoffAutoStart)
  const [handoffInstruction, setHandoffInstruction] = useState(start.handoffInstruction)
  // The command that decides whether a scheduled run goes at all (feature routine-precheck).
  const precheckSupported = features?.includes('routine-precheck') ?? false
  const [precheckCommand, setPrecheckCommand] = useState(start.precheckCommand)
  const [precheckTimeout, setPrecheckTimeout] = useState(start.precheckTimeout)
  const [busy, setBusy] = useState(false)
  const at = useHostPlace()
  const attached = useComposerImages(DEFAULT_CHAT_IMAGES, start.images)
  const submitting = useRef(false)
  const shown = useRef(false)
  useEffect(() => { shown.current = true; return () => { shown.current = false } }, [])

  useEffect(() => {
    const element = dialog.current
    if (element && !element.open) element.showModal()
    titleInput.current?.focus()
    dismissError()
    return () => element?.close()
  }, [])

  const cronExpression = expression.trim()
  const previewResult = preview?.expression === cronExpression && preview.rpc === rpc ? preview : null
  useEffect(() => {
    if (!rpc || !connected || !cronSupported || kind !== 'cron' || !cronExpression) return
    let current = true
    const connection = rpc
    async function requestPreview() {
      const started = performance.now()
      try {
        const result = await connection.call('routines.previewCron', { expression: cronExpression })
        if (!current) return
        setPreview({ expression: cronExpression, rpc: connection, result })
        const first = result.times[0]
        if (first !== undefined) {
          const delay = first - result.checkedAt - (performance.now() - started)
          timer = setTimeout(() => {
            setPreview(null)
            void requestPreview()
          }, Math.min(2_147_483_647, Math.max(250, delay)))
        }
      } catch {
        if (current) setPreview({ expression: cronExpression, rpc: connection, result: null })
      }
    }
    let timer = setTimeout(() => void requestPreview(), 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [connected, cronSupported, kind, cronExpression, rpc])

  const schedule = scheduleFrom(kind, time, days, every, minute, cronExpression)
  const next = kind === 'cron' ? null : nextOccurrence(schedule, Date.now())
  const cronPreview = previewResult?.result
  const cronTimes = cronPreview?.times.length
    ? new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'medium', timeStyle: 'short', timeZone: cronPreview.timeZone })
    : null
  const agentDefaultModels = useCore((s) => s.chatSettings?.agentDefaultModels)
  const agentDefault = agent !== 'auto' ? agentDefaultModelChoice(agent, modelProvider, agentDefaultModels, catalog) : undefined
  // What the change of host is still told of, until each is touched.
  const [told, setTold] = useState({ projects: true, runner: true, handoff: true })
  const touch = (part: keyof typeof told) => setTold((current) => current[part] ? { ...current, [part]: false } : current)
  // A model brought from another host goes once this one's models are in without it.
  const gone = moved !== null && told.runner && model !== null && model === moved.draft.model && Boolean(catalog?.models.length) && !catalog?.models.some((each) => each.id === model)
  const chosenModel = gone ? null : model
  const modelId = chosenModel ?? agentDefault?.model ?? catalog?.models.find((each) => each.isDefault)?.id ?? null
  const efforts = catalog?.models.find((each) => each.id === modelId)?.efforts ?? []
  // A saved effort outlives a catalog still on its way, or one that could not be read: the picker
  // offers nothing then, and dropping it would silently change the rule. Once the catalog answers,
  // an effort the model no longer takes is left out.
  const chosenEffort = effort !== null && !gone && (!catalog || efforts.includes(effort)) ? effort : null
  const hasPrompt = text.trim() !== '' || attached.images.length > 0
  const validSchedule = kind === 'cron' ? cronSupported && Boolean(cronPreview?.times.length) : kind === 'manual' || next !== null
  // The agent a routine named may have gone since, or become one no routine can run.
  const runnerGone = profileId !== null && profile === null
  // How its run goes with nobody watching: allowed everything, held to reading, or waiting for the user.
  const run = profile ? routineProfileRun(profile, { readOnly: reads }) : null
  const handoffTeam = handoffIsTeam(handoffTarget)

  function handoffFields(): RoutineHandoff | null {
    if (!handoffOn || handoffTarget === null) return null
    const note = handoffInstruction.trim()
    const base = note ? { instruction: note } : {}
    if (handoffTarget.startsWith(PROFILE)) return { kind: 'profile', profileId: handoffTarget.slice(PROFILE.length), ...base, ...(handoffAutoStart ? {} : { autoStart: false }) }
    // A team's task cannot run unattended, so it never carries autoStart (core keeps it pending).
    if (handoffTeam) return { kind: 'squad', squadId: handoffTarget.slice(SQUAD.length), ...base }
    const agent = AgentKind.safeParse(handoffTarget)
    return agent.success ? { kind: 'agent', agent: agent.data, ...base, ...(handoffAutoStart ? {} : { autoStart: false }) } : null
  }
  // Set, but not one core takes: undefined.
  const command = precheckCommand.trim()
  const timeoutSeconds = Number.isNaN(precheckTimeout) || precheckTimeout === PRECHECK_TIMEOUT_SECONDS ? undefined : precheckTimeout
  const precheck = command ? RoutinePrecheck.safeParse({ command, ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }) }).data : null
  const precheckHomeless = precheckSupported && command !== '' && precheckFolder({ projectPaths: home ? [] : projectPaths }) === null
  // Whether the model is there is not known until the models are in.
  const lookingUp = moved !== null && told.runner && model !== null && agent !== 'auto' && optionsSupported && catalog === undefined
  const canSubmit = connected && !away && !busy && !lookingUp && attached.uploading === 0 && hasPrompt && validSchedule && !runnerGone && (!handoffOn || handoffTarget !== null) && (!precheckSupported || (precheck !== undefined && !precheckHomeless))

  async function submit() {
    if (!canSubmit || submitting.current) return
    submitting.current = true
    setBusy(true)
    dismissError()
    const fields: RoutineFields = {
      title: title.trim() || text.trim().split('\n')[0]?.slice(0, 40) || t('OverviewView.routines'),
      schedule,
      ...(conversationModeSupported ? { conversationMode } : {}),
      ...(handoffSupported ? { handoff: handoffFields() } : {}),
      ...(precheckSupported ? { precheck: precheck ?? null } : {}),
      target: profile ? {
        kind: 'profile',
        profileId: profile.id,
        into: home ? 'home' : 'new',
        projectPaths: home ? [] : projectPaths,
        text: text.trim(),
        ...(attached.images.length ? { images: attached.images.map((image) => image.id) } : {}),
        ...(reads && profile.capability === 'develop' ? { readOnly: true } : {}),
        ...(notesSupported && !home ? { noteHome: notesHome } : {})
      } : {
        kind: 'new',
        agent,
        projectPaths,
        text: text.trim(),
        ...(attached.images.length ? { images: attached.images.map((image) => image.id) } : {}),
        ...(providersSupported && agent !== 'auto' && modelProvider ? { modelProvider } : {}),
        ...(agent !== 'auto' && chosenModel ? { model: chosenModel } : {}),
        ...(agent !== 'auto' && chosenEffort ? { effort: chosenEffort } : {})
      }
    }
    const saved = routine ? await updateRoutine(host, routine.id, fields)
      : proposal ? await acceptProposal(host, proposal, { kind: 'routine', fields: { ...fields, ...(seed?.enabled === false ? { enabled: false } : {}) } })
        : await createRoutine(host, fields)
    submitting.current = false
    setBusy(false)
    if (!saved) return
    if (!routine) createdOn(host)
    onClose()
  }

  // One saved stays where it is. Those that take routines, and those that cannot say now.
  const lacking = useHosts((s) => s.rpc !== null && !s.rpc.features.includes('routines')).filter(({ value }) => value).map((each) => each.host)
  const chooses = useHostsToChoose().filter(({ key }) => !lacking.includes(key)).length > 1 && !routine && onMove !== undefined
  const providers = useCore((s) => s.modelProviders)
  const modelLabel = (id: string | null) => id && (catalog?.models.find((each) => each.id === id)?.label ?? id)
  const runnerWith = (own: string | null) => profile?.name ?? (agent === 'auto' ? AUTO_AGENT_LABEL() : [agentLabel(agent), providers.find(({ id }) => id === modelProvider)?.name ?? own, modelLabel(chosenModel), chosenEffort && effortLabel(chosenEffort)].filter(Boolean).join(' · '))
  async function setHost(next: HostKey) {
    if (busy || attached.uploading > 0 || !onMove) return
    setBusy(true)
    try {
      const draft: RoutineDraft = {
        title, text, images: attached.images, conversationMode, profileId, readOnly, into, noteHome, agent, projectPaths, modelProvider, model: chosenModel, effort: chosenEffort,
        kind, time, days, every, minute, expression, handoffOn, handoffTarget, handoffAutoStart, handoffInstruction, precheckCommand, precheckTimeout
      }
      const there = await moveRoutine(host, next, draft, runnerWith(null), (missing) => projectNames(host, missing))
      if (!shown.current) return
      if (there) onMove(next, there)
      else showError(t('HostChoice.imagesNotMoved', { host: hostName(next) }))
    } catch (failure) {
      if (shown.current) showError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }
  const runnerNow = !moved || !told.runner ? null
    : moved.runner.changed ? runnerWith(t('ProviderPicker.ownAccount', inShort(at)))
      : gone ? t('AgentModelPicker.agentDefaultModel')
        : effort !== null && effort === moved.draft.effort && catalog && chosenEffort === null ? t('HostChoice.defaultEffort') : null

  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.repeat && isShortcut('submit-form', event.nativeEvent)) {
      event.preventDefault()
      void submit()
    }
  }
  const onBackdrop = (event: MouseEvent) => {
    if (event.target === dialog.current) onClose()
  }
  const toggleDay = (day: number) => setDays((current) => (current.includes(day) ? current.filter((each) => each !== day) : [...current, day]))

  return (
    <dialog
      ref={dialog}
      className="modal routine-editor"
      aria-labelledby={`${ids}-heading`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={onKeyDown}
      onClick={onBackdrop}
    >
      <div className="modal-body">
        <header className="modal-header">
          {chooses ? <h2 id={`${ids}-heading`}>{t('RoutineEditor.newRoutine')}</h2>
            : <NamedTitle id={`${ids}-heading`}>{routine ? t('RoutineEditor.editRoutine') : t('RoutineEditor.newRoutine')}</NamedTitle>}
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}>×</button>
        </header>
        <EditorAway />

        <label className="modal-field">
          <span className="modal-label">{tr('RoutineEditor.name', { value1: <span className="modal-optional">{t('RoutineEditor.useTheFirstInstructionLineIfEmpty')}</span> })}</span>
          <input ref={titleInput} className="input modal-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('RoutineEditor.forExampleDailyCodeReview')} maxLength={200} />
        </label>

        <div className="modal-field">
          <span className="modal-label" id={`${ids}-prompt`}>{t('RoutineEditor.whatAgentShouldDoEachRun')}</span>
          <div className="chat-input-card routine-editor-card" onDragOver={attached.handlers.onDragOver} onDrop={attached.handlers.onDrop}>
            <ChatImageStrip images={attached.images} uploading={attached.uploading} onRemove={attached.remove} />
            <textarea
              className="chat-input routine-editor-prompt"
              aria-labelledby={`${ids}-prompt`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={attached.handlers.onPaste}
              placeholder={t('RoutineEditor.writeInstructionsAsInChatEachScheduledRun')}
              rows={4}
            />
            <div className="chat-options routine-editor-options">
              <ChatAddMenu disabled={busy} onAdd={attached.add} />
              <ChatPicker
                label="agent"
                value={profileId ? `${PROFILE}${profileId}` : agent}
                placeholder={t('RoutineEditor.pickRunner')}
                search={{ label: t('RoutineEditor.searchAgents'), empty: t('RoutineEditor.noMatchingAgents') }}
                options={[
                  ...runnable.map((each) => ({ value: `${PROFILE}${each.id}`, label: each.name, description: t('RoutineEditor.savedAgentOn', { agent: agentLabel(each.agent) }), icon: <AgentAvatar id={each.id} /> })),
                  ...installed.map((kind) => ({ value: kind, label: agentLabel(kind) })),
                  { value: 'auto', label: AUTO_AGENT_LABEL(), description: t('RoutineEditor.useAnAgentWithAvailableQuotaWhenDue') }
                ]}
                disabled={busy}
                onChange={(value) => {
                  touch('runner')
                  if (value.startsWith(PROFILE)) { setProfileId(value.slice(PROFILE.length)); return }
                  const picked = RoutineAgent.safeParse(value)
                  if (picked.success) { setProfileId(null); setAgent(picked.data); setModel(null); setEffort(null); setModelProvider(picked.data === 'auto' ? null : useHostPreferences.of(host).getState().defaultProviders[picked.data] ?? null) }
                }}
              />
              {profile?.capability === 'develop' && (
                <label className="routine-editor-reads"><input type="checkbox" checked={readOnly} disabled={busy} onChange={(event) => setReadOnly(event.target.checked)} />{t('RoutineEditor.readOnlyRun')}</label>
              )}
              {!profileId && agent !== 'auto' && (optionsSupported || (providersSupported && agentDescriptor(agent).capabilities.modelProviders.length > 0)) && (
                <AgentRoutePicker
                  agent={agent}
                  catalog={optionsSupported ? catalog : null}
                  choice={{ model: chosenModel ?? undefined, effort: chosenEffort ?? undefined }}
                  defaultSelection={agentDefault}
                  modelProvider={modelProvider}
                  onProvider={providersSupported ? (value) => { touch('runner'); setModelProvider(value); setModel(null); setEffort(null) } : undefined}
                  disabled={busy}
                  onChange={(choice) => { touch('runner'); setModel(choice.model ?? null); setEffort(choice.effort ?? null) }}
                />
              )}
              {profile ? !profile.modelProvider && <AgentQuotaHint agent={profile.agent} className="routine-editor-quota" />
                : !profileId && agent !== 'auto' && !modelProvider && <AgentQuotaHint agent={agent} className="routine-editor-quota" />}
              <span className="chat-dock-spacer" />
              {runnerNow && moved && <ChangedHint now={runnerNow} was={moved.runner.was} />}
              {chooses && <HostPicker value={host} among={(key) => !lacking.includes(key)} upOnly onChange={(next) => { if (next) void setHost(next) }} label={t('BackendLocation.title')} align="end" disabled={busy || attached.uploading > 0} />}
              {!home && <ProjectPicker projects={projectPaths.map((path) => ({ path, worktreePath: null }))} onChange={(paths) => { touch('projects'); setProjectPaths(paths) }} locked={busy} />}
              {!home && moved && moved.projects !== null && told.projects && <ProjectsHint was={moved.projects} all={projectPaths.length === 0} />}
            </div>
          </div>
          {!profileId && agent === 'auto' && <span className="muted routine-editor-note">{t(conversationMode === 'reuse' ? 'RoutineEditor.pickAgentOnFirstRun' : 'RoutineEditor.useWhicheverAgentHasAvailableQuotaWhenDue')}</span>}
          {runnerGone && <span className="modal-error routine-editor-note" role="alert">{t('RoutineEditor.runnerGone')}</span>}
        </div>

        {profile && homes && (
          <div className="modal-field">
            <span className="modal-label" id={`${ids}-into`}>{t('RoutineEditor.sendInto')}</span>
            <Segmented labelId={`${ids}-into`} value={into} options={[{ value: 'new', label: t('RoutineEditor.intoNew') }, { value: 'home', label: t('RoutineEditor.intoHome') }]} onChange={setInto} />
            <span className="muted routine-editor-note">
              {home ? t('RoutineEditor.intoHomeHint', { name: profile.name }) : t('RoutineEditor.intoNewHint')}
              {home && run?.kind === 'allowed' && agentMode(profile) === null && ` ${t('RoutineEditor.intoHomeAllowed')}`}
            </span>
            {notesSupported && !home && (
              <label className="routine-editor-reads"><input type="checkbox" checked={notesHome} disabled={busy} onChange={(event) => setNoteHome(event.target.checked)} />{t('RoutineEditor.noteHome')}</label>
            )}
            {notesSupported && !home && notesHome && <span className="muted routine-editor-note">{hasHome ? t('RoutineEditor.noteHomeHint') : t('RoutineEditor.noteHomeLater')}</span>}
          </div>
        )}

        {/* A run sent into the agent's home goes on there already. */}
        {conversationModeSupported && !home && (
          <div className="modal-field">
            <span className="modal-label" id={`${ids}-conversation-mode`}>{t('RoutineEditor.conversationMode')}</span>
            <Segmented labelId={`${ids}-conversation-mode`} value={conversationMode} options={CONVERSATION_MODES} onChange={setConversationMode} />
          </div>
        )}

        <div className="modal-field">
          <span className="modal-label" id={`${ids}-when`}>{t('RoutineEditor.when')}</span>
          <Segmented labelId={`${ids}-when`} value={kind} options={cronSupported ? KIND_OPTIONS : KIND_OPTIONS.filter((option) => option.value !== 'cron')} onChange={setKind} />
          <div className="routine-editor-when">
            {(kind === 'daily' || kind === 'weekdays' || kind === 'weekly') && (
              <input type="time" className="input routine-editor-time" aria-label={t('RoutineEditor.time')} value={time} onChange={(e) => setTime(e.target.value)} />
            )}
            {kind === 'weekly' && (
              <div className="routine-editor-days" role="group" aria-label={t('RoutineEditor.weekday')}>
                {WEEK.map((day) => (
                  <button key={day} type="button" role="checkbox" aria-checked={days.includes(day)} className="weekday-toggle" onClick={() => toggleDay(day)}>
                    {WEEKDAY_LABEL[day]}
                  </button>
                ))}
              </div>
            )}
            {kind === 'hourly' && (
              <>
                <div className="routine-editor-every">{tr('RoutineEditor.everyHours', {
                  value1: <ChatPicker label={t('RoutineEditor.hourInterval')} value={String(every)} placeholder="" size="large" placement="below"
                    options={HOURLY_EVERY.map((count) => ({ value: String(count), label: String(count) }))} onChange={(value) => setEvery(Number(value))} />
                })}</div>
                <label className="routine-editor-every">{tr('RoutineEditor.atMinute', {
                  value1: <input
                    type="number"
                    className="input routine-editor-minute"
                    aria-label={t('RoutineEditor.triggerMinute')}
                    aria-invalid={!validSchedule}
                    min={0}
                    max={59}
                    step={1}
                    value={Number.isNaN(minute) ? '' : minute}
                    onChange={(e) => setMinute(e.target.valueAsNumber)}
                  />
                })}</label>
              </>
            )}
            {kind === 'cron' && (
              <div className="routine-editor-cron">
                <input className="input" aria-label={t('RoutineEditor.cronExpression')} aria-describedby={`${ids}-cron-help`}
                  aria-invalid={Boolean(previewResult && !validSchedule)} value={expression} maxLength={MAX_CRON_LENGTH}
                  placeholder="0 9 1 * *" spellCheck={false} onChange={(event) => setExpression(event.target.value)} />
                <span id={`${ids}-cron-help`} className="muted routine-editor-note">{t('RoutineEditor.cronHint')}</span>
                <div className="routine-editor-note" aria-live="polite">
                  {cronExpression && !previewResult && <span className="muted">{t('RoutineEditor.cronChecking')}</span>}
                  {previewResult && !cronPreview && <span className="modal-error">{t('RoutineEditor.cronUnavailable')}</span>}
                  {cronPreview && !cronTimes && <span className="modal-error">{t('RoutineEditor.cronInvalid')}</span>}
                  {cronPreview && cronTimes && (
                    <>
                      <span className="muted">{t('RoutineEditor.cronNextRuns', { zone: cronPreview.timeZone })}</span>
                      <ul>{cronPreview.times.map((time) => <li key={time}>{cronTimes.format(time)}</li>)}</ul>
                    </>
                  )}
                </div>
              </div>
            )}
            <span className="muted routine-editor-note">
              {kind === 'manual' && t('RoutineEditor.runsOnlyWhenYouClickRunNow')}
              {kind === 'weekly' && days.length === 0 && t('RoutineEditor.chooseAWeekday')}
              {kind === 'hourly' && !validSchedule && t('RoutineEditor.minuteRange')}
              {next !== null && t('RoutineEditor.next', { value1: scheduleTime(next, Date.now()) })}
            </span>
          </div>
        </div>

        {/* What becomes of a run that ends well (feature routine-handoff). */}
        {handoffSupported && (
          <div className="modal-field">
            <span className="modal-label" id={`${ids}-handoff`}>{t('RoutineEditor.handoff')}</span>
            <label className="routine-editor-reads"><input type="checkbox" checked={handoffOn} disabled={busy} onChange={(event) => setHandoffOn(event.target.checked)} />{t('RoutineEditor.handoffEnable')}</label>
            {handoffOn && (
              <div className="routine-editor-handoff">
                <div className="routine-editor-handoff-row">
                  <HandoffTargetPicker
                    value={handoffTarget}
                    disabled={busy}
                    onChange={(value) => { touch('handoff'); setHandoffTarget(value); if (handoffIsTeam(value)) setHandoffAutoStart(false) }}
                  />
                  {!handoffTeam && (
                    <span className="routine-editor-handoff-start">
                      <span className="modal-label" id={`${ids}-handoff-start`}>{t('RoutineEditor.handoffStart')}</span>
                      <Segmented
                        labelId={`${ids}-handoff-start`}
                        value={handoffAutoStart ? 'start' : 'keep'}
                        options={HANDOFF_START_OPTIONS}
                        onChange={(value) => setHandoffAutoStart(value === 'start')}
                      />
                    </span>
                  )}
                </div>
                {handoffTeam && <span className="muted routine-editor-note">{t('RoutineEditor.handoffSquadNote')}</span>}
                <label className="routine-editor-handoff-note">
                  <span className="modal-label">{t('RoutineEditor.handoffInstruction')}</span>
                  <textarea
                    className="input"
                    value={handoffInstruction}
                    onChange={(event) => setHandoffInstruction(event.target.value)}
                    placeholder={t('RoutineEditor.handoffInstructionHint')}
                    rows={2}
                    maxLength={10000}
                  />
                </label>
                <span className="muted routine-editor-note">{t('RoutineEditor.handoffHint')}</span>
              </div>
            )}
          </div>
        )}

        {moved && moved.handoff !== null && told.handoff && <ChangedHint now={handoffSupported ? t('HostChoice.later') : t('HostChoice.noHandoff')} was={moved.handoff} />}

        {precheckSupported && (
          <div className="modal-field">
            <details className="routine-editor-precheck" open={start.precheckCommand !== '' || undefined}>
              <summary><ChevronRightIcon />{t('RoutineEditor.precheck')}<span className={command ? 'routine-editor-precheck-now mono' : 'routine-editor-precheck-now'}>{command || t('RoutineEditor.precheckEvery')}</span></summary>
              <div className="routine-editor-precheck-fields">
                <textarea
                  className="input routine-editor-precheck-command"
                  aria-label={t('RoutineEditor.precheckCommand')}
                  aria-describedby={`${ids}-precheck-help`}
                  value={precheckCommand}
                  disabled={busy}
                  onChange={(event) => setPrecheckCommand(event.target.value)}
                  rows={2}
                  maxLength={4000}
                  spellCheck={false}
                />
                <span id={`${ids}-precheck-help`} className="muted routine-editor-note">{tr('RoutineEditor.precheckHint', { code: (children) => <code>{children}</code> })}</span>
                <label className="routine-editor-every">{t('RoutineEditor.precheckTimeout')}
                  <input
                    type="number"
                    className="input routine-editor-precheck-time"
                    aria-invalid={precheck === undefined}
                    min={1}
                    max={MAX_PRECHECK_TIMEOUT_SECONDS}
                    step={1}
                    placeholder={String(PRECHECK_TIMEOUT_SECONDS)}
                    value={Number.isNaN(precheckTimeout) ? '' : precheckTimeout}
                    disabled={busy}
                    onChange={(event) => setPrecheckTimeout(event.target.valueAsNumber)}
                  />
                </label>
              </div>
            </details>
            {precheck === undefined && <span className="modal-error routine-editor-note" role="alert">{t('RoutineEditor.precheckTimeoutRange', { max: MAX_PRECHECK_TIMEOUT_SECONDS })}</span>}
            {precheckHomeless && <span className="modal-error routine-editor-note" role="alert">{t('RoutineEditor.precheckNeedsProject')}</span>}
          </div>
        )}
        {moved && !precheckSupported && command !== '' && <ChangedHint now={t('HostChoice.noPrecheck')} was={command} />}

        {profile && routineReads(profile, { readOnly: reads }) && <p className="muted routine-editor-mode">{t('RoutineEditor.runsReading')}</p>}
        {run?.kind === 'waits' && profile ? <p className="muted routine-editor-mode">{t('RoutineEditor.runsWaiting', { name: profile.name, mode: modeLabel(profile.agent, run.mode) })}</p>
          : <p className="muted routine-editor-mode">{tr('RoutineEditor.runsUnattendedInModeNothingRunsWhileThe', { value1: UNATTENDED_LABEL[mode], ...settingsLink })}{moved?.mode && moved.mode !== mode && <> <span className="host-changed" role="status">{t('HostChoice.modeThere', { host: hostName(host), was: UNATTENDED_LABEL[moved.mode] })}</span></>}</p>}

        {error && <p className="modal-error" role="alert">{error}<SupportActions error={error} /></p>}

        <footer className="modal-footer">
          <button type="button" className="button" onClick={onClose}>{t('ChatCommandSettings.cancel')}</button>
          <button type="button" className="button primary modal-submit" disabled={!canSubmit} onClick={() => void submit()}>
            {routine ? t('FileEditor.save') : t('RoutineEditor.create')}
            {submitKey && <kbd>{submitKey}</kbd>}
          </button>
        </footer>
      </div>
    </dialog>
  )
}
