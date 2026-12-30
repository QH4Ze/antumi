import { DesktopPetAction, DesktopPetGeometry, PetDragEvent, PetEdge, PetOverlayRequest, PetSavedPosition, PetWindowConfig } from '../../shared/desktop-pet'
import { LoginItemState } from '../../shared/login-item'
import { CloseBehavior, CloseBehaviorState, CloseConfirmResponse, DEFAULT_CLOSE_BEHAVIOR } from '../../shared/close-behavior'
import { t } from './i18n'
import { MAX_WALLPAPER_BYTES, WallpaperAsset, WallpaperResult } from '../../shared/wallpaper'
import { z } from 'zod'
import { AgentKind, BookmarkFields, CoreEndpoint, type AgentPreviewRef, type PluginPageFiles } from '@antumi/protocol'
import type { ActionableTarget, Notice } from './attention'
import { ShortcutAction, type ShortcutSettings } from '../../shared/keyboard-shortcuts'
import { BackendAccess, ConnectedHost, HostChange, HostPlaces, HostKey, HostStartup, type NewServer, type ServerEdit } from '../../shared/backend-location'
import { askServerFolder } from './server-folder-dialog'
import { ConversationIds, OverviewWindowEvent } from '../../shared/overview-window'
import type { PanelBrowserContext, PanelCommand, PanelDockPayload, PanelHandoff, PanelKind } from '../../shared/panel-window'
import { NativeRuleTrashResult, type NativeRuleTrashRequest } from '../../shared/native-rule-trash'
import type { WebClient } from './web/web-client'

// What the Electron preload exposes. In a browser signed in to the web gateway web/bridge.ts puts its own
// here; absent when the UI runs in a plain browser.
declare global {
  interface Window {
    antumi?: {
      desktopPetSupported?: boolean
      onDesktopPetMainState?(listener: (alive: boolean) => void): () => void
      desktopPetSync?(config: unknown): Promise<unknown>
      desktopPetAttention?(unseen: string[]): void
      desktopPetViewing?(viewing: string[]): void
      desktopPetOverlay?(overlay: unknown): void
      desktopPetInteractive?(interactive: boolean): void
      desktopPetDrag?(event: unknown): void
      desktopPetSetMini?(edge: unknown): Promise<unknown>
      desktopPetResetPosition?(): Promise<unknown>
      desktopPetAction?(action: unknown): Promise<unknown>
      onDesktopPetGeometry?(listener: (value: unknown) => void): () => void
      onDesktopPetAttention?(listener: (value: unknown) => void): () => void
      onDesktopPetViewing?(listener: (value: unknown) => void): () => void
      onDesktopPetPositionSaved?(listener: (value: unknown) => void): () => void
      onDesktopPetMiniChanged?(listener: (value: unknown) => void): () => void
      onDesktopPetAction?(listener: (value: unknown) => void): () => void

      getCloseBehavior?(): Promise<unknown>
      setCloseBehavior?(behavior: unknown): Promise<unknown>
      respondCloseConfirm?(response: unknown): Promise<unknown>
      getLoginItem?(): Promise<unknown>
      setLoginItem?(enabled: boolean): Promise<unknown>
      onCloseBehaviorChanged?(listener: (behavior: unknown) => void): () => void
      onCloseConfirmRequest?(listener: () => void): () => void
      platform: string
      // What only the page in a browser answers for (docs/WEB.md); absent in the desktop.
      web?: WebClient
      onFullScreenChange(listener: (fullScreen: boolean) => void): () => void
      // The hosts (main's app-backend.ts), on or off, and the one each call is about; main refuses one it
      // is not connected to. Without the calls that change them, as in a browser, they are fixed.
      hosts?(): Promise<unknown>
      onHostsChanged?(listener: (hosts: unknown) => void): () => void
      hostPlaces?(): Promise<unknown>
      setHostOn?(host: HostKey, on: boolean): Promise<unknown>
      addServer?(server: NewServer): Promise<unknown>
      editServer?(edit: ServerEdit): Promise<unknown>
      removeServer?(host: HostKey): Promise<unknown>
      getCoreEndpoint(host: HostKey): Promise<unknown>
      onCoreReady?(listener: (host: unknown, endpoint: unknown) => void): () => void
      // Absent from a main older than the renderer.
      appVersion?(): Promise<unknown>
      wallpaperGet?(): Promise<unknown>
      wallpaperPick?(): Promise<unknown>
      wallpaperSetFile?(path: string): Promise<unknown>
      wallpaperSetBytes?(bytes: Uint8Array): Promise<unknown>
      wallpaperClear?(): Promise<unknown>
      visualizationCreate?(document: string): Promise<unknown>
      visualizationRemove?(url: string): Promise<unknown>
      agentPreviewCreate?(host: HostKey, reference: AgentPreviewRef): Promise<unknown>
      agentPreviewRemove?(page: string): Promise<unknown>
      // A plugin page's files, served to its frame as antumi-plugin://<id>/<entry>; absent from an older main.
      pluginPageCreate?(files: PluginPageFiles): Promise<unknown>
      pluginPageRemove?(url: string): Promise<unknown>
      pickPlugin?(host: HostKey, kind: 'directory' | 'zip'): Promise<unknown>
      pickPet?(host: HostKey, kind: 'directory' | 'zip'): Promise<unknown>
      // title: the dialog's, where it is not a code repository being picked; a main older than the
      // renderer ignores it.
      pickFolder(host: HostKey, defaultPath?: string, title?: string): Promise<unknown>
      setTheme(theme: string): Promise<unknown>
      setLanguage?(locale: string): Promise<unknown>
      // Absent from a main older than the renderer.
      revealFile?(host: HostKey, candidates: string[]): Promise<unknown>
      openFile?(host: HostKey, path: string): Promise<unknown>
      trashNativeRuleFile?(host: HostKey, request: unknown): Promise<unknown>
      pathForFile?(host: HostKey, file: File): string
      openWithApps?(host: HostKey): Promise<unknown>
      openWith?(host: HostKey, path: string, app: string): Promise<unknown>
      notify?(host: HostKey, notice: unknown): Promise<unknown>
      setBadge?(count: number): Promise<unknown>
      onNotificationClick?(listener: (click: unknown) => void): () => void
      onConversationLinked?(listener: () => void): () => void
      takeLinkedConversation?(): Promise<unknown>
      requestPopup?(wanted: boolean): Promise<unknown>
      requestPopupDefaultMode?(): Promise<unknown>
      requestPopupMode?(mode: 'requests' | 'always'): Promise<unknown>
      requestPopupAttention?(unseen: string[]): void
      onRequestPopupAttention?(listener: (unseen: unknown) => void): () => void
      onRequestPopupWanted?(listener: (wanted: boolean) => void): () => void
      onRequestPopupGeometry?(listener: (geometry: unknown) => void): () => void
      requestPopupLayout?(layout: { visible: boolean; height: number }): void
      requestPopupInteractive?(interactive: boolean): void
      requestPopupComposing?(composing: boolean): void
      openFromRequestPopup?(host: HostKey, target: unknown): Promise<unknown>
      // The built-in browser's tab on show, a native view main places over the panel.
      browserShow?(tabId: string | null): Promise<unknown>
      browserHomepage?(): Promise<unknown>
      browserBounds?(bounds: { x: number; y: number; width: number; height: number }): void
      browserOccluded?(occluded: boolean): Promise<unknown>
      browserSnapshot?(): Promise<unknown>
      syncPanelShortcuts?(settings: ShortcutSettings): void
      // The page's zoom (View menu); absent from a main older than the renderer.
      zoomFactor?(): number
      // Puts the traffic lights in the middle of the title bar, the lower one or not, at the page's
      // zoom; absent from a main older than the renderer.
      compactTitleBar?(compact: boolean): void
      // Bookmarks to import, read by main; absent from a main older than the renderer.
      bookmarkSources?(): Promise<unknown>
      readBookmarks?(id: string): Promise<unknown>
      pickBookmarksFile?(): Promise<unknown>
      onBrowserFocused?(listener: (event: unknown) => void): () => void
      onBrowserShortcut?(listener: (event: unknown) => void): () => void
      // The overview's own window; absent from a main older than the renderer.
      openOverviewWindow?(): Promise<unknown>
      closeOverviewWindow?(): void
      overviewWindowState?(): Promise<unknown>
      onOverviewWindow?(listener: (open: unknown) => void): () => void
      tellOverviewUnseen?(unseen: string[]): void
      onOverviewUnseen?(listener: (unseen: unknown) => void): () => void
      sendOverviewEvent?(event: unknown): void
      onOverviewEvent?(listener: (event: unknown) => void): () => void
      openPanelWindow?(kind: string, commands: unknown): Promise<unknown>
      focusPanelWindow?(kind: string): Promise<unknown>
      closePanelWindow?(kind: string): Promise<unknown>
      sendPanelCommand?(kind: string, command: unknown): void
      onPanelWindows?(listener: (message: unknown) => void): () => void
      onPanelCommand?(listener: (command: unknown) => void): () => void
      dockPanelWindow?(payload: unknown): void
      hidePanelWindow?(payload: unknown): void
      onPanelRequestClose?(listener: () => void): () => void
      panelHostReady?(): void
      panelReceipt?(receipt: unknown): void
      sendPanelQuote?(quote: unknown): Promise<unknown>
      sendPanelPage?(page: unknown): Promise<unknown>
      sendPanelBrowserContext?(payload: unknown): Promise<unknown>
      forwardPanelShortcut?(shortcut: unknown): void
      onPanelShortcut?(listener: (shortcut: unknown) => void): () => void
      // Newer releases (main's app-update.ts); absent from a main older than the renderer.
      updateState?(): Promise<unknown>
      checkForUpdate?(): Promise<unknown>
      installUpdate?(confirmed?: string[]): Promise<unknown>
      skipUpdate?(version: string | null): Promise<unknown>
      setUpdateAutomatic?(automatic: boolean): Promise<unknown>
      setUpdatePrerelease?(prerelease: boolean): Promise<unknown>
      onUpdate?(listener: (state: unknown) => void): () => void
      daemonBuilds?(): Promise<unknown>
      replaceStaleDaemon?(host: HostKey, confirmed?: string[]): Promise<unknown>
      onDaemonBuilds?(listener: (builds: unknown) => void): () => void
      sshStartup?(): Promise<unknown>
      onSshStartup?(listener: (startup: unknown) => void): () => void
      backendAccess?(host: HostKey): Promise<unknown>
      localPathForFile?(file: File): string
      putDropped?(host: HostKey, path: string): Promise<unknown>
      // Gives a backend elsewhere this app's interface files to serve to browsers; absent from a main
      // older than the renderer.
      putWebFiles?(host: HostKey): Promise<unknown>
      // Built-in voice input (main/voice); absent from a main older than the renderer.
      voiceInstallState?(customModelDir?: string | null): Promise<unknown>
      voiceInstallStart?(request: unknown, customModelDir?: string | null): Promise<unknown>
      voiceInstallCancel?(): Promise<unknown>
      voiceUninstall?(): Promise<unknown>
      voicePickModelDir?(): Promise<unknown>
      voiceSecretState?(preset: string): Promise<unknown>
      voiceSaveApiKey?(request: unknown): Promise<unknown>
      voiceTestApi?(request: unknown): Promise<unknown>
      voiceApiQuota?(request: unknown): Promise<unknown>
      voiceEnsurePermission?(): Promise<unknown>
      voiceTranscribe?(request: unknown): Promise<unknown>
      voiceOpenExternal?(url: string): Promise<unknown>
      // Reading replies aloud (main/voice/read-aloud-service); absent from a main older than the renderer.
      readAloudInstallState?(model: string): Promise<unknown>
      readAloudInstallStart?(request: unknown): Promise<unknown>
      readAloudInstallCancel?(model: string): Promise<unknown>
      readAloudUninstall?(model: string): Promise<unknown>
      readAloudSecretState?(preset: string): Promise<unknown>
      readAloudSaveKey?(request: unknown): Promise<unknown>
      readAloudSpeak?(request: unknown): Promise<unknown>
      readAloudStop?(): Promise<unknown>
      onReadAloudInstallState?(listener: (state: unknown) => void): () => void
      // Opens the agent's own app where the user does its check-in; absent from a main older than the renderer.
      openCheckinApp?(agent: string): Promise<unknown>
      onVoiceInstallState?(listener: (state: unknown) => void): () => void
    }
  }
}

// Mirrors main's titleBarStyle: macOS hides the title bar, so the page draws its own drag area.
export function applyTitleBar(): void {
  if (window.antumi?.platform !== 'darwin') {
    return
  }
  const root = document.documentElement
  root.dataset.titlebar = 'inset'
  window.antumi.onFullScreenChange((fullScreen) => {
    if (fullScreen) {
      root.dataset.fullscreen = ''
    } else {
      delete root.dataset.fullscreen
    }
  })
  followZoom(root)
}

// The traffic lights keep their size and place as the page zooms: the stylesheet needs the zoom to
// leave them their room, and main to keep them in the middle of the row. A zoom resizes the page.
function followZoom(root: HTMLElement): void {
  let zoom = 1
  const update = () => {
    const next = window.antumi?.zoomFactor?.() ?? 1
    if (next === zoom) return
    zoom = next
    root.style.setProperty('--window-zoom', String(zoom))
    compactTitleBar(compactBar)
  }
  update()
  window.addEventListener('resize', update)
}

// The version of the app that runs; null outside Electron or from an older main.
export async function appVersion(): Promise<string | null> {
  const version = await window.antumi?.appVersion?.().catch(() => null)
  return typeof version === 'string' && version ? version : null
}

// How far each server main has tried has got, one that did not start too.
export function watchSshStartup(listener: (startup: HostStartup) => void): () => void {
  let live = true
  const received = new Set<HostKey>()
  const stop = window.antumi?.onSshStartup?.((value) => {
    const parsed = HostStartup.safeParse(value)
    if (!parsed.success) return
    received.add(parsed.data.host)
    listener(parsed.data)
  })
  // A pushed update can arrive while the initial snapshot is in flight.
  void window.antumi?.sshStartup?.().then((value) => {
    const parsed = HostStartup.array().safeParse(value)
    if (live && parsed.success) parsed.data.filter(({ host }) => !received.has(host)).forEach(listener)
  }).catch(() => {})
  return () => {
    live = false
    stop?.()
  }
}

// This machine, and its files reached by path, where main does not say otherwise (outside Electron).
const HERE: BackendAccess = { where: null, filesHere: true }

const knownAccess = new Map<HostKey, BackendAccess>()

function learnAccess(hosts: readonly ConnectedHost[]): void {
  for (const { key, access } of hosts) if (access) knownAccess.set(key, access)
}

// Null where there is nobody to ask, or no answer.
export async function readHosts(): Promise<readonly ConnectedHost[] | null> {
  const parsed = ConnectedHost.array().nonempty().safeParse(await window.antumi?.hosts?.().catch(() => null))
  return parsed.success ? parsed.data : null
}

// Where else this app can connect; null where it cannot connect anywhere else, or does not say. Asks
// wsl.exe anew where there is one.
export async function hostPlaces(): Promise<HostPlaces | null> {
  const parsed = HostPlaces.safeParse(await window.antumi?.hostPlaces?.().catch(() => null))
  return parsed.success ? parsed.data : null
}

const changed = async (answer: Promise<unknown> | undefined): Promise<HostChange> => {
  const parsed = HostChange.safeParse(await answer?.catch(() => null))
  return parsed.success ? parsed.data : 'failed'
}

export const setHostOn = (host: HostKey, on: boolean): Promise<HostChange> => changed(window.antumi?.setHostOn?.(host, on))
export const addServer = (server: NewServer): Promise<HostChange> => changed(window.antumi?.addServer?.(server))
export const editServer = (edit: ServerEdit): Promise<HostChange> => changed(window.antumi?.editServer?.(edit))
export const removeServer = (host: HostKey): Promise<HostChange> => changed(window.antumi?.removeServer?.(host))

// Where there is no main to ask, as in a plain browser, or one from before it kept a list.
const ALONE: ConnectedHost[] = [{ key: 'local', location: { kind: 'local' }, name: null, on: true, access: null, state: 'up', problem: null, version: null, newer: false, mismatch: null, distro: null }]

// The hosts there are, on or off, now and as they change. Main answers at once, whatever is starting.
export function watchHosts(listener: (hosts: readonly ConnectedHost[]) => void): () => void {
  let live = true
  let received = false
  const accept = (hosts: readonly ConnectedHost[]) => {
    learnAccess(hosts)
    listener(hosts)
  }
  const stop = window.antumi?.onHostsChanged?.((value) => {
    const parsed = ConnectedHost.array().safeParse(value)
    if (!parsed.success) return
    received = true
    accept(parsed.data)
  })
  // A pushed change can arrive while the first answer is in flight, and is the later word.
  void readHosts().then((hosts) => {
    if (live && !received) accept(hosts ?? ALONE)
  })
  return () => {
    live = false
    stop?.()
  }
}

// What must be known at once (whether to offer a file manager): told with the hosts, and a host's
// place does not change while the app runs.
const accessOf = (host: HostKey): BackendAccess => knownAccess.get(host) ?? HERE

// Where a host's backend runs, and whether this machine reaches its files by a path.
export async function backendAccess(host: HostKey): Promise<BackendAccess> {
  const parsed = BackendAccess.safeParse(await window.antumi?.backendAccess?.(host).catch(() => null))
  if (parsed.success) knownAccess.set(host, parsed.data)
  return accessOf(host)
}

// Whether this machine reaches a host's files by a path (here, or WSL's): false where they are
// only reached through the backend (a server), which the folder dialog, Finder and drops follow.
export function filesHere(host: HostKey): boolean {
  return accessOf(host).filesHere
}

const Dropped = z.union([z.object({ path: z.string() }), z.object({ error: z.string() })])

// A file or folder dropped on the window, put where the backend runs when this machine has no path
// to its files: its path there, or why not. Null where it is read where it is (this machine, or
// WSL through /mnt).
export function putDropped(host: HostKey, file: File, directory = false): Promise<z.infer<typeof Dropped>> | null {
  // A browser gives a page a folder's name and none of what is in it.
  if (directory && window.antumi?.web) return Promise.resolve({ error: t('desktopBridge.folderNeedsDesktop') })
  const local = filesHere(host) ? undefined : window.antumi?.localPathForFile?.(file)
  const put = window.antumi?.putDropped
  if (!local || !put) return null
  return put(host, local).then((answer) => {
    const parsed = Dropped.safeParse(answer)
    return parsed.success ? parsed.data : { error: t('desktopBridge.putDroppedFailed') }
  }, () => ({ error: t('desktopBridge.putDroppedFailed') }))
}

// This app's interface files put where a backend elsewhere can serve them: their path there, or why
// not. Null where there is nothing to put (a backend on this machine).
export async function putWebFiles(host: HostKey): Promise<z.infer<typeof Dropped> | null> {
  const parsed = Dropped.nullable().safeParse(await window.antumi?.putWebFiles?.(host).catch((error: unknown) => ({ error: String(error) })))
  return parsed.success ? parsed.data : null
}

// Core's features as this client has them: a browser does without those that need the desktop, so
// everything that asks for them hides as it does on a core too old for them.
export function asOffered<T extends { features: readonly string[] }>(connection: T): T {
  const lacks = window.antumi?.web?.lacks
  return lacks ? { ...connection, features: connection.features.filter((feature) => !lacks.has(feature)) } : connection
}

export function canPickFolder(): boolean {
  return window.antumi !== undefined
}

// The system's folder dialog where core reads this machine's files (or WSL's, which Windows
// reaches), the server's folders listed through core where it runs on one. Paths are core's.
export async function pickFolder(host: HostKey, defaultPath?: string, title?: string): Promise<string | null> {
  if (!(await backendAccess(host)).filesHere) return askServerFolder({ host, ...(title ? { title } : {}), ...(defaultPath ? { start: defaultPath } : {}) })
  const picked = await window.antumi?.pickFolder(host, defaultPath, title)
  return typeof picked === 'string' && picked !== '' ? picked : null
}

// Whether a plugin folder or zip can be picked: with main's dialog, or in the backend's own folders.
export function canPickPlugin(host: HostKey): boolean {
  return window.antumi !== undefined && (window.antumi.pickPlugin !== undefined || !filesHere(host))
}

// Whether a picture on the backend's disk can be shown: read by main, a server's over ssh, or
// through the web gateway.
export function canShowFileImages(): boolean {
  return window.antumi !== undefined
}

// The pet lives with the desktop app.
export function canShowPet(): boolean {
  return window.antumi?.web === undefined
}

// Files this machine has no path to are in no file manager here.
export function canRevealFile(host: HostKey): boolean {
  return window.antumi?.revealFile !== undefined && filesHere(host)
}

// The built-in browser runs on this machine and opens only its files, not those of WSL or SSH.
export function canBrowseFile(host: HostKey): boolean {
  return canRevealFile(host) && accessOf(host).where === null
}

export function canOpenFile(): boolean {
  return window.antumi?.openFile !== undefined
}

// Trashing a native rule file uses the local OS Recycle Bin / Trash, so it is offered only when
// core runs on this machine rather than over WSL or SSH.
export function canTrashNativeRuleFile(host: HostKey): boolean {
  return window.antumi?.trashNativeRuleFile !== undefined && accessOf(host).where === null
}

export async function trashNativeRuleFile(host: HostKey, request: NativeRuleTrashRequest): Promise<NativeRuleTrashResult> {
  const trash = window.antumi?.trashNativeRuleFile
  if (!trash) return { ok: false, reason: 'trash-failed' }
  const answer = await trash(host, request).catch(() => null)
  const parsed = NativeRuleTrashResult.safeParse(answer)
  return parsed.success ? parsed.data : { ok: false, reason: 'trash-failed' }
}

export function canPathFiles(): boolean {
  return window.antumi?.pathForFile !== undefined
}

// A dropped file's path on disk, or null in a plain browser, from a main older than the renderer,
// or for something dragged from no file.
export function pathForFile(host: HostKey, file: File): string | null {
  return window.antumi?.pathForFile?.(host, file) || null
}

export async function openFile(host: HostKey, path: string): Promise<string | null> {
  const error = await window.antumi?.openFile?.(host, path)
  return typeof error === 'string' ? error || null : t('desktopBridge.thisClientCannotOpenFilesWithTheSystem')
}

const OpenWithApp = z.object({ id: z.string(), name: z.string(), kind: z.enum(['editor', 'terminal']), icon: z.string().nullable() })
export type OpenWithApp = z.infer<typeof OpenWithApp>

export function canOpenWith(): boolean {
  return window.antumi?.openWithApps !== undefined
}

// The editors and terminals installed here that open a host's files, asked of main once for each.
const openWithApps = new Map<HostKey, Promise<OpenWithApp[]>>()
export function installedOpenWithApps(host: HostKey): Promise<OpenWithApp[]> {
  const asked = openWithApps.get(host)
  if (asked) return asked
  const found = (window.antumi?.openWithApps?.(host) ?? Promise.resolve([])).then((apps) => z.array(OpenWithApp).catch([]).parse(apps), () => [])
  openWithApps.set(host, found)
  return found
}

export async function openWith(host: HostKey, path: string, app: string): Promise<string | null> {
  const error = await window.antumi?.openWith?.(host, path, app)
  return typeof error === 'string' ? error || null : t('desktopBridge.thisClientCannotOpenFilesWithOtherApps')
}

// Shows the first of the paths that exists in the system's file manager; which one, or null.
export async function revealFile(host: HostKey, candidates: readonly string[]): Promise<string | null> {
  const shown = await window.antumi?.revealFile?.(host, [...candidates])
  return typeof shown === 'string' ? shown : null
}

// Whether main can show notifications and count on the dock icon: in Electron, and one new enough.
export function canNotify(): boolean {
  return window.antumi?.notify !== undefined && window.antumi.setBadge !== undefined && window.antumi.onNotificationClick !== undefined
}

// host: whose news it is, where a click then leads. A notice from the backend left behind is of none and
// carries its location, so its click goes through the switch
// confirmation rather than straight to a task this window cannot show.
export function notify(host: HostKey, notice: Notice): void {
  void window.antumi?.notify?.(host, notice).catch(() => {})
}

export function setBadge(count: number): void {
  void window.antumi?.setBadge?.(count).catch(() => {})
}

const Target = z.union([
  z.object({ kind: z.enum(['task', 'conversation']), id: z.string() }),
  z.object({ kind: z.literal('routines') }),
  z.object({ kind: z.literal('providers') }),
  z.object({ kind: z.literal('usage'), agent: AgentKind }),
  z.object({ kind: z.literal('inbox'), key: z.string() }),
  z.object({ kind: z.literal('pullRequest'), taskId: z.string() })
])

const HostClick = z.object({ host: HostKey, target: Target })

// Main hands back the host and the target the renderer gave it; only a well-formed one is acted on.
export function onNotificationClick(listener: (host: HostKey, target: Notice['target']) => void): () => void {
  return (
    window.antumi?.onNotificationClick?.((click) => {
      const parsed = HostClick.safeParse(click)
      if (parsed.success) listener(parsed.data.host, parsed.data.target)
    }) ?? (() => {})
  )
}

// The conversations other apps link to: one that started the app or the window, and those that come later.
export function onConversationLinked(listener: (id: string) => void): () => void {
  const take = () => {
    void window.antumi?.takeLinkedConversation?.().then((id) => { if (typeof id === 'string') listener(id) }).catch(() => {})
  }
  const stop = window.antumi?.onConversationLinked?.(take)
  take()
  return stop ?? (() => {})
}

// Whether main can put up the card of waiting requests (request-popup.ts): in Electron, and one
// new enough.
export function canShowRequestPopup(): boolean {
  return window.antumi?.requestPopup !== undefined
}

// Asked for when a request comes in while the user is away; put away when it should go.
export function wantRequestPopup(wanted: boolean): void {
  void window.antumi?.requestPopup?.(wanted).catch(() => {})
}

// Whether the card can stay up as an island at the notch: on macOS, with a main new enough.
export function canShowIsland(): boolean {
  return window.antumi?.platform === 'darwin' && window.antumi.requestPopupMode !== undefined
}

// Up only when asked for, or kept up always, as an island that the card expands.
export function setRequestPopupMode(mode: 'requests' | 'always'): void {
  void window.antumi?.requestPopupMode?.(mode).catch(() => {})
}

// From the main window: the chats with a reply the user has not looked at, for the island to
// show. Only the main window knows, since it is where they are looked at.
export function tellRequestPopupAttention(unseen: string[]): void {
  window.antumi?.requestPopupAttention?.(unseen)
}

export function onRequestPopupAttention(listener: (unseen: string[]) => void): () => void {
  return window.antumi?.onRequestPopupAttention?.((unseen) => {
    const parsed = z.array(z.string()).safeParse(unseen)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onRequestPopupWanted(listener: (wanted: boolean) => void): () => void {
  return window.antumi?.onRequestPopupWanted?.(listener) ?? (() => {})
}

// From main: how the card is drawn where it came up. On macOS an island over the menu bar, grown
// out of the notch when the display has one; elsewhere a plain card under the menu bar. maxHeight
// is the tallest the card may grow on that display, past which it scrolls inside.
export type PopupGeometry = { island: boolean; notch: { width: number; height: number } | null; maxHeight: number }
const PopupGeometry = z.object({ island: z.boolean(), notch: z.object({ width: z.number(), height: z.number() }).nullable(), maxHeight: z.number() })
export function onRequestPopupGeometry(listener: (geometry: PopupGeometry) => void): () => void {
  return window.antumi?.onRequestPopupGeometry?.((geometry) => {
    const parsed = PopupGeometry.safeParse(geometry)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

// From the card: whether it has anything to show, and how tall it is in CSS pixels.
export function layoutRequestPopup(visible: boolean, height: number): void {
  window.antumi?.requestPopupLayout?.({ visible, height })
}

// From the card: whether the pointer is on it, for an island's window to take clicks or let them
// through to the menu bar and whatever is under the card.
export function setRequestPopupInteractive(interactive: boolean): void {
  window.antumi?.requestPopupInteractive?.(interactive)
}

// From the card: an answer is being composed with an input method, so the island steps below the
// candidate panel instead of drawing over it.
export function setRequestPopupComposing(composing: boolean): void {
  window.antumi?.requestPopupComposing?.(composing)
}

// Without a target, keep the main window on its current page.
export function openFromRequestPopup(host: HostKey, target?: ActionableTarget): void {
  void window.antumi?.openFromRequestPopup?.(host, target).catch(() => {})
}

// Whether main shows browser tabs natively: in Electron, and one new enough.
export function canShowNativeBrowser(): boolean {
  return window.antumi?.browserShow !== undefined
}

export async function browserHomepage(): Promise<string | null> {
  const result = await window.antumi?.browserHomepage?.().catch(() => null)
  if (result === 'about:blank') return result
  const url = z.url().max(4096).safeParse(result)
  if (!url.success) return null
  const parsed = new URL(url.data)
  return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : null
}

// Which tab main puts over the panel; null takes it down.
export function showNativeBrowserTab(tabId: string | null): void {
  void window.antumi?.browserShow?.(tabId).catch(() => {})
}

// Where the panel's stage is, in CSS pixels, for main to place the view.
export function reportBrowserBounds(rect: { x: number; y: number; width: number; height: number }): void {
  window.antumi?.browserBounds?.({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
}

export function setBrowserOccluded(occluded: boolean): Promise<void> {
  return Promise.resolve(window.antumi?.browserOccluded?.(occluded)).then(() => {}, () => {})
}

const BrowserSnapshot = z.object({ tabId: z.string(), image: z.string().startsWith('data:image/jpeg;base64,') })

// A still picture of the tab on show, for the renderer to keep behind a dialog that hides the native
// view. Null when main cannot show it, or the picture does not come back as a jpeg data URL.
export async function browserSnapshot(): Promise<{ tabId: string; image: string } | null> {
  const result = await window.antumi?.browserSnapshot?.().catch(() => null)
  const parsed = BrowserSnapshot.safeParse(result)
  return parsed.success ? parsed.data : null
}

// Whether main can read other browsers' bookmarks for import.
export function canImportBookmarks(): boolean {
  return window.antumi?.bookmarkSources !== undefined
}

const BookmarkSource = z.object({ id: z.string(), browser: z.string(), profile: z.string(), count: z.number() })
export type BookmarkSource = z.infer<typeof BookmarkSource>

// The browser profiles on this machine that have bookmarks.
export async function bookmarkSources(): Promise<BookmarkSource[]> {
  const found = await window.antumi?.bookmarkSources?.().catch(() => [])
  return z.array(BookmarkSource).catch([]).parse(found ?? [])
}

// The bookmarks of one of those profiles; throws when it cannot be read.
export async function readBookmarks(id: string): Promise<BookmarkFields[]> {
  return z.array(BookmarkFields).parse(await window.antumi?.readBookmarks?.(id))
}

// The bookmarks in an exported page the user picks; null when they pick none.
export async function pickBookmarksFile(): Promise<BookmarkFields[] | null> {
  const picked = await window.antumi?.pickBookmarksFile?.()
  return picked === null || picked === undefined ? null : z.array(BookmarkFields).parse(picked)
}

const Focused = z.object({ tabId: z.string(), focused: z.boolean() })

// The native view taking or losing the keyboard, so the panel can say where keys go.
export function onBrowserFocused(listener: (tabId: string, focused: boolean) => void): () => void {
  return (
    window.antumi?.onBrowserFocused?.((event) => {
      const parsed = Focused.safeParse(event)
      if (parsed.success) listener(parsed.data.tabId, parsed.data.focused)
    }) ?? (() => {})
  )
}

const Shortcut = z.object({ kind: z.union([ShortcutAction, z.literal('settings')]) })

export function syncPanelShortcuts(settings: ShortcutSettings): void {
  window.antumi?.syncPanelShortcuts?.(settings)
}

let compactBar = false

export function compactTitleBar(compact: boolean): void {
  compactBar = compact
  window.antumi?.compactTitleBar?.(compact)
}

// An app shortcut pressed while a page had the keyboard; main caught it and passes it on.
export function onBrowserShortcut(listener: (kind: ShortcutAction | 'settings') => void): () => void {
  return (
    window.antumi?.onBrowserShortcut?.((event) => {
      const parsed = Shortcut.safeParse(event)
      if (parsed.success) listener(parsed.data.kind)
    }) ?? (() => {})
  )
}

// Without the bridge (plain browser) the page still themes itself via data-theme.
export function setNativeTheme(theme: 'system' | 'light' | 'dark'): void {
  void window.antumi?.setTheme(theme).catch(() => {})
}

export async function pickPlugin(host: HostKey, kind: 'directory' | 'zip'): Promise<string | null> {
  if (!(await backendAccess(host)).filesHere) return askServerFolder({ host, ...(kind === 'zip' ? { files: ['zip'] } : {}) })
  const picked = await window.antumi?.pickPlugin?.(host, kind)
  return typeof picked === 'string' && picked ? picked : null
}

export function canPickPet(): boolean {
  return window.antumi?.pickPet !== undefined || window.antumi?.pickPlugin !== undefined
}

export async function pickPet(host: HostKey, kind: 'directory' | 'zip'): Promise<string | null> {
  if (!(await backendAccess(host)).filesHere) return askServerFolder({ host, ...(kind === 'zip' ? { files: ['zip'] } : {}) })
  const picked = await (window.antumi?.pickPet ?? window.antumi?.pickPlugin)?.(host, kind)
  return typeof picked === 'string' && picked ? picked : null
}

export function canOpenPanelWindow(): boolean {
  return window.antumi?.openPanelWindow !== undefined
}

export async function openPanelWindow(kind: PanelKind, commands: readonly PanelCommand[]): Promise<boolean> {
  return await window.antumi?.openPanelWindow?.(kind, commands) === true
}

export function focusPanelWindow(kind: PanelKind): void {
  void window.antumi?.focusPanelWindow?.(kind).catch(() => {})
}

export function closePanelWindow(kind: PanelKind): void {
  void window.antumi?.closePanelWindow?.(kind).catch(() => {})
}

export function sendPanelCommand(kind: PanelKind, command: PanelCommand): void {
  window.antumi?.sendPanelCommand?.(kind, command)
}

export function onPanelWindows(listener: (message: unknown) => void): () => void {
  return window.antumi?.onPanelWindows?.(listener) ?? (() => {})
}

export function onPanelCommand(listener: (command: unknown) => void): () => void {
  return window.antumi?.onPanelCommand?.(listener) ?? (() => {})
}

export function dockPanelWindow(payload: PanelDockPayload): void {
  window.antumi?.dockPanelWindow?.(payload)
}

export function hidePanelWindow(payload: PanelHandoff): void {
  window.antumi?.hidePanelWindow?.(payload)
}

export function onPanelRequestClose(listener: () => void): () => void {
  return window.antumi?.onPanelRequestClose?.(listener) ?? (() => {})
}

// Whether main can put the overview in a window of its own: in Electron, and one new enough.
export function canOpenOverviewWindow(): boolean {
  return typeof window !== 'undefined' && window.antumi?.openOverviewWindow !== undefined
}

// Opens it, or brings the one there is forward.
export async function openOverviewWindow(): Promise<boolean> {
  try { return await window.antumi?.openOverviewWindow?.() === true } catch { return false }
}

export function closeOverviewWindow(): void {
  window.antumi?.closeOverviewWindow?.()
}

// Whether that window is there, now and as it changes.
export function watchOverviewWindow(listener: (open: boolean) => void): () => void {
  let told = false
  const off = window.antumi?.onOverviewWindow?.((open) => { told = true; listener(open === true) })
  // Asked too, for a page loaded while it was already open; what was told since is newer.
  void window.antumi?.overviewWindowState?.().then((open) => { if (!told) listener(open === true) }, () => {})
  return off ?? (() => {})
}

// From the main window: the chats with a reply not looked at, for the overview's window to show.
export function tellOverviewUnseen(unseen: string[]): void {
  window.antumi?.tellOverviewUnseen?.(unseen)
}

// In the overview's window: what the main one tells; null while there is none.
export function onOverviewUnseen(listener: (unseen: string[] | null) => void): () => void {
  return window.antumi?.onOverviewUnseen?.((unseen) => {
    const parsed = ConversationIds.nullable().safeParse(unseen)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

// From the overview's window to the main one, which main brings up for somewhere to go.
export function sendOverviewEvent(event: OverviewWindowEvent): void {
  window.antumi?.sendOverviewEvent?.(event)
}

export function onOverviewEvent(listener: (event: OverviewWindowEvent) => void): () => void {
  return window.antumi?.onOverviewEvent?.((event) => {
    const parsed = OverviewWindowEvent.safeParse(event)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function panelHostReady(): void {
  window.antumi?.panelHostReady?.()
}

export function panelReceipt(id: number, accepted: boolean): void {
  window.antumi?.panelReceipt?.({ id, accepted })
}

export async function sendPanelQuote(quote: { conversationId: string; text: string; note?: string }): Promise<boolean> {
  return await window.antumi?.sendPanelQuote?.(quote) === true
}

export async function sendPanelPage(page: { host: HostKey; conversationId: string | null; path: string }): Promise<boolean> {
  return await window.antumi?.sendPanelPage?.(page) === true
}

export async function sendPanelBrowserContext(payload: PanelBrowserContext): Promise<boolean> {
  return await window.antumi?.sendPanelBrowserContext?.(payload) === true
}

export function forwardPanelShortcut(shortcut: { action: ShortcutAction; addressFocused: boolean }): void {
  window.antumi?.forwardPanelShortcut?.(shortcut)
}

export function onPanelShortcut(listener: (shortcut: unknown) => void): () => void {
  return window.antumi?.onPanelShortcut?.(listener) ?? (() => {})
}

const UNSUPPORTED_CLOSE_BEHAVIOR: CloseBehaviorState = { supported: false, behavior: DEFAULT_CLOSE_BEHAVIOR }

export async function getCloseBehavior(): Promise<CloseBehaviorState> {
  const found = await window.antumi?.getCloseBehavior?.().catch(() => null)
  const parsed = CloseBehaviorState.safeParse(found)
  return parsed.success ? parsed.data : UNSUPPORTED_CLOSE_BEHAVIOR
}

export async function setCloseBehavior(behavior: CloseBehavior): Promise<CloseBehaviorState> {
  const input = CloseBehavior.parse(behavior)
  const found = await window.antumi?.setCloseBehavior?.(input).catch(() => null)
  const parsed = CloseBehaviorState.safeParse(found)
  return parsed.success ? parsed.data : UNSUPPORTED_CLOSE_BEHAVIOR
}

const UNSUPPORTED_LOGIN_ITEM: LoginItemState = { supported: false, enabled: false }

// Whether this build has a login item to offer: the desktop app on macOS or Windows. Main still
// reports `supported: false` when running from source.
export function canManageLoginItem(): boolean {
  const platform = window.antumi?.platform
  return (platform === 'darwin' || platform === 'win32') && window.antumi?.getLoginItem !== undefined && window.antumi.setLoginItem !== undefined
}

export async function getLoginItem(): Promise<LoginItemState> {
  const found = await window.antumi?.getLoginItem?.().catch(() => null)
  const parsed = LoginItemState.safeParse(found)
  return parsed.success ? parsed.data : UNSUPPORTED_LOGIN_ITEM
}

export async function setLoginItem(enabled: boolean): Promise<LoginItemState> {
  const found = await window.antumi?.setLoginItem?.(enabled).catch(() => null)
  const parsed = LoginItemState.safeParse(found)
  return parsed.success ? parsed.data : UNSUPPORTED_LOGIN_ITEM
}

export async function respondCloseConfirm(response: CloseConfirmResponse): Promise<void> {
  await window.antumi?.respondCloseConfirm?.(CloseConfirmResponse.parse(response))
}

export function onCloseBehaviorChanged(listener: (behavior: CloseBehavior) => void): () => void {
  return window.antumi?.onCloseBehaviorChanged?.((behavior) => {
    const parsed = CloseBehavior.safeParse(behavior)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onCloseConfirmRequest(listener: () => void): () => void {
  return window.antumi?.onCloseConfirmRequest?.(listener) ?? (() => {})
}

export function canManageWallpaper(): boolean {
  return window.antumi?.wallpaperPick !== undefined && window.antumi?.wallpaperGet !== undefined
}

export async function getWallpaper(): Promise<WallpaperAsset | null> {
  try {
    const parsed = WallpaperAsset.nullable().safeParse(await window.antumi?.wallpaperGet?.())
    return parsed.success ? parsed.data : null
  } catch { return null }
}

export async function pickWallpaper(): Promise<WallpaperResult> {
  try {
    const parsed = WallpaperResult.safeParse(await window.antumi?.wallpaperPick?.())
    return parsed.success ? parsed.data : { ok: false, reason: 'read-failed' }
  } catch { return { ok: false, reason: 'read-failed' } }
}

export async function setWallpaperFromDrop(file: File): Promise<WallpaperResult> {
  if (file.size <= 0) return { ok: false, reason: 'invalid-file' }
  if (file.size > MAX_WALLPAPER_BYTES) return { ok: false, reason: 'too-large' }
  try {
    const local = window.antumi?.localPathForFile?.(file)
    let result: unknown
    if (local && window.antumi?.wallpaperSetFile) result = await window.antumi.wallpaperSetFile(local)
    else if (window.antumi?.wallpaperSetBytes) result = await window.antumi.wallpaperSetBytes(new Uint8Array(await file.arrayBuffer()))
    else return { ok: false, reason: 'read-failed' }
    const parsed = WallpaperResult.safeParse(result)
    return parsed.success ? parsed.data : { ok: false, reason: 'read-failed' }
  } catch { return { ok: false, reason: 'read-failed' } }
}

export async function clearWallpaper(): Promise<boolean> {
  try { return await window.antumi?.wallpaperClear?.() === true } catch { return false }
}

export function canShowDesktopPet(): boolean {
  return typeof window !== 'undefined' && window.antumi?.desktopPetSync !== undefined && window.antumi.desktopPetSupported !== false
}

export function syncDesktopPet(config: PetWindowConfig): void {
  void window.antumi?.desktopPetSync?.(PetWindowConfig.parse(config)).catch(() => {})
}

export function tellDesktopPetAttention(unseen: string[]): void {
  window.antumi?.desktopPetAttention?.(z.array(z.string()).max(10_000).parse(unseen))
}

export function tellDesktopPetViewing(viewing: string[]): void {
  window.antumi?.desktopPetViewing?.(z.array(z.string()).max(10_000).parse(viewing))
}

export function layoutDesktopPetOverlay(overlay: PetOverlayRequest): void {
  window.antumi?.desktopPetOverlay?.(PetOverlayRequest.parse(overlay))
}

export function setDesktopPetInteractive(interactive: boolean): void {
  window.antumi?.desktopPetInteractive?.(z.boolean().parse(interactive))
}

export function dragDesktopPet(event: PetDragEvent): void {
  window.antumi?.desktopPetDrag?.(PetDragEvent.parse(event))
}

export function setDesktopPetMini(edge: PetEdge | null): void {
  void window.antumi?.desktopPetSetMini?.(PetEdge.nullable().parse(edge)).catch(() => {})
}

export function sendDesktopPetAction(action: DesktopPetAction): void {
  void window.antumi?.desktopPetAction?.(DesktopPetAction.parse(action)).catch(() => {})
}

export function resetDesktopPetPosition(): void {
  void window.antumi?.desktopPetResetPosition?.().catch(() => {})
}

export function onDesktopPetGeometry(listener: (value: DesktopPetGeometry) => void): () => void {
  return window.antumi?.onDesktopPetGeometry?.((value) => {
    const parsed = DesktopPetGeometry.safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetAttention(listener: (value: string[]) => void): () => void {
  return window.antumi?.onDesktopPetAttention?.((value) => {
    const parsed = z.array(z.string()).max(10_000).safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetViewing(listener: (value: string[]) => void): () => void {
  return window.antumi?.onDesktopPetViewing?.((value) => {
    const parsed = z.array(z.string()).max(10_000).safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetPositionSaved(listener: (value: PetSavedPosition) => void): () => void {
  return window.antumi?.onDesktopPetPositionSaved?.((value) => {
    const parsed = PetSavedPosition.safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetMiniChanged(listener: (value: PetEdge | null) => void): () => void {
  return window.antumi?.onDesktopPetMiniChanged?.((value) => {
    const parsed = PetEdge.nullable().safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetAction(listener: (value: DesktopPetAction) => void): () => void {
  return window.antumi?.onDesktopPetAction?.((value) => {
    const parsed = DesktopPetAction.safeParse(value)
    if (parsed.success) listener(parsed.data)
  }) ?? (() => {})
}

export function onDesktopPetMainState(listener: (alive: boolean) => void): () => void {
  return window.antumi?.onDesktopPetMainState?.(listener) ?? (() => {})
}

export function canOpenCheckinApp(): boolean {
  return window.antumi?.openCheckinApp !== undefined
}

// Opens the agent's own app (Windows only) where the user does the check-in themselves; false where it cannot.
export async function openCheckinApp(agent: string): Promise<boolean> {
  return (await window.antumi?.openCheckinApp?.(agent).catch(() => false)) === true
}
