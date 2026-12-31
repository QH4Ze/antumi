import { useState, type ReactNode } from 'react'
import { getLocale, localized, t } from '../i18n'
import { accountsSupported, agentBypassMode, agentDescriptor, permissionModesForClient, agentModeText, hasReadOnlyFence, helperAllowsMode, isHelper, readOnlyManaged, squadTakesMode, startModes, ChatPermissionMode, type AgentKind, type ChatItem, type ChatModel, type ChatOption, type Conversation } from '@antumi/protocol'
import { setConversationAccount, useCore, useHostKey, usePerform } from '../core-store'
import { showError } from '../window-store'
import { openHostSettings } from '../front-host'
import { agentDefaultModelChoice, useAgentCatalogState } from '../agent-models'
import { providerFor, servingProviders } from '../model-provider-choice'
import { beginPermissionSwitch, endPermissionSwitch, usePermissionSwitching } from '../permission-switching'
import { cancelHandoff, chooseHandoffMode, proposeHandoff } from '../chat-handoff'
import type { ComposerHandoff } from './ChatHandoff'
import { providerOptions } from './ProviderPicker'
import { askConfirm } from '../confirm-dialog'
import { accountPickerOptions } from './AccountPicker'
import { ChatPicker, modelMeta, type PickerOption } from './ChatPicker'
import { ContextUsage } from './ContextUsage'
import { ModelRoutePicker, type RoutePermission } from './ModelRoutePicker'
import { RouteBadge, routeText } from './RouteBadge'
import { useAgentIdentity } from '../agent-identity'
import { useHostPlace } from '../host-place'
import { usePreferences } from '../preferences'
import { useNow } from '../usage-format'
import { AgentIcon, LockIcon, ShieldCheckIcon, ShieldEllipsisIcon, ShieldIcon, ShieldOffIcon, ShieldPlusIcon, ShieldXIcon } from './icons'

export type StateItem = Extract<ChatItem, { kind: 'state' }>
// The fixed provider's row in the route's column; never sent, as nothing there can be picked.
const FIXED_ROUTE = '\u0000fixed'
// note: which mode the agent the draft goes to is set to, shown beside the picker.
export type RepairPermission = { value: string | null; options: readonly PickerOption[]; note?: string; disabled: boolean; onChange: (value: string) => void }

export function modeLabel(agent: AgentKind, mode: string): string {
  return agentModeText(agent, mode, getLocale())?.label ?? mode
}

export function modeDescription(agent: AgentKind, mode: string): string | null {
  return agentModeText(agent, mode, getLocale())?.description ?? null
}

export function globalPermissionModeLabel(mode: ChatPermissionMode): string {
  switch (mode) {
    case 'ask': return t('SettingsPage.defaultPermissionAsk')
    case 'acceptEdits': return t('SettingsPage.defaultPermissionAcceptEdits')
    case 'auto': return t('SettingsPage.defaultPermissionAuto')
    case 'plan': return t('SettingsPage.defaultPermissionPlan')
    case 'readOnly': return t('SettingsPage.defaultPermissionReadOnly')
    case 'bypass': return t('SettingsPage.defaultPermissionBypass')
    default: return mode
  }
}

export function globalPermissionModeDescription(mode: ChatPermissionMode): string {
  switch (mode) {
    case 'ask': return t('SettingsPage.defaultPermissionAskDescription')
    case 'acceptEdits': return t('SettingsPage.defaultPermissionAcceptEditsDescription')
    case 'auto': return t('SettingsPage.defaultPermissionAutoDescription')
    case 'plan': return t('SettingsPage.defaultPermissionPlanDescription')
    case 'readOnly': return t('SettingsPage.defaultPermissionReadOnlyDescription')
    case 'bypass': return t('SettingsPage.defaultPermissionBypassDescription')
    default: return ''
  }
}

// A shield per mode, the mark inside saying how much it asks; a mode an agent names for itself has none.
export function modeIcon(mode: string | null): ReactNode {
  switch (mode) {
    case 'ask': return <ShieldIcon />
    case 'acceptEdits': return <ShieldPlusIcon />
    case 'auto': return <ShieldCheckIcon />
    case 'plan': return <ShieldEllipsisIcon />
    case 'readOnly': return <LockIcon />
    case 'dontAsk': return <ShieldXIcon />
    case 'bypass': case 'fullAccess': case 'danger-full-access': return <ShieldOffIcon />
    default: return undefined
  }
}

// The modes as the picker lists them; one the agent offers but cannot be picked now stays greyed.
export function modeOptions(agent: AgentKind, modes: readonly string[], offered: readonly string[] = modes): PickerOption[] {
  return modes.map((mode) => ({
    value: mode,
    label: modeLabel(agent, mode),
    icon: modeIcon(mode),
    description: agentModeText(agent, mode, getLocale())?.description ?? null,
    disabled: !offered.includes(mode)
  }))
}

// Only the modes worth a second look stand out: planning, and running with nothing asked.
export function modeTone(mode: string | null): string | undefined {
  return mode === 'fullAccess' || mode === 'danger-full-access' ? 'bypass' : mode === 'plan' || mode === 'bypass' ? mode : undefined
}

// Shared with core, which starts runs nobody watches in them (unattendedPermission), and the phone.
export { defaultStartMode, startModes } from '@antumi/protocol'

export function useAgentBackend(agent: AgentKind | null, onProvider = false): string | null {
  const runtime = useCore((s) => (agent ? s.environment?.checks.find((check) => check.tool === agent)?.runtime?.active ?? null : null))
  if (!agent) return null
  return (onProvider ? agentDescriptor(agent).providerBackend : undefined) ?? runtime
}

// What a stopped conversation can start in next: keeps its last stage's modes (existing stages
// stay on their own backend), or follows the active backend's modes when no stage has run yet.
export function nextStartModes(agent: AgentKind, stateModes: readonly string[], defaultModel: ChatModel | undefined, backend: string | null, planOnly: boolean, onProvider = false): string[] {
  if (planOnly) return ['plan']
  const descriptor = agentDescriptor(agent)
  const backendModes = onProvider && descriptor.providerModes ? descriptor.providerModes : backend ? descriptor.backendModes?.[backend] : undefined
  const base = stateModes.length > 0 ? stateModes : startModes(agent, defaultModel, backend, onProvider)
  const bypass = agentBypassMode(agent)
  const canBypass = stateModes.length === 0 && backendModes
    ? backendModes.includes(bypass)
    : descriptor.capabilities.bypass
  return [...base.filter((mode) => mode !== bypass), ...(canBypass ? [bypass] : [])]
}

const EFFORT_LABEL: Record<string, string> = localized(() => ({
  default: t('ChatOptionsBar.defaultEffort'),
  none: t('ChatOptionsBar.none'),
  minimal: t('ChatOptionsBar.minimal'),
  low: t('ChatOptionsBar.low'),
  medium: t('ChatOptionsBar.medium'),
  high: t('ChatOptionsBar.high'),
  xhigh: t('ChatOptionsBar.extraHigh'),
  max: t('ChatOptionsBar.maximum'),
  ultra: t('ChatOptionsBar.ultra'),
  persistent: t('ChatOptionsBar.persistent')
}))

export function effortLabel(effort: string): string {
  return EFFORT_LABEL[effort] ?? effort
}

// A level that works differently from a deeper think says so; the rest are named by their label.
export function effortOption(effort: string): PickerOption {
  return { value: effort, label: effortLabel(effort), description: effort === 'persistent' ? t('ChatOptionsBar.persistentHint') : null }
}

// A provider also lets the user clear an explicit tier between turns.
export function serviceTierOptions(supported: boolean, agent: AgentKind, onProvider: boolean, model: Pick<ChatModel, 'serviceTiers'> | undefined): PickerOption[] | null {
  if (!supported || !agentDescriptor(agent).capabilities.serviceTiers || !model?.serviceTiers) return null
  return [...(onProvider ? [{ value: 'inherit', label: t('AgentProfiles.defaultSpeed') }] : []), { value: 'default', label: 'Standard' },
    ...model.serviceTiers.filter((tier) => tier.id !== 'default').map((tier) => ({ value: tier.id, label: tier.name, description: tier.description || null }))]
}

// A choice the stage reports but does not list (a mode Antumi has no name for) still shows.
function withCurrent(values: readonly string[], current: string | null): string[] {
  return current && !values.includes(current) ? [current, ...values] : [...values]
}

// Whether the toolbar lets the provider be switched. A conversation that inherits it from a profile,
// squad, discussion or parent shows the composer's route badge instead.
export function switchesProvider(conversation: Pick<Conversation, 'agent' | 'squadRunId' | 'parentConversationId' | 'workspaceReadOnly' | 'profile' | 'discussionId' | 'helperOf'>, features: readonly string[]): boolean {
  const inherits = Boolean(conversation.squadRunId || conversation.parentConversationId || conversation.workspaceReadOnly || conversation.profile || conversation.discussionId) || isHelper(conversation)
  return features.includes('provider-selection-v2') && agentDescriptor(conversation.agent).capabilities.modelProviders.length > 0 && !inherits
}

// A member of a running team, whose mode core lets the user switch for the rest of the run
// (squad-member-mode-switch); one fenced to read only stays as it is.
export function squadMemberModeSwitchable(conversation: Pick<Conversation, 'squadRunId' | 'parentConversationId' | 'workspaceReadOnly' | 'readOnlyByInstruction'>): boolean {
  return Boolean(conversation.squadRunId) && !conversation.parentConversationId && !hasReadOnlyFence(conversation)
}

// The composer's toolbar, inside its box after the ＋: where the agent runs on the left (its mark,
// opening the whole route with provider or account, then the model, the effort and the speed as
// controls of their own); on the right, how freely it may act beside how full its context is. The route changes between
// turns, the mode at any time. With no agent running, the
// choices are for the next start, from what the last stage offered: as chosen since, or as that
// stage left them. Imported histories get their choices from the agent until first resumed.
// permissionOnly: just the mode, for a team member at work, whose composer is the steer box.
// handoff: the other agents the chat can go to, listed in the route's row of agents. Picking one
// turns the same menu to its route (the menu stays open), and its mode stands on the right; picking
// the agent at work calls it off. Mid-turn the agent at work keeps its route but the row stays open,
// as a handoff stops it. handoffDisabled: a handoff or start under way holds the whole menu.
// optionsSupported: off, an older core takes no options, and the route shows for the handoff alone.
export function ChatOptionsBar({ conversation, state, compact = false, repairPermission, permissionOnly = false, handoff, handoffDisabled = false, optionsSupported = true }: { conversation: Conversation; state: StateItem | null; compact?: boolean; repairPermission?: RepairPermission; permissionOnly?: boolean; handoff?: ComposerHandoff; handoffDisabled?: boolean; optionsSupported?: boolean }) {
  const at = useHostPlace()
  const host = useHostKey()
  const perform = usePerform()
  const { id, agent, chatOptions: next } = conversation
  const identity = useAgentIdentity(conversation)
  // One of an agent that only reads, told so rather than fenced, is the user's to switch.
  const managed = Boolean(conversation.squadRunId || conversation.parentConversationId) || (conversation.readOnlyByInstruction ? readOnlyManaged(conversation) : Boolean(conversation.workspaceReadOnly))
  // A team member's mode, not its model, is the user's to adjust for the rest of its run.
  const memberMode = useCore((s) => s.rpc?.features.includes('squad-member-mode-switch') ?? false) && squadMemberModeSwitchable(conversation)
  const modeManaged = managed && !memberMode
  const running = conversation.sessionId !== null
  const switchingPermission = usePermissionSwitching(id) !== null
  const providerSwitchable = useCore((s) => switchesProvider(conversation, s.rpc?.features ?? []))
  const nativeDshPresets = useCore((s) => s.rpc?.features.includes('dsh-native-permission-presets') ?? false)
  const nativeModes = useCore((s) => s.rpc?.features.includes('codebuddy-native-permission-modes') ?? false)
  const tiersSupported = useCore((s) => s.rpc?.features.includes('chat-service-tier') ?? false)
  const providerModelsCurrent = useCore((s) => s.rpc?.features.includes('provider-models-current') ?? false)
  const [switchingProvider, setSwitchingProvider] = useState(false)
  const [pendingEffort, setPendingEffort] = useState<{ id: string; model: string | null; value: string } | null>(null)
  const providers = useCore((s) => s.modelProviders)
  const agentDefaultModels = useCore((s) => s.chatSettings?.agentDefaultModels)
  const accountsOn = useCore((s) => s.rpc?.features.includes('conversation-accounts') ?? false)
  const accounts = useCore((s) => s.accounts)
  const accountReadings = useCore((s) => s.accountUsage)
  const usageDisplay = usePreferences((s) => s.usageDisplay)
  const now = useNow(60_000)
  const activeProvider = providerFor(providers, conversation.modelProvider, agent)
  const activeBackend = useAgentBackend(agent, Boolean(activeProvider))
  // A stage that lists levels only for the model it ran leaves a stopped chat's other models to the catalog, as core checks them.
  const fromCatalog = !running && (!state?.models.length || Boolean(agentDescriptor(agent).partialStageCatalog) || Boolean(conversation.providerChangePending))
  // A stage's list is its provider's models when it started; on a provider the next turn takes the
  // ones saved now, models added or removed since included.
  const onProviderCatalog = Boolean(activeProvider) && providerModelsCurrent
  const { catalog, refreshing: refreshingCatalog, refreshFailed: refreshCatalogFailed, refresh: refreshCatalog } = useAgentCatalogState(agent, optionsSupported && (fromCatalog || onProviderCatalog), activeProvider, conversation.modelProvider, next?.account ?? undefined)
  const stageModels = state?.models ?? []
  const availableModels = conversation.providerChangePending
    ? catalog?.models ?? []
    : (fromCatalog || (!running && onProviderCatalog)) && catalog?.models.length ? catalog.models
      : onProviderCatalog && catalog?.models.length ? catalog.models.map((each) => stageModels.find((staged) => staged.id === each.id) ?? each)
        : stageModels
  // An older core takes options only from a running agent.
  // An older core takes options only from a running agent; where its provider is fixed, it still says so.
  if (!running && !next && !repairPermission && !handoff) return compact ? null : <RouteBadge conversation={conversation} locked={Boolean(conversation.profile || conversation.helperOf || conversation.squadRunId || conversation.discussionId)} tooltipSide="top" />
  // Work the agent left in the background runs on between turns, which take a new model as well.
  const idle = !running || conversation.chat?.turn === 'idle' || Boolean(conversation.chat?.betweenTurns)
  const set = (option: ChatOption, value: string) => {
    if (option !== 'permissionMode' || !running) {
      return perform((rpc) => rpc.call('conversations.setOption', { id, option, value }))
    }
    beginPermissionSwitch(id, value)
    void perform((rpc) => rpc.call('conversations.setOption', { id, option, value }))
      .finally(() => endPermissionSwitch(id))
  }
  const permissionMode = (running ? state?.permissionMode : next?.permissionMode ?? state?.permissionMode) ?? null
  const modelId = (conversation.providerChangePending ? next?.model : running ? state?.model : next?.model ?? state?.model) ?? null
  const agentDefault = !running && !modelId ? agentDefaultModelChoice(agent, conversation.modelProvider, agentDefaultModels, catalog) : undefined
  // A model picked since takes its own default effort unless one was picked for it too.
  const effort = (conversation.providerChangePending ? next?.effort : running ? state?.effort : next?.effort ?? (next?.model && next.model !== state?.model ? null : state?.effort)) ?? (!running && !modelId ? agentDefault?.effort ?? null : null)
  const fallbackModel = (agentDefault ? availableModels.find((each) => each.id === agentDefault.model) : undefined) ?? (agentDefault ? undefined : availableModels.find((each) => each.isDefault))
  // Running stages offer exactly what the runtime reported; stopped ones follow the active backend.
  const waitingModes = nextStartModes(agent, state?.permissionModes ?? [], fallbackModel, activeBackend, Boolean(conversation.planOnly), Boolean(activeProvider))
  const offered = (running
    ? (state?.permissionModes ?? [])
    : !nativeDshPresets && !conversation.planOnly && !state?.permissionModes.length && agentDescriptor(agent).legacyPermissionModes
      ? permissionModesForClient(agent, startModes(agent, fallbackModel, activeBackend, Boolean(activeProvider)), false)
      : waitingModes
  ).filter((mode) => (nativeModes || (mode !== 'dontAsk' && mode !== 'fullAccess')) && (!isHelper(conversation) || helperAllowsMode(mode)) && (!memberMode || squadTakesMode(mode, true)))
  const effectiveModelId = modelId ?? agentDefault?.model ?? null
  const model = availableModels.find((each) => each.id === effectiveModelId)
  const bypass = agentBypassMode(agent)
  const canShowUnavailableBypass = nativeDshPresets && agentDescriptor(agent).bypassWithReferences === false &&
    !modeManaged && !memberMode && !conversation.planOnly && (Boolean(conversation.discussionId) ||
      (running && offered.includes(agentDescriptor(agent).defaultStartMode) && !offered.includes(bypass)))
  const unavailableBypass = canShowUnavailableBypass ? bypass : null
  const unavailableReason = t(conversation.discussionId ? 'DiscussionDraft.permissionRequiresProtectedAttachments' : 'ChatOptionsBar.permissionUnavailableInSession')
  const shown = unavailableBypass && !offered.includes(unavailableBypass) ? [...offered, unavailableBypass] : offered
  const modes = withCurrent(shown, permissionMode)
  const models = model || !effectiveModelId
    ? availableModels
    : [{ id: effectiveModelId, label: effectiveModelId, description: null, efforts: effort ? [effort] : [], isDefault: false }, ...availableModels]
  const tiersFor = (each: Pick<ChatModel, 'serviceTiers'>) => serviceTierOptions(tiersSupported, agent, Boolean(activeProvider), each)
  const serviceTier = running ? state?.serviceTier
    : next?.serviceTier ?? (activeProvider || (next?.model && next.model !== state?.model) ? null : state?.serviceTier)
  const later = running ? null : t('ChatOptionsBar.appliesWhenYouSendTheNextMessage')
  const permission = repairPermission ?? {
    value: permissionMode,
    options: modeOptions(agent, modes, shown).map((option) => {
      if (option.value === unavailableBypass) return { ...option, description: unavailableReason }
      if (conversation.workspaceReadOnly && !conversation.readOnlyByInstruction) return {
        ...option, label: conversation.squadRunId || conversation.profile ? t('ChatOptionsBar.readOnly') : t('ChatOptionsBar.readOnlyCoordination')
      }
      return option
    }),
    disabled: modeManaged || switchingPermission || (!agentDescriptor(agent).capabilities.optionsWhileBusy && !idle),
    onChange: (mode: string) => {
      if (mode === unavailableBypass) showError(unavailableReason)
      else set('permissionMode', mode)
    }
  }
  const permissionLabel = t(repairPermission ? 'SourceTaskDraft.executionPermission' : 'ChatHandoff.permissionMode')
  const permissionDescription = permission.value ? modeDescription(agent, permission.value) : null
  const permissionHint = repairPermission ? t('SourceTaskDraft.executionPermissionHint') : modeManaged ? t(conversation.profile ? 'AgentProfiles.fixedConfig' : 'ChatOptionsBar.useThisSquadSConfiguration') : switchingPermission ? t('ChatOptionsBar.switchingPermission') : memberMode ? t('ChatOptionsBar.squadMemberModeThisRun') : later ?? permissionDescription ?? undefined
  const fixedHint = t(conversation.profile ? 'AgentProfiles.fixedConfig' : 'ChatOptionsBar.useThisSquadSConfiguration')
  // The agent's own accounts list under its own entry, which then shows even with no provider to pick.
  const accountChoice = accountsOn && accounts && accountsSupported(agent) && !conversation.modelProvider && !isHelper(conversation)
    ? accountPickerOptions(accounts, agent, next?.account ?? null, at, { usage: accountReadings, display: usageDisplay, now }) : null
  const served = providerSwitchable ? servingProviders(providers, agent) : []
  // A provider set by a role, team or group chat shows in its column, locked, with what it means.
  const fixedRoute = providerSwitchable ? null : routeText(conversation, at)
  const routeProviders = fixedRoute
    ? [...providerOptions(agent, [], null, at), { value: FIXED_ROUTE, label: fixedRoute.short, description: fixedRoute.title }]
    : (providerSwitchable && (served.length > 0 || conversation.modelProvider)) || accountChoice
      ? providerOptions(agent, served, conversation.modelProvider ?? null, at) : []
  const routeLocked = managed || switchingProvider || switchingPermission || !idle
  const ownLocked = !optionsSupported || routeLocked || (models.length === 0 && routeProviders.length === 0)
  const defaultModelId = effectiveModelId ?? availableModels.find((each) => each.isDefault)?.id ?? null
  // The agent taking over, once picked: the same menu shows its route instead.
  const target = handoff?.target ?? null
  const own = {
    providers: routeProviders,
    provider: fixedRoute ? FIXED_ROUTE : conversation.modelProvider ?? '',
    onProvider: (value: string) => {
        const modelProvider = value || null
        if (!providerSwitchable || modelProvider === (conversation.modelProvider ?? null)) return
        void (async () => {
          if (!await askConfirm({ message: t('ProviderPicker.switchConfirm'), confirm: t('ProviderPicker.switch') })) return
          setSwitchingProvider(true)
          try { await perform((rpc) => rpc.call('conversations.setModelProvider', { id, modelProvider })) }
          finally { setSwitchingProvider(false) }
        })()
    },
    accounts: accountChoice?.options ?? [],
    account: accountChoice?.picked ?? '',
    onAccount: (account: string) => void setConversationAccount(id, account || null),
    onManage: providerSwitchable ? () => openHostSettings(host, 'model-providers') : undefined,
    placeholder: refreshingCatalog ? t('AgentModelPicker.loadingModels') : t('ChatPicker.defaultModel'),
    models: models.map((each) => {
      const tiers = tiersFor(each)
      return { value: each.id, label: each.label, description: each.description, suffix: modelMeta(each), efforts: each.efforts.map(effortOption), ...(tiers ? { tiers } : {}) }
    }),
    model: modelId,
    resolvedModel: defaultModelId,
    effort: pendingEffort?.id === id && pendingEffort.model === modelId ? pendingEffort.value : effort,
    tier: serviceTier ?? (activeProvider ? 'inherit' : null),
    onModel: (value: string) => set('model', value),
    // The released mark stays in place until the agent reports the level: Claude Code does so a moment
    // after core has answered. Refused, it goes back at once; never reported, a second later.
    onEffort: (value: string) => {
      const choice = { id, model: modelId, value }
      const settle = () => setPendingEffort((latest) => latest === choice ? null : latest)
      setPendingEffort(choice)
      void Promise.resolve(set('effort', value)).then((saved) => { if (saved) setTimeout(settle, 1000); else settle() })
    },
    onTier: (value: string) => set('serviceTier', value),
    onRefresh: !routeLocked && optionsSupported ? refreshCatalog : undefined,
    refreshing: refreshingCatalog,
    refreshFailed: refreshCatalogFailed
  }
  const permissionPicker: RoutePermission | undefined = target
    ? handoffPermission(id, target)
    : optionsSupported && (repairPermission || modes.length > 0) ? {
        ...permission,
        buttonIcon: modeIcon(permission.value) ?? <ShieldCheckIcon />,
        label: permissionLabel,
        tone: modeTone(permission.value),
        title: permissionHint
      } : undefined
  const route = (
    <ModelRoutePicker
      agents={handoff?.agents.length ? handoff.agents : [{ value: agent, label: identity.label, icon: <AgentIcon agent={agent} icon={identity.icon} /> }]}
      agent={target?.agent ?? agent}
      onAgent={handoff && ((value) => {
        const picked = handoff.targets.find((each) => each === value)
        if (picked) proposeHandoff(id, picked)
        else cancelHandoff(id)
      })}
      {...(target ? target.route : own)}
      permission={!repairPermission && permissionPicker ? {
        ...permissionPicker,
        buttonIcon: !target && modeManaged ? <LockIcon /> : permissionPicker.buttonIcon
      } : undefined}
      providerFixed={!target && Boolean(fixedRoute)}
      providersLocked={!target && Boolean(conversation.starting)}
      // The agent at work restarts on another provider, so the menu goes first; one taking over
      // only starts with it.
      closeOnProvider={!target}
      tone={target ? 'handoff' : conversation.route?.reason === 'unavailable' ? 'warning' : undefined}
      split
      disabled={handoff ? handoffDisabled : ownLocked}
      routeLocked={Boolean(handoff && !target && ownLocked)}
      title={target ? undefined : fixedRoute && !managed ? fixedRoute.title : managed ? fixedHint : later ?? (idle ? (accountChoice && running ? t('AccountPicker.restarts') : undefined) : t('ChatOptionsBar.changeModelAndReasoningEffortAfterThisTurn'))}
      placement="above"
    />
  )
  return (
    <>
      {!permissionOnly && <>
        {route}
        <span className="chat-dock-spacer" />
      </>}
      {permissionPicker && <ChatPicker {...permissionPicker} placeholder={permissionPicker.label} align="end" />}
      {!target && repairPermission?.note && <span className="chat-repair-note">{repairPermission.note}</span>}
      {switchingPermission && (
        <span className="chat-suggestion-hint" role="status">{t('ChatOptionsBar.switchingPermission')}</span>
      )}
      {!permissionOnly && !compact && !target && optionsSupported && state?.context && <ContextUsage context={state.context} />}
    </>
  )
}

// The permission mode the agent taking over starts in, where core takes it.
function handoffPermission(conversationId: string, target: NonNullable<ComposerHandoff['target']>): RoutePermission | undefined {
  if (!target.mode) return undefined
  return {
    buttonIcon: modeIcon(target.mode) ?? <ShieldCheckIcon />,
    label: t('ChatHandoff.permissionMode'),
    value: target.mode,
    options: modeOptions(target.agent, target.modes),
    tone: modeTone(target.mode),
    onChange: (value) => {
      const picked = ChatPermissionMode.safeParse(value)
      if (picked.success) chooseHandoffMode(conversationId, picked.data)
    }
  }
}
