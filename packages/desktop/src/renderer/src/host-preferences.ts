import { AgentKind, ChatPermissionMode, ExecutionEnvironment, MAX_TASK_REPOS, ModelProviderId, PROJECT_COLORS, type ChatSettings } from '@antumi/protocol'
import { z } from 'zod'
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import type { HostKey } from '../../shared/backend-location'
import { DanmakuModel } from './danmaku-preferences'
import { useHostKey } from './host-scope'
import { changesHostItem, heirNamed, HOST_PREFERENCES_ITEM, isHeir, learnOwner, nameHeir, readHostItem, readJson, writeHostItem } from './host-storage'
import { hostKeys, perHost } from './hosts'
import type { PerHostStore } from './per-host-store'
import { migratePreferencesRecord, PREFERENCES_KEY } from './preferences'

export const MAX_PROJECT_NAME = 100

export const ProjectMark = z.object({ name: z.string(), text: z.string().min(1).max(8) })
export type ProjectMark = z.infer<typeof ProjectMark>

const DraftChoice = z.object({
  mode: ChatPermissionMode.optional().catch(undefined),
  model: z.string().max(200).optional().catch(undefined),
  effort: z.string().max(50).optional().catch(undefined)
})

// The preferences that belong to one host, kept on this computer apart from the other hosts'. A field
// is here when it names something of that host (a project path, an id, a provider, a model its agents
// offer) or grants something on it; how the app looks and behaves is in preferences.ts.
export const HostPreferences = z.object({
  // The CLI version of each agent whose update the user passed over.
  ignoredAgentUpdates: z.partialRecord(AgentKind, z.string().min(1)).catch({}),
  // Plugins whose title bar and composer buttons the user put away, by id. A host's, as the plugin and
  // the switch in its settings are.
  hiddenPluginButtons: z.array(z.string()).catch([]),
  projectColors: z.record(z.string(), z.enum(PROJECT_COLORS)).catch({}),
  // The letters each project was given when it first showed up, by projectColorKey.
  projectMarks: z.record(z.string(), ProjectMark).catch({}),
  // Names the user gave projects, by projectColorKey, in place of their folder's.
  projectNames: z.record(z.string(), z.string().max(MAX_PROJECT_NAME)).catch({}),
  // Projects pinned to the top of the project-grouped conversation list, by projectColorKey, in pinned order.
  pinnedProjects: z.array(z.string().min(1)).catch([]),
  // Additional source folders saved per project (by projectColorKey) for new conversations from that project.
  projectSourceFolders: z.record(z.string(), z.array(z.string().min(1)).max(MAX_TASK_REPOS - 1)).catch({}),
  // Hidden only from the status bar; quota tracking and agent availability stay unchanged. A host's:
  // the quota is that of the account signed in there.
  hiddenUsageAgents: z.array(AgentKind).catch([]),
  // Model providers (by id) whose plan usage stays off the status bar.
  hiddenUsageProviders: z.array(z.string()).catch([]),
  // Quotas plugins read (plugin id/quota id) that stay off the status bar.
  hiddenUsagePluginQuotas: z.array(z.string()).catch([]),
  // The development permissions each team last started or ran in, by team.
  squadModes: z.record(z.string(), ChatPermissionMode).catch({}),
  // The mode each agent looks into an issue in, as last picked; until then, the one it only reads in.
  investigationModes: z.partialRecord(AgentKind, ChatPermissionMode).catch({}),
  // What each agent last started with on the new conversation page, on its own account or a provider.
  defaultProviders: z.partialRecord(AgentKind, ModelProviderId.nullable()).catch({}),
  draftEnvironments: z.partialRecord(AgentKind, ExecutionEnvironment).catch({}),
  draftChoices: z.partialRecord(AgentKind, DraftChoice).catch({}),
  providerDraftChoices: z.record(z.string(), DraftChoice).catch({}),
  // Agents the user turned off: found here, but not offered for new tasks and conversations.
  // Every agent found is on until turned off. Mirrored to the host's core (installed-agents.ts).
  disabledAgents: z.array(AgentKind).catch([]),
  // The order the user dragged the agents into in settings; wherever agents are listed, they
  // follow it, and those not listed here keep Antumi's own order after them. A host's, as the list
  // dragged is of those installed there, and the first of them is what its new work starts with.
  agentOrder: z.array(AgentKind).catch([]),
  // The project the Git page last showed.
  gitLastProject: z.string().catch(''),
  // The repository last shown there of a project folder that holds several, by folder.
  gitFolderRepositories: z.record(z.string(), z.string()).catch({}),
  gitFoldedGroups: z.record(z.string(), z.array(z.string())).catch({}),
  // Saved agents kept atop the conversation list, in its 智能体 section, in the order pinned.
  pinnedAgentIds: z.array(z.string().uuid()).catch([]),
  // The saved agent a conversation was last started with from the overview; null for none yet.
  overviewAgentId: z.string().nullable().catch(null),
  // Pinned agents whose conversations are folded under their row there; the rest show theirs.
  foldedPinnedAgents: z.array(z.string()).catch([]),
  // Conversation groups folded in the sidebar, by grouping and group ("project:group:antumi").
  foldedConversationGroups: z.array(z.string()).catch([]),
  // Families in the list (a row with what was delegated, forked or drafted from it) opened by the
  // user, by their root row's id; the rest stay folded.
  expandedConversationFamilies: z.array(z.string()).catch([]),
  // The order set by hand in the list, by the keys and scopes of sidebar-order.ts: `projects` holds the
  // groups of every grouping, not projects alone.
  conversationSidebarOrder: z.object({
    projects: z.array(z.string()).catch([]),
    rows: z.record(z.string(), z.array(z.string())).catch({}),
    children: z.record(z.string(), z.array(z.string())).catch({})
  }).catch({ projects: [], rows: {}, children: {} }),
  // The model each agent does small jobs with (helpers, translation, commit messages), where
  // the user picked one; otherwise its cheapest. Picked from what the agent offers on that host,
  // whose core is told of it as ChatSettings.titleModels.
  quickModels: z.partialRecord(AgentKind, z.string().min(1)).catch({}),
  // The model that writes danmaku lines. A host's: its provider is an id of that host's own list, and the
  // model a name only that provider or agent has there.
  danmakuModel: DanmakuModel,
  // Where earlier work was brought over from, or left (bring-over.ts), so that it is not offered again:
  // by the app's id, or that of the agents' own histories.
  broughtOver: z.array(z.string()).catch([]),
  // The issues each inbox listed while the user had it in front of them (inbox-news.ts), by inboxKey.
  inboxSeen: z.record(z.string(), z.array(z.string())).catch({}),
  // The projects an inbox's issues were last looked into in, by inboxKey: the next one starts with them.
  inboxProjects: z.record(z.string(), z.array(z.string())).catch({}),
  // The quota advice and the handover news already told of (notifications.ts). Null: none told yet,
  // so news counts from when this host is first shown rather than from its past.
  quotaAdviceSent: z.array(z.string()).catch([]),
  reworkTold: z.object({ since: z.number(), keys: z.array(z.string()) }).nullable().catch(null)
})
export type HostPreferences = z.infer<typeof HostPreferences>

export const DEFAULT_HOST_PREFERENCES: HostPreferences = HostPreferences.parse({})

const ITEM = HOST_PREFERENCES_ITEM

const isRecord = (value: unknown): value is object => typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldOf = (value: unknown, name: string): unknown => isRecord(value) ? Reflect.get(value, name) : undefined

function oldItem(key: string): unknown {
  try {
    return readJson(localStorage.getItem(key)) ?? undefined
  } catch {
    return undefined
  }
}

// What was saved while there was one host only: its values, for the host in use when this version
// first runs. Read only; host-storage.ts says how long the old keys stay.
function fromOneHost(host: HostKey): object {
  const old = migratePreferencesRecord(oldItem(PREFERENCES_KEY))
  const same = Object.fromEntries(Object.entries(isRecord(old) ? old : {}).filter(([name]) => name in HostPreferences.shape))
  return {
    ...same,
    // Said even where nothing was turned off or picked, so takeMirrored leaves them as they were.
    disabledAgents: fieldOf(old, 'disabledAgents') ?? [],
    quickModels: fieldOf(old, 'quickModels') ?? {},
    ...ignoredBefore(host),
    danmakuModel: DanmakuModel.parse(fieldOf(old, 'danmaku')),
    inboxSeen: oldItem('antumi.inbox-seen'),
    inboxProjects: oldItem('antumi.inbox-investigation-projects'),
    quotaAdviceSent: oldItem('antumi.quotaAdviceSent'),
    reworkTold: oldItem('antumi.reworkNoticesTold')
  }
}

// These alone were kept by host already, so each host finds its own whenever it first connects.
function ignoredBefore(host: HostKey): object {
  const ignored = fieldOf(fieldOf(oldItem(PREFERENCES_KEY), 'ignoredAgentUpdates'), host)
  return ignored === undefined ? {} : { ignoredAgentUpdates: ignored }
}

// What is saved of a host, only the fields that were ever set.
function savedOf(host: HostKey): object {
  const saved = readJson(readHostItem(host, ITEM))
  if (isRecord(saved)) return saved
  return isHeir(host) ? fromOneHost(host) : ignoredBefore(host)
}

// Each field falls back on its own, so one bad or outdated value never resets the rest.
function parse(saved: object): HostPreferences {
  const parsed = HostPreferences.safeParse(saved)
  return parsed.success ? parsed.data : HostPreferences.parse({})
}

type Store = UseBoundStore<StoreApi<HostPreferences>>
type Held = { store: Store; host: HostKey | null; unplaced: Partial<HostPreferences>; following: boolean }

// host: null until placeHost, while the window only guesses which host it is on: what is set
// meanwhile waits, to be saved under the right one.
const heldOf = perHost((host): Held => {
  const held: Held = { store: create<HostPreferences>()(() => parse(savedOf(host))), host: null, unplaced: {}, following: false }
  // As in preferences.ts, only what changed goes onto what is stored: other windows save here too.
  held.store.subscribe((next, previous) => {
    if (held.following) return
    const changed = Object.fromEntries(Object.entries(next).filter(([name, value]) => value !== Reflect.get(previous, name)))
    if (Object.keys(changed).length === 0) return
    if (held.host === null) held.unplaced = { ...held.unplaced, ...changed }
    else save(held.host, changed)
  })
  return held
})

function save(host: HostKey, changed: object): void {
  try {
    writeHostItem(host, ITEM, JSON.stringify({ ...savedOf(host), ...changed }))
  } catch {
    // Storage full or blocked: the change still applies for this session.
  }
}

function reload(host: HostKey): void {
  const held = heldOf(host)
  const next = parse({ ...savedOf(host), ...held.unplaced })
  const now = held.store.getState()
  // A value that reads the same keeps its identity, so nothing drawn from it is drawn again.
  const changed = Object.fromEntries(Object.entries(next).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify(Reflect.get(now, name))))
  if (Object.keys(changed).length === 0) return
  held.following = true
  try {
    held.store.setState(changed)
  } finally {
    held.following = false
  }
}

// The host's key is certain, as it is when its connection starts: its values are read under it, and
// the first host ever placed takes over what was saved before values were kept by host.
export function placeHost(host: HostKey): void {
  const held = heldOf(host)
  if (held.host !== null) return
  try {
    if (readHostItem(host, ITEM) === null) writeHostItem(host, ITEM, JSON.stringify(savedOf(host)))
    if (!heirNamed()) nameHeir(host)
  } catch {
    // Storage full or blocked: the old values are read again next time.
  }
  reload(host)
  held.host = host
  if (Object.keys(held.unplaced).length > 0) save(host, held.unplaced)
  held.unplaced = {}
}

// The connection told the host's id; before anything it says is shown, so no write falls in between.
export function learnHostId(host: HostKey, id: string | undefined): void {
  if (id === undefined) return
  learnOwner(host, id, [ITEM])
  reload(host)
}

// Another window saved some, or learned the id they are kept under.
export function followHostPreferences(): void {
  window.addEventListener('storage', (event) => {
    for (const host of hostKeys()) if (changesHostItem(event.key, host, ITEM)) reload(host)
  })
}

// Core keeps a copy of these two. A host never set up on this computer may hold them from another, or
// from when every host shared one list, so they are taken from it rather than overwritten with none.
export function takeMirrored(host: HostKey, settings: ChatSettings): void {
  const saved = savedOf(host)
  if (settings.disabledAgents && fieldOf(saved, 'disabledAgents') === undefined) setHostPreference(host, 'disabledAgents', settings.disabledAgents)
  if (settings.titleModels && fieldOf(saved, 'quickModels') === undefined) setHostPreference(host, 'quickModels', settings.titleModels)
}

// Of no host: the defaults, keeping nothing told to it, as coreOf(null).
const NOWHERE: Store = Object.assign(create<HostPreferences>()(() => DEFAULT_HOST_PREFERENCES), { setState: () => {} })

const of = (host: HostKey | null): Store => host === null ? NOWHERE : heldOf(host).store

function useOfHost(): HostPreferences
function useOfHost<U>(select: (state: HostPreferences) => U): U
function useOfHost<U>(select?: (state: HostPreferences) => U): HostPreferences | U {
  const useStore = of(useHostKey())
  return useStore((state): HostPreferences | U => select ? select(state) : state)
}

// A component reads its own host's; code outside one names the host with `of`.
export const useHostPreferences: PerHostStore<HostPreferences> = Object.assign(useOfHost, { of })

export function setHostPreference<K extends keyof HostPreferences>(host: HostKey | null, key: K, value: HostPreferences[K]): void {
  of(host).setState({ [key]: value })
}
