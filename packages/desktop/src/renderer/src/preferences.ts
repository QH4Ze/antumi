import { MAX_ENHANCE_REQUIREMENTS, ConversationSort, TranslateLanguage } from '@antumi/protocol'
import { z } from 'zod'
import { create } from 'zustand'
import { BACKDROPS, BACKDROP_MODES, BACKDROP_SCOPES, BACKDROP_FITS } from './backdrops'
import { WallpaperAsset } from '../../shared/wallpaper'
import { PALETTES } from './palettes'
import { PLUGIN_PALETTE_SELECTION } from './plugin-palettes'
import { MarkdownThemeLibrary, MarkdownThemeSelection } from './markdown-theme-packs'
import { PetLevelPreference, PetSizePreference, PetStylePreference, PetModePreference, PetOpacityPreference, PetSavedPositionPreference, PetMiniEdgePreference } from './pet-preferences'
import { DanmakuPreferences } from './danmaku-preferences'
import { VoicePreferences } from './voice/voice-preferences'
import { ReadAloudPreferences } from './read-aloud/read-aloud-preferences'
import { COLLAPSED_NAVIGATION_WIDTH, DEFAULT_CONVERSATION_LIST_WIDTH, DEFAULT_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH } from './sidebar-width'
import { SetupProgress } from './setup-progress'
import { LetterState } from './letters'
import { StarPromptState } from './star-prompt-state'
import { HOST_PREFERENCES_ITEM, savedOfEachHost } from './host-storage'
import { ShortcutSettings } from '../../shared/keyboard-shortcuts'
import { LanguagePreference } from '../../shared/ui-languages'

export const MIN_FILE_TREE_WIDTH = 120
export const MAX_FILE_TREE_WIDTH = 600
export const DEFAULT_FILE_TREE_WIDTH = 220
export const CONVERSATION_GROUPS = ['none', 'project', 'agent', 'status', 'month', 'host'] as const
export const CONVERSATION_SORTS = ['recent', 'created', 'title', 'manual'] as const
export const CONVERSATION_DENSITIES = ['comfortable', 'compact'] as const
// auto: the project's own icon, else its letters; folder: the folder in its colour, as before letters.
export const PROJECT_ICON_STYLES = ['auto', 'letters', 'folder'] as const
export const CONVERSATION_KINDS = ['all', 'conversations', 'discussions', 'tasks'] as const
// The permission modes a plan can be carried out in, in the order the menu offers them.
export const PLAN_RUN_MODES = ['auto', 'acceptEdits', 'ask', 'bypass'] as const
const PlanRunMode = z.enum(PLAN_RUN_MODES)
export const TASK_SORTS = ['recent', 'created', 'title'] as const

const IslandPreference = z.enum(['off', 'requests', 'always'])
let defaultIsland: z.infer<typeof IslandPreference> = 'requests'

// This computer's UI preferences, the same whichever host is shown. They shape how the desktop looks
// and behaves, not what a task is, so they stay on this client instead of going to core. What names
// something of one host (a path, an id, a provider) is in host-preferences.ts instead; the test of
// saved values asks of each new field which it is.
export const Preferences = z.object({
  releaseNotesVersion: z.string().nullable().catch(null),
  panelShortcuts: ShortcutSettings.catch({ version: 1 }),
  language: LanguagePreference.catch('system'),
  theme: z.enum(['system', 'light', 'dark']).catch('system'),
  // The set of colours the interface is drawn in; each has a light and a dark side.
  palette: z.enum(PALETTES).catch('terracotta'),
  // A palette a plugin ships (plugin:<plugin id>:<palette id>), worn instead of `palette` while its
  // plugin is on: one look for the window, whichever host the plugin is on. Null, and in storage
  // from before plugins shipped any, the palette above shows.
  pluginPalette: z.string().regex(PLUGIN_PALETTE_SELECTION).nullable().catch(null),
  projectIconStyle: z.enum(PROJECT_ICON_STYLES).catch('auto'),
  markdownTheme: MarkdownThemeSelection.catch('default'),
  markdownThemePacks: MarkdownThemeLibrary,
  backdropMode: z.enum(BACKDROP_MODES).catch('none'),
  backdropPreset: z.enum(BACKDROPS).catch('aurora'),
  backdropScope: z.enum(BACKDROP_SCOPES).catch('full'),
  backdropOpacity: z.number().int().min(5).max(100).catch(65),
  backdropBlur: z.number().int().min(0).max(30).catch(0),
  backdropSurfaceOpacity: z.number().int().min(30).max(95).catch(68),
  backdropGlassBlur: z.number().int().min(0).max(24).catch(12),
  backdropFit: z.enum(BACKDROP_FITS).catch('cover'),
  wallpaper: WallpaperAsset.nullable().catch(null),
  petStyle: PetStylePreference,
  petLevel: PetLevelPreference,
  petSize: PetSizePreference,
  petMode: PetModePreference,
  petOpacity: PetOpacityPreference,
  petShowHud: z.boolean().catch(true),
  petShowPermissionBubble: z.boolean().catch(true),
  petNotifyEvents: z.boolean().catch(true),
  petNotifySound: z.boolean().catch(false),
  petEdgeSnap: z.boolean().catch(true),
  petDnd: z.boolean().catch(false),
  petRememberPosition: z.boolean().catch(true),
  petSavedPosition: PetSavedPositionPreference,
  petMiniEdge: PetMiniEdgePreference,
  danmaku: DanmakuPreferences,
  voice: VoicePreferences,
  readAloud: ReadAloudPreferences,
  terminalFontSize: z.number().int().min(10).max(20).catch(12),
  // How far apart the terminal's lines are, as a multiple of the font's own line: Geist Mono's is
  // already a third taller than its size, enough as it is.
  terminalLineHeight: z.number().min(1).max(2).catch(1),
  // On, a new terminal's zsh gets a prompt in colour where the user never set one (core's ShellPrompt).
  colorPrompt: z.boolean().catch(true),
  // The family code and the terminal are set in, as the user picked it; empty, the bundled one.
  codeFontFamily: z.string().max(200).catch(''),
  // The family Chinese in code and the terminal is set in, where the code font has none; empty,
  // the platform's own.
  codeCjkFontFamily: z.string().max(200).catch(''),
  chatFontSize: z.number().int().min(10).max(20).catch(14),
  // Shared by replies, plans and Markdown files; themes never own reading preferences.
  chatLineHeight: z.number().min(1.4).max(2.4).catch(1.7),
  chatParagraphSpacing: z.number().min(0.2).max(1.6).catch(0.4),
  // What the chat is set in: the system's font, a serif for the prose, or a family the user
  // picked from those installed (chatFontFamily). A preset since dropped reads as the system's.
  chatFont: z.enum(['system', 'serif', 'custom']).catch('system'),
  chatFontFamily: z.string().max(200).catch(''),
  // The family the chat's Chinese is set in, whatever the font above; empty, the one that goes
  // with it (PingFang, or Songti beside a serif).
  chatCjkFontFamily: z.string().max(200).catch(''),
  // How wide a chat's messages and composer may grow: 800px, 1200px, or the whole chat pane.
  effortSkin: z.enum(['default', 'stars', 'dots']).catch('default'),
  chatWidth: z.enum(['narrow', 'medium', 'full']).catch('narrow'),
  // Off, a finished turn's work stays in view rather than behind how long it worked.
  foldTurns: z.boolean().catch(true),
  showUsage: z.boolean().catch(true),
  // Off, nothing is said when the window is not in front; the dock count stays.
  notifications: z.boolean().catch(true),
  pauseBackgroundAnimations: z.boolean().catch(false),
  // Ask before switching a runtime location; the dialog's「不再提醒」turns this off.
  // Where an agent held up on the user shows outside the window: on a card at the top of the
  // screen when its request comes while they are in another app; on macOS always, as an island at
  // the notch that also shows the agents at work (components/RequestPopup.tsx); or nowhere.
  island: IslandPreference.catch(() => defaultIsland),
  usageDisplay: z.enum(['used', 'remaining']).catch('used'),
  // On, the usage card says how to spend each agent's quota against its clock, pickers mark the
  // agent best used now, and notifications tell of quota about to go unused or running out early.
  quotaAdvice: z.boolean().catch(true),
  // On, the browser panel appears with the agent's first tab; off, the page's card in the chat
  // offers to open it and the browser works in the background.
  openBrowserOnTab: z.boolean().catch(false),
  // On, the browser's history lists and suggests the pages agents opened too, not only the user's.
  browserHistoryAgents: z.boolean().catch(false),
  // On, quoting a page element or selected text into the composer includes its computed CSS too.
  browserCaptureStyles: z.boolean().catch(false),
  // Set once Antumi has decided whether to show the guide at first launch, so it never comes up
  // unasked again.
  guideSeen: z.boolean().catch(false),
  // The first-launch check, gone through once a computer: a host connected later does not bring it back.
  setup: SetupProgress,
  // The user put the things to start with away.
  firstThingsHidden: z.boolean().catch(false),
  // On, the menu shrinks to icons and the conversation list stands beside it, a column of its own.
  sidebarMenuCollapsed: z.boolean().catch(false),
  // The one-time note that the menu can collapse is over: answered, or the menu already used.
  menuTipDone: z.boolean().catch(false),
  // Core is not asked how long the app has been used, for that note, before this day.
  menuTipAskOn: z.string().catch(''),
  // On, that list is put away and only the icons stay. Ignored while the menu is expanded.
  sidebarHidden: z.boolean().catch(false),
  conversationListWidth: z.number().int().min(MIN_SIDEBAR_WIDTH).max(MAX_SIDEBAR_WIDTH).catch(DEFAULT_CONVERSATION_LIST_WIDTH),
  // As the user dragged it, before the cap a small window puts on it.
  sidebarWidth: z.number().int().min(MIN_SIDEBAR_WIDTH).max(MAX_SIDEBAR_WIDTH).catch(DEFAULT_SIDEBAR_WIDTH),
  // The file tree's width beside the inspector's editor, as the user dragged it.
  fileTreeWidth: z.number().int().min(MIN_FILE_TREE_WIDTH).max(MAX_FILE_TREE_WIDTH).catch(DEFAULT_FILE_TREE_WIDTH),
  // The app the file panel's open button uses, by its id; empty until one is picked.
  openWithApp: z.string().max(100).catch(''),
  // This computer's though they are ids: a pair is the window's layout, and its two may be on two hosts.
  // The two conversations side by side, left then right; empty, one conversation at a time. The
  // last pair is the one put away last, which ⌘\ brings back as it was; the ratio is the right
  // column's share.
  splitPanes: z.array(z.string()).max(2).catch([]),
  splitLast: z.array(z.string()).max(2).catch([]),
  splitRatio: z.number().min(0.25).max(0.75).catch(0.5),
  // On, the task board has a column for cancelled tasks.
  showAbandonedTasks: z.boolean().catch(false),
  // Creation order preserves the task list's original behavior.
  taskSort: z.enum(TASK_SORTS).catch('created'),
  taskBoardView: z.enum(['board', 'list', 'table', 'swimlanes']).catch('board'),
  gitBranchWidth: z.number().min(160).max(480).catch(240),
  gitDetailWidth: z.number().min(240).max(640).catch(320),
  gitGroupByDirectory: z.boolean().catch(true),
  // How the inspector's changes list its files: flat, each with its folder, or as a folder tree.
  changedFilesView: z.enum(['list', 'tree']).catch('list'),
  // A file's diff in the inspector: side by side once it is wide enough (auto), or always one way.
  diffLayout: z.enum(['auto', 'unified', 'split']).catch('auto'),
  gitShowRecent: z.boolean().catch(true),
  gitShowTags: z.boolean().catch(true),
  // How the Git page takes in a remote that rejected a push before pushing again; ask leaves it to the user.
  gitPushRejectedUpdate: z.enum(['ask', 'merge', 'rebase']).catch('ask'),
  conversationGroup: z.enum(CONVERSATION_GROUPS).catch('project'),
  conversationSort: z.enum(CONVERSATION_SORTS).catch('recent'),
  // Off by default: on, rows whose agent is working or that wait on the user (or carry open
  // to-dos) come first in project groups and within every group, for automatic sorts only.
  conversationActivityFirst: z.boolean().catch(false),
  // Compact, a conversation's row is its title alone; the rest is in the details its row shows on hover.
  conversationDensity: z.enum(CONVERSATION_DENSITIES).catch('comfortable'),
  // Which the conversation list shows: conversations, group chats and started tasks, or one kind of them.
  conversationKinds: z.enum(CONVERSATION_KINDS).catch('all'),
  // The computers each list leaves out, by key: the conversations, the task board, and the routines and
  // schedules (host-filter.ts).
  conversationHiddenHosts: z.array(z.string()).catch([]),
  boardHiddenHosts: z.array(z.string()).catch([]),
  laterHiddenHosts: z.array(z.string()).catch([]),
  // On, routines and schedules are listed under the computer each is on.
  laterByHost: z.boolean().catch(false),
  // Off, archived conversations and group chats stay out of the sidebar, found only by a search.
  showArchivedConversations: z.boolean().catch(false),
  // Follow the list's sort until a separate order is chosen for the archive.
  archivedConversationSort: ConversationSort.nullable().catch(null),
  archivedConversationsOpen: z.boolean().catch(true),
  // The permission mode a plan is carried out in, as last picked, on whichever host; where the plan's
  // agent there lacks it, auto, then accepting edits (ChatPlan).
  planRunMode: PlanRunMode.catch('auto'),
  // On, a group chat's first round shows its independent answers side by side, for comparing them.
  discussionSideBySide: z.boolean().catch(false),
  // What an agent's reply in another language is translated into, and whether that happens as it
  // comes into view rather than when asked.
  translateTo: TranslateLanguage.catch('zh-CN'),
  autoTranslate: z.boolean().catch(false),
  // The composer's enhance button, and how the user wants messages rewritten.
  promptEnhance: z.boolean().catch(true),
  promptEnhanceRequirements: z.string().max(MAX_ENHANCE_REQUIREMENTS).catch(''),
  letters: LetterState,
  starPrompt: StarPromptState,
  // Whether a new helper is given the main conversation's latest messages: as last chosen.
  helperContext: z.boolean().catch(false)
})
export type Preferences = z.infer<typeof Preferences>

// Up to 0.23.4-beta.3 the fields of host-preferences.ts were in here too, and are left as they were then.
export const PREFERENCES_KEY = 'antumi.preferences'
let islandChosen = false

export function migratePreferencesRecord(saved: unknown): unknown {
  // 0.15.8 kept them as translateModels, before commit messages used them too.
  if (typeof saved === 'object' && saved !== null && 'translateModels' in saved && !('quickModels' in saved)) {
    saved = { ...saved, quickModels: saved.translateModels }
  }
  // 0.21.3 had the card as a switch, requestPopup, before the island could stay up.
  if (typeof saved === 'object' && saved !== null && 'requestPopup' in saved && !('island' in saved)) {
    saved = { ...saved, island: saved.requestPopup === false ? 'off' : 'requests' }
  }
  // Up to 0.21.3 group chats had a sidebar section of their own, which could be hidden, with its own
  // switch for archived ones. Once, the conversation list takes both on, hiding nothing that showed.
  if (typeof saved === 'object' && saved !== null && !('conversationKinds' in saved)) {
    const hidden = 'sidebarDiscussions' in saved && saved.sidebarDiscussions === false
    const archived = ('showArchivedConversations' in saved && saved.showArchivedConversations === true) || ('showArchivedDiscussions' in saved && saved.showArchivedDiscussions === true)
    saved = { ...saved, conversationKinds: hidden ? 'conversations' : 'all', showArchivedConversations: archived }
  }
  // Up to 0.21.7 the sidebar was one column, put away whole. Its list keeps the room the icons
  // leave it, and a sidebar put away stays out of the way, down to the icons.
  if (typeof saved === 'object' && saved !== null && !('sidebarMenuCollapsed' in saved)) {
    const width = 'sidebarWidth' in saved && typeof saved.sidebarWidth === 'number' ? saved.sidebarWidth - COLLAPSED_NAVIGATION_WIDTH : DEFAULT_CONVERSATION_LIST_WIDTH
    saved = {
      ...saved,
      sidebarMenuCollapsed: 'sidebarHidden' in saved && saved.sidebarHidden === true,
      conversationListWidth: Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, width)))
    }
  }
  if (typeof saved === 'object' && saved !== null && 'backdrop' in saved && !('backdropMode' in saved)) {
    const preset = z.enum(BACKDROPS).safeParse(saved.backdrop)
    const { backdrop: _legacyBackdrop, ...rest } = saved
    saved = {
      ...rest,
      backdropMode: preset.success ? 'preset' : 'none',
      ...(preset.success ? { backdropPreset: preset.data } : {})
    }
  }
  if (typeof saved === 'object' && saved !== null && !('petMode' in saved) && 'petLevel' in saved && saved.petLevel === 'off') {
    saved = { ...saved, petMode: 'off', petLevel: 'medium' }
  }
  return saved
}

export function parsePreferences(saved: unknown): Preferences {
  const parsed = Preferences.safeParse(migratePreferencesRecord(saved))
  return parsed.success ? parsed.data : Preferences.parse({})
}

// Unreadable, it is empty: what this window holds replaces it.
function storedRecord(): object {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')
    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : {}
  } catch {
    return {}
  }
}

// Each field falls back on its own, so one bad or outdated value never resets the rest.
function load(): Preferences {
  let saved: unknown = {}
  try {
    saved = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')
  } catch {
    // Unreadable storage: start from defaults.
  }
  const original = saved
  saved = migratePreferencesRecord(saved)
  // Windows write only what they change, so what was carried over is stored now, or the carrying
  // over would run again on old fields and undo a later change.
  if (saved !== original) {
    try {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(saved))
    } catch {
      // Storage full or blocked: carried over again next time.
    }
  }
  islandChosen = typeof saved === 'object' && saved !== null && 'island' in saved && IslandPreference.safeParse(saved.island).success
  return parsePreferences(saved)
}

// What each preference is before the user changes it, for a setting's 恢复默认.
export const DEFAULT_PREFERENCES: Preferences = Preferences.parse({})

// For a while each host kept its own planRunMode. Taken once, from the host that had what was saved
// before there were several, else the first that has one, and removed there: that says it was taken.
function takePlanRunMode(): Partial<Preferences> {
  const held = savedOfEachHost(HOST_PREFERENCES_ITEM).filter(({ value }) => 'planRunMode' in value)
  const taken = held.flatMap(({ value }) => {
    const mode = PlanRunMode.safeParse(Reflect.get(value, 'planRunMode'))
    return mode.success ? [{ planRunMode: mode.data }] : []
  })[0] ?? {}
  if (held.length === 0) return taken
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ...storedRecord(), ...taken }))
    for (const { key, value } of held) localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'planRunMode'))))
  } catch {
    // Storage full or blocked: taken again next time.
  }
  return taken
}

// The sidebar started at 320px before, and up to 0.21.5 any change saved every default with it.
// Once, a width still at 320 takes the new default; the mark keeps one set to it afterwards.
function narrowSidebar(): Partial<Preferences> {
  const saved = storedRecord()
  if ('sidebarWidthDefault' in saved) return {}
  const narrowed = 'sidebarWidth' in saved && saved.sidebarWidth === 320 ? { sidebarWidth: DEFAULT_SIDEBAR_WIDTH } : {}
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ...saved, ...narrowed, sidebarWidthDefault: DEFAULT_SIDEBAR_WIDTH }))
  } catch {
    // Storage full or blocked: done again next time.
  }
  return narrowed
}

export const usePreferences = create<Preferences>()(() => {
  const taken = takePlanRunMode()
  return { ...load(), ...taken, ...narrowSidebar() }
})

let syncingFromStorage = false

// Another window of the app changed them (the card of waiting requests follows the main window's
// theme and settings); storage events come only from other windows.
export function followPreferences(): void {
  // The display is known only to main. A saved or newly picked mode wins over this late default.
  void window.antumi?.requestPopupDefaultMode?.().then((mode) => {
    if (mode !== 'requests' && mode !== 'always') return
    defaultIsland = mode
    DEFAULT_PREFERENCES.island = mode
    if (!islandChosen) usePreferences.setState({ island: mode })
  }).catch(() => {})
  window.addEventListener('storage', (event) => {
    if (event.key !== PREFERENCES_KEY) return
    syncingFromStorage = true
    try {
      usePreferences.setState(load())
    } finally {
      syncingFromStorage = false
    }
  })
}

// Every window holds its own copy, so each writes only what it changed onto what is stored: a whole
// copy would put back what another window changed a moment ago (or a version this one doesn't know).
usePreferences.subscribe((preferences, previous) => {
  if (syncingFromStorage) return
  const changed = Object.fromEntries(Object.entries(preferences).filter(([key, value]) => value !== Reflect.get(previous, key)))
  if (Object.keys(changed).length === 0) return
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ...storedRecord(), ...changed }))
  } catch {
    // Storage full or blocked: the change still applies for this session.
  }
})

export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  if (key === 'island') islandChosen = true
  usePreferences.setState({ [key]: value })
}
