import { agentDescriptor, agentSupportsReadOnly, ChatPermissionMode, defaultStartMode, heldMode, isAuthoritativeCatalog, needsCatalogForMode, permissionModesForClient, resolveDefaultPermissionMode, restorePermissionMode, startModes, type AgentKind, type AgentProfile, type ChatCatalog, type ChatModel, type ConversationConfiguration } from '@antumi/protocol'
import type { ModelChoice } from './agent-models'
import { rememberedPick, type DraftChoice } from './draft-choices'
import type { DraftCarry } from './window-store'

// What a new conversation starts with, where nothing or not everything was picked for it: the rules
// the new-conversation page and the overview's quick start share.

export type DraftPicks = Record<string, { model?: string; effort?: string; serviceTier?: string }>

export function initialDraftPicks(initial: ConversationConfiguration | undefined, profile: AgentProfile | null, carry: DraftCarry | null, providerId: string | null): DraftPicks {
  return initial ? {
    [`${initial.agent}|${providerId ?? ''}`]: profile && (profile.modelProvider ?? null) !== (initial.modelProvider ?? null)
      ? { model: profile.model ?? undefined, effort: profile.effort ?? undefined }
      : { model: initial.model ?? profile?.model ?? undefined, effort: initial.effort ?? (initial.model == null ? profile?.effort ?? undefined : undefined) }
  } : profile ? { [`${profile.agent}|${providerId ?? ''}`]: { model: profile.model ?? undefined, effort: profile.effort ?? undefined } } : carry?.agent && carry.model ? { [`${carry.agent}|${providerId ?? ''}`]: { model: carry.model } } : {}
}

export function resolveDraftModel(
  picks: DraftPicks,
  agent: AgentKind | null,
  providerId: string | null,
  profile: AgentProfile | null,
  remembered: DraftChoice | undefined,
  catalog: ChatCatalog | null | undefined,
  agentDefault?: ModelChoice
) {
  const pickKey = agent ? `${agent}|${providerId ?? ''}` : null
  const configuredDefault = providerId ? undefined : agentDefault
  const defaultChoice = configuredDefault && isAuthoritativeCatalog(catalog) && !catalog!.models.some((model) => model.id === configuredDefault.model) ? undefined : configuredDefault
  const profilePick = profile ? { model: profile.model ?? undefined, effort: profile.effort ?? undefined } : undefined
  // An installed-agent default takes precedence over stale draftChoices (like global default
  // permission mode), while page-level picks and explicit profile models still win.
  const pick: DraftPicks[string] = (pickKey ? picks[pickKey] : undefined)
    ?? profilePick
    ?? (configuredDefault ? {} : rememberedPick(remembered, catalog?.models))
  const selectedModel = pick.model && (!catalog || catalog.models.some((each) => each.id === pick.model)) ? pick.model : null
  const effectiveModel = selectedModel ?? defaultChoice?.model
  const modelId = effectiveModel ?? catalog?.models.find((each) => each.isDefault)?.id ?? null
  const activeModel = catalog?.models.find((each) => each.id === modelId)
  const effectiveEffort = selectedModel ? pick.effort : pick.effort ?? defaultChoice?.effort
  const effort = effectiveEffort && (!catalog || (activeModel ? activeModel.efforts.includes(effectiveEffort) : effectiveModel === defaultChoice?.model))
    ? effectiveEffort
    : null
  const selectedEffort = pick.effort && (!catalog || (activeModel ? activeModel.efforts.includes(pick.effort) : false))
    ? pick.effort
    : null
  return { pick, selectedModel, modelId, effort, selectedEffort }
}

export type DraftPermissionResolution = {
  mode: ChatPermissionMode | null
  // Non-null when the global default permission mode is not offered by the agent (after its catalog
  // settled where relevant) and the draft fell back to that agent's default mode.
  fallbackFrom: ChatPermissionMode | null
}

export function resolveDraftPermissionMode(input: {
  agent: AgentKind | null
  offeredModes: readonly ChatPermissionMode[]
  profile: AgentProfile | null
  issue: boolean
  reused: boolean
  explicitMode: ChatPermissionMode | undefined
  rememberedMode: ChatPermissionMode | undefined
  investigationMode: ChatPermissionMode | null
  globalDefault: ChatPermissionMode | null | undefined
  catalogLoading: boolean
  backend?: string | null
  onProvider?: boolean
  // Whether core holds an agent that only reads to reading by its instructions, so its mode is the
  // user's to pick (feature read-only-by-instruction); else it is its agent's read-only mode.
  readsByInstruction?: boolean
}): DraftPermissionResolution {
  const { agent, offeredModes, profile, issue, reused, explicitMode, rememberedMode, investigationMode: reading, globalDefault, catalogLoading, backend, onProvider, readsByInstruction = false } = input
  if (!agent) return { mode: null, fallbackFrom: null }
  const readOnly = profile?.capability === 'readOnly'
  if (readOnly && !readsByInstruction) return { mode: agentDescriptor(agent).readOnlyMode, fallbackFrom: null }
  const compatibleMode = (mode: ChatPermissionMode | null | undefined) => {
    if (!mode || offeredModes.includes(mode)) return mode
    return restorePermissionMode(agent, mode)
  }
  if (explicitMode !== undefined) {
    const restored = compatibleMode(explicitMode)
    return {
      mode: restored && offeredModes.includes(restored) ? restored : (issue ? reading : null) ?? defaultStartMode(agent, offeredModes),
      fallbackFrom: null
    }
  }
  // An agent the user holds to a mode starts in it, ahead of the mode last used with its engine.
  const held = profile ? heldMode(profile, offeredModes) : null
  if (held) return { mode: held, fallbackFrom: null }
  // One that only reads starts in its agent's read-only mode where it has one, which the user may change.
  if (readOnly) {
    const { readOnlyMode } = agentDescriptor(agent)
    return { mode: agentSupportsReadOnly(agent) && offeredModes.includes(readOnlyMode) ? readOnlyMode : defaultStartMode(agent, offeredModes), fallbackFrom: null }
  }
  if (issue) return { mode: reading ?? defaultStartMode(agent, offeredModes), fallbackFrom: null }
  const restored = compatibleMode(rememberedMode)
  if (reused) {
    const mode = restored && offeredModes.includes(restored) ? restored : defaultStartMode(agent, offeredModes)
    return { mode, fallbackFrom: null }
  }
  if (globalDefault) {
    const resolved = resolveDefaultPermissionMode(agent, globalDefault, offeredModes)
    const waitingCatalog = catalogLoading && needsCatalogForMode(agent, globalDefault, backend, Boolean(onProvider))
    return { mode: resolved.mode, fallbackFrom: resolved.fallback && !waitingCatalog ? globalDefault : null }
  }
  const mode = restored && offeredModes.includes(restored) ? restored : defaultStartMode(agent, offeredModes)
  return { mode, fallbackFrom: null }
}

// The modes a start offers: those of the agent as it runs here, as far as this core knows them.
export function draftModes(agent: AgentKind, model: ChatModel | undefined, backend: string | null, onProvider: boolean, features: readonly string[]): ChatPermissionMode[] {
  const native = features.includes('codebuddy-native-permission-modes')
  return permissionModesForClient(agent, startModes(agent, model, backend, onProvider), features.includes('dsh-native-permission-presets'))
    .filter((mode) => native || (mode !== 'dontAsk' && mode !== 'fullAccess'))
}

// Whether only some of the ways the agent runs have the mode, so which one it is has to be known first.
export function modeNeedsBackend(agent: AgentKind, mode: ChatPermissionMode): boolean {
  const backends = Object.values(agentDescriptor(agent).backendModes ?? {})
  return backends.some((modes) => modes.includes(mode)) && backends.some((modes) => !modes.includes(mode))
}
