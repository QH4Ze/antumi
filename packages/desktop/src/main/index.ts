import { DesktopPetWindow, desktopPetWindowOptions, supportsDesktopPetPlatform } from './desktop-pet'
import { DesktopPetAction, PetDragEvent, PetEdge, PetOverlayRequest, PetWindowConfig } from '../shared/desktop-pet'
import { existsSync } from 'node:fs'
import { rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { spawn } from 'node:child_process'
import { basename, dirname, join } from 'node:path'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, protocol, safeStorage, screen, session, shell, systemPreferences, Tray, type OpenDialogOptions, type WebContents } from 'electron'
import { z } from 'zod'
import { agentDescriptor, AgentPreviewRef, connectRpc, coreUrl, PLUGIN_PAGE_SCHEME, PluginPageFiles, isAgentKind, VISUALIZATION_SCHEME, type CoreEndpoint } from '@antumi/protocol'
import { antumiPaths, runningCore } from '@antumi/protocol/node'
import { AGENT_PREVIEW_SCHEME } from '../shared/agent-preview'
import { leavesPreviewHost, PREVIEW_SCHEME } from '../shared/file-preview'
import { previewResponse, servePreview } from './file-preview'
import { createIpcSenderGuards } from './ipc-sender'
import { CloseBehavior, CloseConfirmResponse, DEFAULT_CLOSE_BEHAVIOR, supportsSystemTray } from '../shared/close-behavior'
import { readCloseBehavior, writeCloseBehavior } from './close-behavior-store'
import { launchesAtLogin, supportsLoginItem, type LoginItemState } from '../shared/login-item'
import { trayIconPath, trayMenuTemplate, WindowCloseController } from './system-tray'
import { applicationMenu, imageContextMenu } from './application-menu'
import { copyImageOnly } from './image-copy'
import { hasNativeText, loadNativeText, nativeText, type NativeArgs, type NativeKey, type NativeLabel } from './native-text'
import { offeredLanguage } from '../shared/ui-languages'
import { ShortcutAction, ShortcutSettings } from '../shared/keyboard-shortcuts'
import { ensureBackend, installBlockers, stopBackendForInstall } from './backend'
import { AppBackend } from './app-backend'
import { HostCalls } from './host-calls'
import { HostKey, HostSwitch, NewServer, ServerEdit, type HostChange } from '../shared/backend-location'
import { readNotice } from './notice'
import { ConversationLinks } from './conversation-links'
import { popupWindowOptions, RequestPopup } from './request-popup'
import { defaultIslandMode, islandDisplay } from './popup-placement'
import { keepActualSize } from './fixed-zoom'
import { trafficLights } from './traffic-lights'
import { PanelWindows, parseDockPayload, parseHandoff, parsePanelCommands, parsePanelKind } from './panel-windows'
import { panelWindowBounds, panelWindowHash, type PanelKind } from '../shared/panel-window'
import { OverviewWindow } from './overview-window'
import { ConversationIds, OVERVIEW_WINDOW_HASH, OverviewWindowEvent, type OverviewWindowEvent as OverviewWindowEventValue } from '../shared/overview-window'
import { PanelBrowserContext, PanelPage, PanelQuote, PanelReceipt } from '../shared/panel-window'
import { startBrowserHost, type BrowserHost } from './browser/browser-host'
import { BrowserPartitions } from './browser/browser-partitions'
import type { AskedPermission, TabPermissionRequest } from './browser/tab-permissions'
import { WindowSlot } from './browser/window-slot'
import { registerBookmarkIpc } from './bookmark-ipc'
import { sendIfAlive } from './window-send'
import { installedApps, openWith, type InstalledApp } from './open-with'
import { openRegisteredApp } from './checkin-app'
import { AppUpdater, InstallBlocked } from './app-update'
import { bundleOf, leftovers, relaunchBundle, stageFromDmg, swapBlocked, swapInto } from './app-bundle-swap'
import { appImageBlocked, replaceAppImage } from './app-image-swap'
import { replaceMacBundle } from './mac-update-backend'
import { VisualizationPages } from './visualization-pages'
import { AgentPreviewPages } from './agent-preview-pages'
import { PluginPageBundles } from './plugin-page-bundles'
import { rendererFolder } from './web-files'
import { WallpaperStore } from './wallpaper-store'
import { WALLPAPER_DIALOG_EXTENSIONS, WALLPAPER_SCHEME, MAX_WALLPAPER_BYTES } from '../shared/wallpaper'
import { VoiceApiKeySaveRequest, VoiceApiPreset, VoiceDownloadRequest, VoiceQuotaQueryRequest, VoiceTestApiRequest, VoiceTranscribeRequest } from '../shared/voice'
import { VoiceService, isMainVoicePermissionAllowed } from './voice/voice-service'
import { ReadAloudService } from './voice/read-aloud-service'
import { ReadAloudInstallRequest, ReadAloudKeySaveRequest, ReadAloudLocalModel, ReadAloudPreset, ReadAloudRequest } from '../shared/read-aloud'

// The built-in browser: its tabs live here, in main, so a window closing or its renderer going
// never touches a page an agent is on. The slot puts the one on show into the window that asked.
const slot = new WindowSlot()
let browserHost: BrowserHost | null = null
let mainWindow: BrowserWindow | null = null
let mainRendererReady = false
// The interface language the renderer chose: any language with a catalog file.
let uiLanguage = 'en'
function broadcast(channel: string, ...payload: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) sendIfAlive(win, channel, ...payload)
}
const broadcastCoreReady = (host: HostKey, endpoint: CoreEndpoint) => broadcast('antumi:core-ready', host, endpoint)
const localCoreReady = (endpoint: CoreEndpoint) => broadcastCoreReady('local', endpoint)

// The hosts: daemon and core on this machine, in WSL distros and on SSH hosts. What a window asks names
// the host, and is answered only for one the app is connected to.
const backend = new AppBackend({
  hostsFile: join(app.getPath('userData'), 'backend-hosts.json'),
  locationFile: join(app.getPath('userData'), 'backend.json'),
  serversFile: join(app.getPath('userData'), 'backend-servers.json'),
  version: app.getVersion(),
  packaged: app.isPackaged,
  platform: process.platform,
  resources: process.resourcesPath,
  nodeCache: join(app.getPath('userData'), 'linux-node'),
  onSshStartup: (startup) => { sendIfAlive(mainWindow, 'antumi:ssh-startup', startup) },
  onCoreReady: broadcastCoreReady,
  onHostsChanged: (hosts) => {
    broadcast('antumi:hosts-changed', hosts)
    publishDaemonBuilds()
  },
  // From source: pack-linux-backend's and pack-mac-backend's output, to try a backend in WSL or on a server.
  ...(process.env.ANTUMI_LINUX_BACKEND ? { linuxBackendFolder: process.env.ANTUMI_LINUX_BACKEND } : {}),
  ...(process.env.ANTUMI_SSH_CONFIG ? { sshConfig: process.env.ANTUMI_SSH_CONFIG } : {})
})
const uiText = <K extends NativeKey>(key: K, ...values: NativeArgs<K>): string => nativeText(uiLanguage, key, ...values)
const PRELOAD = join(__dirname, '../preload/index.js')

let tray: Tray | null = null
let appQuitting = false
let mainWindowInitialized = false
const traySupported = supportsSystemTray(process.platform)
const isTrayActive = (): boolean => tray !== null && !tray.isDestroyed()
const closeBehaviorFile = join(app.getPath('userData'), 'window-close.json')
let closeBehavior: CloseBehavior = DEFAULT_CLOSE_BEHAVIOR
let closeBehaviorWrite = Promise.resolve()
function saveCloseBehavior(behavior: CloseBehavior): Promise<void> {
  const write = closeBehaviorWrite.then(async () => {
    await writeCloseBehavior(closeBehaviorFile, behavior)
    closeBehavior = behavior
  })
  closeBehaviorWrite = write.catch(() => {})
  return write
}
function sendCloseBehavior(behavior: CloseBehavior): void {
  sendIfAlive(mainWindow, 'antumi:close-behavior-changed', behavior)
}
const closeController = new WindowCloseController({
  getBehavior: () => closeBehavior,
  setBehavior: saveCloseBehavior,
  hideWindow: () => mainWindow?.hide(),
  revealWindow: () => revealMainWindow(),
  quitApp: () => app.quit(),
  isAppQuitting: () => appQuitting,
  isTrayActive,
  onBehaviorChanged: sendCloseBehavior,
  requestRendererConfirm: () => {
    if (!mainRendererReady || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed() || mainWindow.webContents.isLoading()) return false
    mainWindow.webContents.send('antumi:close-confirm-request')
    return true
  },
  fallbackNativeConfirm: async () => {
    const options = {
      type: 'question' as const,
      title: 'Antumi',
      message: uiText('Native.closeWhat'),
      buttons: [uiText('Native.minimizeToTray'), uiText('Native.quit'), uiText('Native.cancel')],
      checkboxLabel: uiText('Native.rememberChoice'),
      defaultId: 0,
      cancelId: 2
    }
    const result = mainWindow && !mainWindow.isDestroyed()
      ? await dialog.showMessageBox(mainWindow, options) : await dialog.showMessageBox(options)
    return { action: result.response === 0 ? 'tray' : result.response === 1 ? 'quit' : 'cancel', remember: result.checkboxChecked }
  }
})

function windowIcon() {
  if (process.platform === 'darwin') return undefined
  const path = trayIconPath({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, mainDir: __dirname, platform: process.platform, exists: existsSync })
  if (!path) return undefined
  const image = nativeImage.createFromPath(path)
  return image.isEmpty() ? undefined : image
}
function refreshTrayMenu(): void {
  if (!isTrayActive()) return
  tray?.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(uiLanguage, { onShow: () => revealMainWindow(), onQuit: () => app.quit() })))
}
function createSystemTray(): void {
  if (!traySupported) return
  const image = windowIcon()
  if (!image) return
  try {
    const icon = image.resize({ width: 16, height: 16, quality: 'best' })
    for (const size of [24, 32]) {
      icon.addRepresentation({ scaleFactor: size / 16, buffer: image.resize({ width: size, height: size, quality: 'best' }).toPNG() })
    }
    tray = new Tray(icon)
    tray.setToolTip('Antumi')
    refreshTrayMenu()
    tray.on('click', () => revealMainWindow())
    tray.on('double-click', () => revealMainWindow())
  } catch (error: unknown) {
    console.error('[antumi] system tray did not start', error)
    tray = null
  }
}

ipcMain.handle('antumi:close-behavior-get', () => ({ supported: isTrayActive(), behavior: closeBehavior }))
ipcMain.handle('antumi:close-behavior-set', async (event, behavior: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = CloseBehavior.safeParse(behavior)
  if (!parsed.success) return
  if (!isTrayActive()) return { supported: false, behavior: closeBehavior }
  await saveCloseBehavior(parsed.data)
  closeController.cancelPrompt()
  sendCloseBehavior(closeBehavior)
  return { supported: isTrayActive(), behavior: closeBehavior }
})
// The OS keeps the setting, so it is read back each time: turning Antumi off in Task Manager or
// System Settings shows. Unpackaged, the executable is Electron itself and is never registered.
function loginItemState(): LoginItemState {
  if (!supportsLoginItem(process.platform) || !app.isPackaged) return { supported: false, enabled: false }
  return { supported: true, enabled: launchesAtLogin(process.platform, app.getLoginItemSettings()) }
}
ipcMain.handle('antumi:login-item-get', () => loginItemState())
ipcMain.handle('antumi:login-item-set', (event, enabled: unknown) => {
  if (!fromMain(event.sender) || typeof enabled !== 'boolean') return
  if (loginItemState().supported) app.setLoginItemSettings({ openAtLogin: enabled })
  return loginItemState()
})
ipcMain.handle('antumi:close-confirm-response', async (event, response: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = CloseConfirmResponse.safeParse(response)
  if (parsed.success) await closeController.resolveConfirm(parsed.data)
})

// Registered before the app is ready, as standard schemes so relative links inside a page resolve.
protocol.registerSchemesAsPrivileged([
  { scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  { scheme: AGENT_PREVIEW_SCHEME, privileges: { standard: true, secure: true, stream: true } },
  { scheme: VISUALIZATION_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: PLUGIN_PAGE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: WALLPAPER_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
])
const visualizationPages = new VisualizationPages()
const agentPreviewPages = new AgentPreviewPages()
const pluginPages = new PluginPageBundles()
const wallpaperStore = new WallpaperStore(join(app.getPath('userData'), 'wallpaper'))
const voiceDir = join(app.getPath('userData'), 'voice')
const voiceCipher = {
  isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
  encryptString: (plain: string) => safeStorage.encryptString(plain),
  decryptString: (encrypted: Buffer) => safeStorage.decryptString(encrypted)
}
const tellMainWindow = (channel: string, state: unknown) => {
  sendIfAlive(mainWindow, channel, state)
}
const voiceService = new VoiceService({
  voiceDir,
  secretsFile: join(voiceDir, 'secrets.json'),
  platform: process.platform,
  arch: process.arch,
  cipher: voiceCipher,
  // Uses Chromium's network stack when proxy is needed (Groq/OpenAI/GitHub), and Node's direct
  // fetch for domestic/local endpoints so audio uploads do not detour through overseas proxies.
  fetchImpl: (url, init) => net.fetch(url, init),
  directFetchImpl: (url, init) => fetch(url, init),
  microphoneAccess: process.platform === 'darwin' ? {
    getStatus: () => systemPreferences.getMediaAccessStatus('microphone'),
    ask: () => systemPreferences.askForMediaAccess('microphone')
  } : undefined,
  onInstallStateChanged: (state) => tellMainWindow('antumi:voice-install-state', state)
})
const readAloudService = new ReadAloudService({
  voiceDir,
  platform: process.platform,
  arch: process.arch,
  cipher: voiceCipher,
  voiceSecrets: voiceService.secrets,
  fetchImpl: (url, init) => net.fetch(url, init),
  directFetchImpl: (url, init) => fetch(url, init),
  onInstallStateChanged: (state) => tellMainWindow('antumi:read-aloud-install-state', state)
})

// Main stays thin: tasks, git and PTYs live in core/daemon, so the window
// can close or crash without touching running agents. Browser tabs are the one exception, and
// they are kept apart from the window for the same reason.
function createWindow(): void {
  // On macOS the sidebar and pane headers take the title bar's place; the renderer
  // mirrors this check (desktop-bridge applyTitleBar) to lay out around the lights.
  const insetTitleBar = process.platform === 'darwin'
  const win = new BrowserWindow({
    icon: windowIcon(),
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    title: 'Antumi',
    titleBarStyle: insetTitleBar ? 'hidden' : 'default',
    trafficLightPosition: insetTitleBar ? trafficLights(false, 1) : undefined,
    // Elsewhere the frame stays the system's, without Electron's stock menu bar: Antumi has no menu
    // of its own, and Alt still shows that one.
    autoHideMenuBar: !insetTitleBar,
    show: false,
    webPreferences: {
      preload: PRELOAD,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow = win
  mainRendererReady = false
  win.on('close', (event) => { void closeController.handleClose(event).catch((error: unknown) => console.error('[antumi] window close failed', error)) })
  win.webContents.on('render-process-gone', () => {
    if (mainWindow === win) { mainRendererReady = false; closeController.cancelPrompt(); desktopPet.setMainWindowAlive(false); overviewWindow.setUnseen(null) }
  })
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, isMainFrame) => {
    if (mainWindow === win && isMainFrame && !inPlace) {
      mainRendererReady = false
      closeController.cancelPrompt()
    }
  })
  win.once('ready-to-show', () => win.show())
  if (insetTitleBar) {
    // Fullscreen hides the traffic lights, so the renderer drops the space kept for them.
    // Resent on every load so a reload while fullscreen keeps the right layout.
    const sendFullScreen = () => win.webContents.send('antumi:full-screen', win.isFullScreen())
    win.on('enter-full-screen', sendFullScreen)
    win.on('leave-full-screen', sendFullScreen)
    win.webContents.on('did-finish-load', sendFullScreen)
  }
  // Back in the window, the user sees what waits in its chat; the card has done its job.
  win.on('focus', () => requestPopup.want(false))
  // The card is the window's: it goes with it, so a closed window leaves nothing on screen.
  win.once('closed', () => {
    closeController.cancelPrompt()
    if (mainWindow === win) { mainRendererReady = false; mainWindow = null; overviewWindow.setUnseen(null) }
    requestPopup.destroy()
    desktopPet.setMainWindowAlive(false)
    if (appQuitting || process.platform !== 'darwin') desktopPet.destroy()
  })
  loadRenderer(win)
  slot.attachWindow(win)
  win.webContents.on('did-finish-load', () => {
    if (mainWindow === win) { mainRendererReady = true; desktopPet.setMainWindowAlive(true); panelWindows.announce() }
  })
}

const interfaceFolder = (): string => rendererFolder({ packaged: app.isPackaged, resources: process.resourcesPath, main: __dirname })

function loadRenderer(win: BrowserWindow, hash?: string): void {
  const owner = win.webContents.id
  // A visualization or a plugin page may run scripts, but cannot replace its sandbox with a remote
  // page, nor with another of its kind: only the renderer points a frame at one.
  const framed = [PREVIEW_SCHEME, AGENT_PREVIEW_SCHEME, VISUALIZATION_SCHEME, PLUGIN_PAGE_SCHEME].map((scheme) => `${scheme}:`)
  win.webContents.on('will-frame-navigate', (event) => {
    const from = event.frame?.url ?? ''
    if (!event.isMainFrame && (from.startsWith(`${AGENT_PREVIEW_SCHEME}:`) || from.startsWith(`${VISUALIZATION_SCHEME}:`) || from.startsWith(`${PLUGIN_PAGE_SCHEME}:`) || !framed.some((scheme) => event.url.startsWith(scheme)) && event.url !== 'about:blank' || leavesPreviewHost(from, event.url))) event.preventDefault()
  })
  const release = () => { visualizationPages.remove(owner); agentPreviewPages.remove(owner); pluginPages.removeOwner(owner) }
  win.webContents.on('destroyed', release)
  win.webContents.on('did-start-navigation', (_event, _url, _inPlace, isMainFrame) => { if (isMainFrame) release() })
  win.webContents.on('context-menu', (_event, params) => {
    const contents = win.webContents
    if (params.frame !== contents.mainFrame) return
    const items = imageContextMenu(uiLanguage, params, (x, y) => {
      if (!contents.isDestroyed()) void copyImageOnly(params.srcURL, () => contents.copyImageAt(x, y), {
        read: async () => (await clipboard.read()).map((item) => ({ types: item.types, getType: (type) => item.getType(type) })),
        keep: (png) => clipboard.write([new ClipboardItem({ 'image/png': png })])
      })
    })
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
  })
  // A file dropped outside a drop target would otherwise replace the app with that file.
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault()
    }
  })
  // A link in a reply: a web page goes to the browser (a dev server's http:// too), and a note to
  // Obsidian, whose scheme only opens, searches or makes notes in the user's own vaults; nothing
  // else may open a window, or start an app through its scheme.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) || /^obsidian:/i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(hash ? `${process.env.ELECTRON_RENDERER_URL}#${hash}` : process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(interfaceFolder(), 'index.html'), hash ? { hash } : {})
  }
}

function bringMainWindowUp(): BrowserWindow | null {
  if (appQuitting) return null
  if (!mainWindow || mainWindow.isDestroyed()) createWindow()
  const win = mainWindow
  if (!win) return null
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  return win
}

function sendWhenLoaded(win: BrowserWindow, channel: string, payload: unknown): void {
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => win.webContents.send(channel, payload))
  else win.webContents.send(channel, payload)
}

// Brings the main window up, on a page of a host's the renderer is told of when there is one.
function revealMainWindow(click?: { host: HostKey; target: unknown }): void {
  const win = bringMainWindowUp()
  if (win && click && click.target !== undefined) sendWhenLoaded(win, 'antumi:notification-click', click)
}

const requestPopup = new RequestPopup(() => {
  const win = new BrowserWindow(popupWindowOptions(PRELOAD))
  keepActualSize(win.webContents)
  loadRenderer(win, 'request-popup')
  return win
})

const desktopPet = new DesktopPetWindow({
  create: () => {
    const win = new BrowserWindow(desktopPetWindowOptions(PRELOAD))
    keepActualSize(win.webContents)
    loadRenderer(win, 'desktop-pet')
    return win
  },
  onPositionSaved: (position) => {
    if (!sendIfAlive(mainWindow, 'antumi:desktop-pet-position-saved', position)) desktopPet.notifyPositionSaved(position)
  },
  onMiniChanged: (edge) => {
    if (!sendIfAlive(mainWindow, 'antumi:desktop-pet-mini-changed', edge)) desktopPet.notifyMiniChanged(edge)
  }
})

const PANEL_TITLE: Record<PanelKind, NativeLabel> = {
  browser: 'Native.panelBrowser',
  files: 'Native.panelFiles',
  git: 'Native.panelGit',
  terminal: 'Native.panelTerminal'
}

function createPanelWindow(kind: PanelKind, slot: number): BrowserWindow {
  return createSideWindow({ title: PANEL_TITLE[kind], hash: panelWindowHash(kind), size: { width: 1100, height: 760 }, min: { width: 720, height: 480 }, slot })
}

// A window for one part of the app beside the main one.
function createSideWindow({ title, hash, size, min, slot }: { title: NativeLabel; hash: string; size: { width: number; height: number }; min: { width: number; height: number }; slot: number }): BrowserWindow {
  const win = new BrowserWindow({
    icon: windowIcon(),
    ...size,
    minWidth: min.width,
    minHeight: min.height,
    title: uiText(title),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  // The page's title is the app name; this window is one part of it, and says so.
  win.on('page-title-updated', (event) => event.preventDefault())
  const displays = screen.getAllDisplays()
  const mainBounds = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null
  const mainDisplay = mainBounds ? screen.getDisplayMatching(mainBounds) : screen.getPrimaryDisplay()
  win.setBounds(panelWindowBounds(mainDisplay.workArea, displays.filter((display) => display.id !== mainDisplay.id).map((display) => display.workArea), slot, size))
  win.once('ready-to-show', () => win.show())
  loadRenderer(win, hash)
  return win
}

const panelWindows = new PanelWindows(createPanelWindow, (message) => {
  sendIfAlive(mainWindow, 'antumi:panel-windows', message)
})

// What the overview's window tells: to the main window as it is, or, for somewhere to go, with it up.
function tellMainOfOverview(event: OverviewWindowEventValue): void {
  if (event.type !== 'leave') {
    sendIfAlive(mainWindow, 'antumi:overview-event', event)
    return
  }
  const win = bringMainWindowUp()
  if (win) sendWhenLoaded(win, 'antumi:overview-event', event)
}

const overviewWindow = new OverviewWindow(() => {
  const win = createSideWindow({ title: 'Native.overview', hash: OVERVIEW_WINDOW_HASH, size: { width: 1040, height: 780 }, min: { width: 640, height: 480 }, slot: 0 })
  // The overview has what waits in it, as the main window does: the card has done its job.
  win.on('focus', () => requestPopup.want(false))
  return win
}, () => tellMainOfOverview({ type: 'viewing', id: null }), (open) => sendIfAlive(mainWindow, 'antumi:overview-window', open))

function fromMain(sender: WebContents): boolean {
  return sender === mainWindow?.webContents
}

const ipcGuards = createIpcSenderGuards<WebContents>({
  isMain: fromMain,
  isPanel: (sender) => panelWindows.owns(sender) !== null || overviewWindow.owns(sender)
})

// The browser panel's say over the tab on show: which one, where it sits, whether something is
// over it. Bounds arrive as the renderer's CSS pixels; the window's zoom turns them into points.
const Bounds = z.object({ x: z.number().finite(), y: z.number().finite(), width: z.number().finite().min(0), height: z.number().finite().min(0) })
ipcMain.on('antumi:compact-title-bar', (event, compact: unknown) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (!owner || process.platform !== 'darwin' || typeof compact !== 'boolean') return
  owner.setWindowButtonPosition(trafficLights(compact, event.sender.getZoomFactor()))
})
ipcMain.on('antumi:panel-shortcuts', (event, settings: unknown) => {
  if (event.sender !== mainWindow?.webContents) return
  const parsed = ShortcutSettings.safeParse(settings)
  if (parsed.success) slot.setPanelShortcuts(parsed.data)
})
ipcMain.handle('antumi:browser-show', (event, tabId: unknown) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (!owner) return
  const id = typeof tabId === 'string' ? tabId : null
  slot.show(owner, id, id ? (browserHost?.viewOf(id) ?? null) : null, id ? (browserHost?.viewportOf(id) ?? null) : null)
})
ipcMain.on('antumi:browser-bounds', (event, bounds: unknown) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  const parsed = Bounds.safeParse(bounds)
  if (!owner || !parsed.success) return
  const zoom = event.sender.getZoomFactor()
  const { x, y, width, height } = parsed.data
  slot.setBounds(owner, { x: Math.round(x * zoom), y: Math.round(y * zoom), width: Math.round(width * zoom), height: Math.round(height * zoom) })
})
ipcMain.handle('antumi:browser-occluded', (event, occluded: unknown) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (owner) slot.setOccluded(owner, occluded === true)
})
ipcMain.handle('antumi:browser-snapshot', async (event) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  return owner ? slot.snapshot(owner) : null
})

const PanelShortcut = z.object({ action: ShortcutAction, addressFocused: z.boolean() })

ipcMain.on('antumi:panel-host-ready', (event) => {
  if (fromMain(event.sender)) panelWindows.announce()
})
ipcMain.on('antumi:panel-receipt', (event, payload: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = PanelReceipt.safeParse(payload)
  if (parsed.success) panelWindows.acknowledge(parsed.data.id, parsed.data.accepted)
})

ipcMain.handle('antumi:panel-window-open', (event, kind: unknown, commands: unknown) => {
  if (!fromMain(event.sender)) return false
  const parsedKind = parsePanelKind(kind)
  const parsedCommands = parsePanelCommands(commands)
  if (!parsedKind || !parsedCommands) return false
  panelWindows.open(parsedKind, parsedCommands)
  return true
})
ipcMain.handle('antumi:panel-window-focus', (event, kind: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = parsePanelKind(kind)
  if (parsed) panelWindows.focus(parsed)
})
ipcMain.handle('antumi:panel-window-close', (event, kind: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = parsePanelKind(kind)
  if (parsed) panelWindows.dismiss(parsed)
})
ipcMain.on('antumi:panel-window-command', (event, kind: unknown, command: unknown) => {
  if (!fromMain(event.sender)) return
  const parsedKind = parsePanelKind(kind)
  const parsedCommands = parsePanelCommands([command])
  const parsed = parsedCommands?.[0]
  if (parsedKind && parsed) panelWindows.send(parsedKind, parsed)
})
ipcMain.on('antumi:panel-window-dock', (event, payload: unknown) => {
  const kind = panelWindows.owns(event.sender)
  const parsed = parseDockPayload(payload)
  if (kind && parsed && parsed.docked === kind) {
    if (!mainWindow) createWindow()
    panelWindows.dock(kind, parsed)
  }
})
ipcMain.on('antumi:panel-window-hide', (event, payload: unknown) => {
  const kind = panelWindows.owns(event.sender)
  const parsed = parseHandoff(payload)
  if (kind && parsed) {
    // On Windows/Linux the last window closes the app, including any unclaimed file handoff.
    if (parsed.files && !mainWindow && process.platform !== 'darwin') createWindow()
    panelWindows.hide(kind, parsed)
  }
})
ipcMain.handle('antumi:panel-quote', (event, payload: unknown) => {
  if (!panelWindows.owns(event.sender)) return false
  const parsed = PanelQuote.safeParse(payload)
  if (!parsed.success) return false
  if (!mainWindow) createWindow()
  return panelWindows.deliver({ type: 'quote', ...parsed.data })
})
ipcMain.handle('antumi:panel-open-page', (event, payload: unknown) => {
  if (!panelWindows.owns(event.sender)) return false
  const parsed = PanelPage.safeParse(payload)
  if (!parsed.success) return false
  if (!mainWindow) createWindow()
  return panelWindows.deliver({ type: 'open-page', ...parsed.data })
})
ipcMain.handle('antumi:panel-browser-context', (event, payload: unknown) => {
  if (!panelWindows.owns(event.sender)) return false
  const parsed = PanelBrowserContext.safeParse(payload)
  if (!parsed.success) return false
  if (!mainWindow) createWindow()
  return panelWindows.deliver({ type: 'browser-context', ...parsed.data })
})
ipcMain.on('antumi:panel-shortcut', (event, payload: unknown) => {
  if (!panelWindows.owns(event.sender)) return
  const parsed = PanelShortcut.safeParse(payload)
  if (parsed.success) sendIfAlive(mainWindow, 'antumi:panel-shortcut', parsed.data)
})

ipcMain.handle('antumi:overview-window-open', (event) => {
  if (!ipcGuards.isMainWindow(event)) return false
  overviewWindow.open()
  return true
})
ipcMain.handle('antumi:overview-window-state', (event) => ipcGuards.isMainWindow(event) && overviewWindow.isOpen())
ipcMain.on('antumi:overview-window-close', (event) => {
  if (ipcGuards.isMainWindow(event)) overviewWindow.close()
})
ipcMain.on('antumi:overview-unseen', (event, unseen: unknown) => {
  const parsed = ConversationIds.safeParse(unseen)
  if (ipcGuards.isMainWindow(event) && parsed.success) overviewWindow.setUnseen(parsed.data)
})
ipcMain.on('antumi:overview-event', (event, told: unknown) => {
  if (!ipcGuards.isMainFrame(event) || !overviewWindow.owns(event.sender)) return
  const parsed = OverviewWindowEvent.safeParse(told)
  if (parsed.success) tellMainOfOverview(parsed.data)
})

// The version that runs, which a build may set apart from the source's package.json (a beta).
ipcMain.handle('antumi:app-version', () => app.getVersion())
ipcMain.handle('antumi:visualization-create', (event, document: unknown) => {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid visualization owner')
  return visualizationPages.create(event.sender.id, document)
})
ipcMain.handle('antumi:visualization-remove', (event, url: unknown) => {
  if (event.senderFrame === event.sender.mainFrame && typeof url === 'string') visualizationPages.remove(event.sender.id, url)
})
ipcMain.handle('antumi:agent-preview-create', async (event, named: unknown, reference: unknown) => {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid preview owner')
  const owner = event.sender.id
  const host = await backend.settled(named)
  if (!host) throw new Error('Not a host this app is on')
  return agentPreviewPages.create(owner, host, AgentPreviewRef.parse(reference))
})
ipcMain.handle('antumi:agent-preview-remove', (event, page: unknown) => {
  if (event.senderFrame === event.sender.mainFrame && typeof page === 'string') agentPreviewPages.remove(event.sender.id, page)
})
ipcMain.handle('antumi:plugin-page-create', (event, files: unknown) => {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid plugin page owner')
  return pluginPages.create(event.sender.id, PluginPageFiles.parse(files))
})
ipcMain.handle('antumi:plugin-page-remove', (event, url: unknown) => {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('Invalid plugin page owner')
  if (typeof url === 'string') pluginPages.remove(event.sender.id, url)
})

const validWallpaperSender = (event: Electron.IpcMainInvokeEvent) => ipcGuards.isAppWindow(event)
ipcMain.handle('antumi:wallpaper-get', (event) => validWallpaperSender(event) ? wallpaperStore.getState() : null)
ipcMain.handle('antumi:wallpaper-pick', async (event) => {
  if (!validWallpaperSender(event)) return { ok: false, reason: 'invalid-file' }
  const options: OpenDialogOptions = {
    title: uiText('Native.chooseBackgroundImage'),
    properties: ['openFile'],
    filters: [{ name: uiText('Native.images'), extensions: [...WALLPAPER_DIALOG_EXTENSIONS] }]
  }
  const window = BrowserWindow.fromWebContents(event.sender)
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return { ok: false, reason: 'canceled' }
  return wallpaperStore.setFromFile(result.filePaths[0])
})
ipcMain.handle('antumi:wallpaper-set-file', (event, localPath: unknown) => {
  if (!validWallpaperSender(event) || typeof localPath !== 'string') return { ok: false, reason: 'invalid-file' }
  return wallpaperStore.setFromFile(localPath)
})
ipcMain.handle('antumi:wallpaper-set-bytes', (event, bytes: unknown) => {
  if (!validWallpaperSender(event) || !(bytes instanceof Uint8Array)) return { ok: false, reason: 'invalid-file' }
  if (bytes.byteLength > MAX_WALLPAPER_BYTES) return { ok: false, reason: 'too-large' }
  return wallpaperStore.setFromBytes(bytes)
})
ipcMain.handle('antumi:wallpaper-clear', async (event) => {
  if (!validWallpaperSender(event)) return false
  return wallpaperStore.clear().then(() => true, () => false)
})

// Built-in voice input: audio capture happens in the main window while model downloads, encrypted
// API keys and local sherpa-onnx execution stay in main.
const validVoiceSender = (event: Electron.IpcMainInvokeEvent) => ipcGuards.isMainWindow(event)
ipcMain.handle('antumi:voice-install-state', (event, customModelDir: unknown) => {
  if (!validVoiceSender(event)) return null
  return voiceService.getInstallState(typeof customModelDir === 'string' ? customModelDir : null)
})
ipcMain.handle('antumi:voice-install-start', (event, payload: unknown, customModelDir: unknown) => {
  if (!validVoiceSender(event)) return null
  const parsed = VoiceDownloadRequest.safeParse(payload)
  if (!parsed.success) return null
  return voiceService.installLocal(parsed.data.source, typeof customModelDir === 'string' ? customModelDir : null)
})
ipcMain.handle('antumi:voice-install-cancel', (event) => {
  if (!validVoiceSender(event)) return
  voiceService.cancelInstall()
})
ipcMain.handle('antumi:voice-uninstall', (event) => {
  if (!validVoiceSender(event)) return null
  return voiceService.uninstallLocal()
})
ipcMain.handle('antumi:voice-pick-model-dir', async (event) => {
  if (!validVoiceSender(event)) return { ok: false, reason: 'canceled' }
  const options: OpenDialogOptions = {
    title: uiText('Native.chooseVoiceModelFolder'),
    properties: ['openDirectory']
  }
  const window = BrowserWindow.fromWebContents(event.sender)
  const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return { ok: false, reason: 'canceled' }
  return voiceService.validateCustomModel(result.filePaths[0])
})
ipcMain.handle('antumi:voice-secret-state', (event, preset: unknown) => {
  if (!validVoiceSender(event)) return null
  const parsed = VoiceApiPreset.safeParse(preset)
  if (!parsed.success) return null
  return voiceService.getSecretState(parsed.data)
})
ipcMain.handle('antumi:voice-save-api-key', (event, payload: unknown) => {
  if (!validVoiceSender(event)) return null
  const parsed = VoiceApiKeySaveRequest.safeParse(payload)
  if (!parsed.success) return null
  return voiceService.saveApiKey(parsed.data.preset, parsed.data.apiKey)
})
ipcMain.handle('antumi:voice-test-api', (event, payload: unknown) => {
  if (!validVoiceSender(event)) return { ok: false, code: 'canceled', message: 'Invalid sender' }
  const parsed = VoiceTestApiRequest.safeParse(payload)
  if (!parsed.success) return { ok: false, code: 'invalid-url', message: 'Invalid voice API parameters' }
  return voiceService.testApi(parsed.data)
})
ipcMain.handle('antumi:voice-api-quota', (event, payload: unknown) => {
  if (!validVoiceSender(event)) return { ok: false, code: 'network-error', message: 'Invalid sender' }
  const parsed = VoiceQuotaQueryRequest.safeParse(payload)
  if (!parsed.success) return { ok: false, code: 'invalid-url', message: 'Invalid voice quota parameters' }
  return voiceService.getApiQuota(parsed.data)
})
ipcMain.handle('antumi:voice-permission', (event) => {
  if (!validVoiceSender(event)) return { granted: false, status: 'denied' }
  return voiceService.ensureMicrophonePermission()
})
ipcMain.handle('antumi:voice-transcribe', (event, payload: unknown) => {
  if (!validVoiceSender(event)) return { ok: false, code: 'canceled', message: 'Invalid sender' }
  const parsed = VoiceTranscribeRequest.safeParse(payload)
  if (!parsed.success) return { ok: false, code: 'invalid-response', message: 'Invalid audio payload' }
  return voiceService.transcribe(parsed.data)
})
ipcMain.handle('antumi:voice-open-external', async (event, url: unknown) => {
  if (!validVoiceSender(event) || typeof url !== 'string' || !/^https:\/\//i.test(url)) return false
  await shell.openExternal(url)
  return true
})

// Reading replies aloud: main makes the sound, a piece at a time, and the window plays it.
ipcMain.handle('antumi:read-aloud-install-state', (event, model: unknown) => {
  const parsed = ReadAloudLocalModel.safeParse(model)
  return validVoiceSender(event) && parsed.success ? readAloudService.getInstallState(parsed.data) : null
})
ipcMain.handle('antumi:read-aloud-install-start', (event, payload: unknown) => {
  const parsed = ReadAloudInstallRequest.safeParse(payload)
  return validVoiceSender(event) && parsed.success ? readAloudService.install(parsed.data.model, parsed.data.source) : null
})
ipcMain.handle('antumi:read-aloud-install-cancel', async (event, model: unknown) => {
  const parsed = ReadAloudLocalModel.safeParse(model)
  if (validVoiceSender(event) && parsed.success) await readAloudService.cancelInstall(parsed.data)
})
ipcMain.handle('antumi:read-aloud-uninstall', (event, model: unknown) => {
  const parsed = ReadAloudLocalModel.safeParse(model)
  return validVoiceSender(event) && parsed.success ? readAloudService.uninstall(parsed.data) : null
})
ipcMain.handle('antumi:read-aloud-secret-state', (event, preset: unknown) => {
  const parsed = ReadAloudPreset.safeParse(preset)
  return validVoiceSender(event) && parsed.success ? readAloudService.getSecretState(parsed.data) : null
})
ipcMain.handle('antumi:read-aloud-save-key', (event, payload: unknown) => {
  const parsed = ReadAloudKeySaveRequest.safeParse(payload)
  return validVoiceSender(event) && parsed.success ? readAloudService.saveApiKey(parsed.data.preset, parsed.data.apiKey) : null
})
ipcMain.handle('antumi:read-aloud-speak', (event, payload: unknown) => {
  const parsed = ReadAloudRequest.safeParse(payload)
  return validVoiceSender(event) && parsed.success ? readAloudService.speak(parsed.data) : null
})
ipcMain.handle('antumi:read-aloud-stop', (event) => {
  if (validVoiceSender(event)) readAloudService.stop()
})

// Opens the app the user checks in in, by the link its descriptor names (Windows only): the page never gives a link.
// An empty scheme link only starts the client in the background or opens a web page, so the executable registered
// for that scheme is launched directly first.
ipcMain.handle('antumi:open-checkin-app', async (event, agent: unknown) => {
  const url = typeof agent === 'string' && isAgentKind(agent) ? agentDescriptor(agent).nativeCheckin?.appUrl : undefined
  if (!validVoiceSender(event) || process.platform !== 'win32' || !url) return false
  return await openRegisteredApp(url, { openExternal: (target) => shell.openExternal(target) })
})

// The hosts there are, on or off, each with how it fares, and changing them: main tells of every change
// by hosts-changed. A window names one in all it asks of it.
ipcMain.handle('antumi:hosts', () => backend.hosts())
ipcMain.handle('antumi:host-places', () => backend.places())
const changeHosts = <T>(channel: string, schema: z.ZodType<T>, change: (request: T) => Promise<HostChange>) =>
  ipcMain.handle(channel, (event, request: unknown): Promise<HostChange> | HostChange => {
    const parsed = schema.safeParse(request)
    return parsed.success && ipcGuards.isMainWindow(event) ? change(parsed.data) : 'failed'
  })
changeHosts('antumi:host-on', HostSwitch, ({ host, on }) => backend.setOn(host, on))
changeHosts('antumi:server-add', NewServer, (server) => backend.addServer(server))
changeHosts('antumi:server-edit', ServerEdit, (edit) => backend.editServer(edit))
changeHosts('antumi:server-remove', HostKey, (host) => backend.removeServer(host))
ipcMain.handle('antumi:ssh-startup', () => backend.sessions.sshStartups())
// Not restored while an update stops core to replace its files.
ipcMain.handle('antumi:core-endpoint', (_event, host: unknown) => hostCalls.coreEndpoint(host, updater?.current().status !== 'installing'))
// Whether a host's files are reached here, asked each time a folder is picked.
ipcMain.handle('antumi:backend-access', (_event, host: unknown) => hostCalls.access(host))
ipcMain.handle('antumi:put-dropped', (event, host: unknown, local: unknown) => ipcGuards.isAppWindow(event) ? hostCalls.putDropped(host, local) : { error: 'invalid-sender' })
ipcMain.handle('antumi:web-files-put', (event, host: unknown) => ipcGuards.isMainWindow(event) ? hostCalls.putWebFiles(host, interfaceFolder()) : null)
// Synchronous, as a drop's handler is.
ipcMain.on('antumi:backend-path', (event, host: unknown, path: unknown) => {
  event.returnValue = hostCalls.backendPath(host, path)
})

// Something of this machine picked for a host's core, by its name there; said so where it has none.
async function pickFor(sender: WebContents, host: unknown, options: OpenDialogOptions): Promise<string | null> {
  const window = BrowserWindow.fromWebContents(sender)
  const picked = await hostCalls.pick(host, async () => {
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
    return result.canceled ? undefined : result.filePaths[0]
  })
  if (!picked) return null
  if ('path' in picked) return picked.path
  const warning = { type: 'warning' as const, message: picked.unreachable, detail: picked.local }
  if (window && !window.isDestroyed()) dialog.showMessageBoxSync(window, warning)
  else dialog.showMessageBoxSync(warning)
  return null
}

// Drives prefers-color-scheme in every window and the native chrome with it.
ipcMain.handle('antumi:set-theme', (_event, theme: unknown) => {
  if (theme === 'system' || theme === 'light' || theme === 'dark') {
    nativeTheme.themeSource = theme
  }
})

ipcMain.handle('antumi:set-language', async (event, language: unknown) => {
  if (event.sender !== mainWindow?.webContents && !requestPopup.owns(event.sender)) return
  if (typeof language !== 'string' || !hasNativeText(language) || language === uiLanguage) return
  await loadNativeText(language)
  uiLanguage = language
  refreshTrayMenu()
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(uiLanguage, process.platform)))
})

// Chrome's words for a page that asks before it is left, over the window the user is in. Modal and
// synchronous: Electron needs the answer before the page's leaving goes on or is called off.
function confirmLeavePage(): boolean {
  const window = BrowserWindow.getFocusedWindow() ?? mainWindow
  const options = {
    type: 'question' as const,
    buttons: [uiText('Native.leave'), uiText('Native.stay')],
    defaultId: 1,
    cancelId: 1,
    message: uiText('Native.leaveSite'),
    detail: uiText('Native.changesMayNotBeSaved')
  }
  return (window && !window.isDestroyed() ? dialog.showMessageBoxSync(window, options) : dialog.showMessageBoxSync(options)) === 0
}

const TAB_PERMISSION_QUESTIONS = {
  media: 'Native.permissionMedia',
  geolocation: 'Native.permissionLocation',
  notifications: 'Native.permissionNotifications',
  openExternal: 'Native.permissionOpenApp',
  'clipboard-read': 'Native.permissionClipboard',
  fileSystem: 'Native.permissionFiles',
  'local-network': 'Native.permissionNetwork',
  'local-network-access': 'Native.permissionNetwork',
  'loopback-network': 'Native.permissionNetwork',
  'storage-access': 'Native.permissionCookies',
  'top-level-storage-access': 'Native.permissionCookies'
} as const satisfies Record<AskedPermission, NativeKey>

const MEDIA_QUESTIONS = { video: 'Native.permissionCamera', audio: 'Native.permissionMicrophone' } as const satisfies Record<string, NativeKey>

// Chrome's question for a page in a tab the user opened, over the window it is in.
async function askTabPermission(contents: WebContents, { origin, permission, detail }: TabPermissionRequest): Promise<boolean> {
  const window = BrowserWindow.fromWebContents(contents) ?? mainWindow
  const options = {
    type: 'question' as const,
    buttons: [uiText('Native.allow'), uiText('Native.block')],
    defaultId: 1,
    cancelId: 1,
    message: uiText(permission === 'media' && (detail === 'video' || detail === 'audio') ? MEDIA_QUESTIONS[detail] : TAB_PERMISSION_QUESTIONS[permission], { site: origin }),
    // What a page wants of the devices is in the question.
    ...(detail && permission !== 'media' ? { detail } : {})
  }
  const { response } = window && !window.isDestroyed() ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return response === 0
}

// Whether to open here a file of another machine's: one that came down in a tab of its, at its asking, or
// one the user opens from it that may run.
async function confirmOpenFrom(host: HostKey, path: string, message: 'Native.openDownloadFrom' | 'Native.openCopyFrom', detail: 'Native.openDownloadRisk' | 'Native.openCopyRisk'): Promise<boolean> {
  const window = BrowserWindow.getFocusedWindow() ?? mainWindow
  // Marks that turn text around would show another extension than the file has.
  const file = basename(path).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
  const options = {
    type: 'warning' as const,
    buttons: [uiText('Native.openDownload'), uiText('Native.cancel')],
    defaultId: 1,
    cancelId: 1,
    message: uiText(message, { file, host: await hostTitle(host) }),
    detail: uiText(detail)
  }
  const { response } = window && !window.isDestroyed() ? await dialog.showMessageBox(window, options) : await dialog.showMessageBox(options)
  return response === 0
}

// What a host goes by in main's own words: the user's name for it, else the place it is at.
async function hostTitle(host: HostKey): Promise<string> {
  return (await backend.hosts()).find((each) => each.key === host)?.name ?? host.replace(/^(wsl|ssh):/, '')
}

ipcMain.handle('antumi:pick-plugin', (event, host: unknown, kind: unknown) => {
  if (!ipcGuards.isMainWindow(event) || (kind !== 'directory' && kind !== 'zip')) return null
  return pickFor(event.sender, host, kind === 'directory'
    ? { title: uiText('Native.choosePluginDirectory'), properties: ['openDirectory'] }
    : { title: uiText('Native.choosePluginZip'), properties: ['openFile'], filters: [{ name: uiText('Native.pluginZip'), extensions: ['zip'] }] })
})

ipcMain.handle('antumi:pick-pet', (event, host: unknown, kind: unknown) => {
  if (!ipcGuards.isMainWindow(event) || (kind !== 'directory' && kind !== 'zip')) return null
  return pickFor(event.sender, host, kind === 'directory'
    ? { title: uiText('Native.choosePetFolder'), properties: ['openDirectory'] }
    : { title: uiText('Native.choosePetZip'), properties: ['openFile'], filters: [{ name: uiText('Native.petZip'), extensions: ['zip'] }] })
})

ipcMain.handle('antumi:pick-folder', async (event, host: unknown, start: unknown, title: unknown) => {
  if (!ipcGuards.isAppWindow(event)) return null
  return pickFor(event.sender, host, {
    title: typeof title === 'string' && title ? title : uiText('Native.chooseRepository'),
    properties: ['openDirectory'],
    defaultPath: await hostCalls.folderStart(host, start)
  })
})

registerBookmarkIpc(uiText, ipcGuards.isAppWindow)

// The request card and the pet show plans too, whose file links reveal: showing never runs a file.
ipcMain.handle('antumi:reveal-file', (event, host: unknown, candidates: unknown) => ipcGuards.isMainFrame(event) ? hostCalls.revealFile(host, candidates) : null)
ipcMain.handle('antumi:open-file', (event, host: unknown, path: unknown) => ipcGuards.isAppWindow(event) ? hostCalls.openFile(host, path) : 'invalid-sender')

// Moves a core-verified native agent rule file to the local OS Recycle Bin / Trash on explicit user
// request from Settings -> Coding Rules. Refuses subframes, remote/WSL backends, and arbitrary paths.
ipcMain.handle('antumi:trash-native-rule-file', (event, host: unknown, payload: unknown) => {
  if (!fromMain(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    return { ok: false, reason: 'invalid-sender' }
  }
  return hostCalls.trashNativeRuleFile(host, payload)
})

// The editors and terminals installed here, looked for once a run: apps come and go rarely, and a
// new one shows after a restart.
let apps: Promise<InstalledApp[]> | null = null
const exists = (path: string) => stat(path).then(() => true, () => false)
const foundApps = () => (apps ??= installedApps(process.platform, homedir(), exists))

const hostCalls = new HostCalls(backend, { text: uiText, shell, home: homedir(), temp: app.getPath('temp'), apps: foundApps, openWith, confirmOpen: (file, host) => confirmOpenFrom(host, file, 'Native.openCopyFrom', 'Native.openCopyRisk') })

// Each with its own icon, read from the app itself, so nothing of a brand is bundled here. As the
// Finder shows it: getFileIcon goes by the extension on macOS, so every .app gets the same one.
ipcMain.handle('antumi:open-with-apps', async (_event, host: unknown) => Promise.all((await hostCalls.openWithApps(host)).map(async ({ path, ...entry }) => {
  const icon = await nativeImage.createThumbnailFromPath(path, { width: 64, height: 64 }).then((image) => image.toDataURL(), () => null)
  return { ...entry, icon }
})))
ipcMain.handle('antumi:open-with', (event, host: unknown, path: unknown, id: unknown) => ipcGuards.isAppWindow(event) ? hostCalls.openWith(host, path, id) : 'invalid-sender')

// A system notification from the renderer, which decides what is worth one and names the host it is
// of; clicking it brings the window up and tells the renderer where to go. Main only relays: what is
// said is the renderer's, so an older or newer renderer changes nothing here.
ipcMain.handle('antumi:notify', (event, host: unknown, said: unknown) => {
  if (event.sender !== mainWindow?.webContents || !Notification.isSupported()) return false
  const notice = readNotice(host, said, (named) => backend.connected(named))
  if (!notice) return false
  const { title, body, click } = notice
  const notification = new Notification({ title, body })
  notification.on('click', () => revealMainWindow(click))
  notification.show()
  return true
})

// How many things wait on the user, on the dock icon (macOS) or launcher (Linux). Windows shows
// no count without an overlay icon, which this does not draw.
ipcMain.handle('antumi:set-badge', (event, count: unknown) => {
  if (ipcGuards.isMainWindow(event) && typeof count === 'number' && Number.isInteger(count) && count >= 0) app.setBadgeCount(count)
})

// The card of waiting requests (request-popup.ts). Only the main window asks for it or puts it
// away, and only the card says how it is laid out or where a click on it leads.
ipcMain.handle('antumi:request-popup-default-mode', () => {
  return defaultIslandMode(islandDisplay(screen.getAllDisplays(), screen.getPrimaryDisplay()), process.platform)
})
ipcMain.handle('antumi:request-popup', (event, wanted: unknown) => {
  if (event.sender !== mainWindow?.webContents || typeof wanted !== 'boolean') return
  // Not over the overview's own window, which shows what waits as well.
  requestPopup.want(wanted && !overviewWindow.isFocused())
})
ipcMain.handle('antumi:request-popup-mode', (event, mode: unknown) => {
  if (event.sender !== mainWindow?.webContents || (mode !== 'requests' && mode !== 'always')) return
  requestPopup.setMode(mode)
})
const PopupAttention = z.array(z.string()).max(10_000)
ipcMain.on('antumi:request-popup-attention', (event, unseen: unknown) => {
  const parsed = PopupAttention.safeParse(unseen)
  if (event.sender !== mainWindow?.webContents || !parsed.success) return
  requestPopup.setAttention(parsed.data)
})
const PopupLayout = z.object({ visible: z.boolean(), height: z.number().finite().min(0).max(10_000) })
ipcMain.on('antumi:request-popup-layout', (event, layout: unknown) => {
  const parsed = PopupLayout.safeParse(layout)
  if (!requestPopup.owns(event.sender) || !parsed.success) return
  requestPopup.layout(parsed.data.visible, parsed.data.height)
})
ipcMain.on('antumi:request-popup-interactive', (event, interactive: unknown) => {
  if (!requestPopup.owns(event.sender) || typeof interactive !== 'boolean') return
  requestPopup.setInteractive(interactive)
})
ipcMain.on('antumi:request-popup-composing', (event, composing: unknown) => {
  if (!requestPopup.owns(event.sender) || typeof composing !== 'boolean') return
  requestPopup.setComposing(composing)
})
// The target goes to the main window as a notification's would, which checks it the same way.
ipcMain.handle('antumi:request-popup-open', (event, named: unknown, target: unknown) => {
  if (!requestPopup.owns(event.sender)) return
  requestPopup.want(false)
  const host = backend.connected(named)
  revealMainWindow(host ? { host, target } : undefined)
})

ipcMain.on('antumi:desktop-pet-supported', (event) => {
  event.returnValue = supportsDesktopPetPlatform(process.platform, process.env)
})
ipcMain.handle('antumi:desktop-pet-sync', (event, config: unknown) => {
  const parsed = PetWindowConfig.safeParse(config)
  if (!parsed.success) return
  if (fromMain(event.sender)) {
    desktopPet.syncConfig(parsed.data)
    return
  }
  // On macOS the desktop pet may outlive a closed main window; allow it to switch itself off or back to in-app.
  if (desktopPet.owns(event.sender) && parsed.data.mode !== 'desktop') {
    desktopPet.syncConfig(parsed.data)
    if (parsed.data.mode === 'in-app' && (!mainWindow || mainWindow.isDestroyed())) {
      revealMainWindow()
    }
  }
})
ipcMain.on('antumi:desktop-pet-attention', (event, unseen: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = PopupAttention.safeParse(unseen)
  if (parsed.success) desktopPet.setAttention(parsed.data)
})
ipcMain.on('antumi:desktop-pet-viewing', (event, viewing: unknown) => {
  if (!fromMain(event.sender)) return
  const parsed = PopupAttention.safeParse(viewing)
  if (parsed.success) desktopPet.setViewing(parsed.data)
})
ipcMain.handle('antumi:desktop-pet-reset-position', (event) => {
  if (fromMain(event.sender) || desktopPet.owns(event.sender)) desktopPet.resetPosition()
})
ipcMain.on('antumi:desktop-pet-overlay', (event, overlay: unknown) => {
  if (!desktopPet.owns(event.sender)) return
  const parsed = PetOverlayRequest.safeParse(overlay)
  if (parsed.success) desktopPet.setOverlay(parsed.data)
})
ipcMain.on('antumi:desktop-pet-interactive', (event, interactive: unknown) => {
  if (desktopPet.owns(event.sender) && typeof interactive === 'boolean') desktopPet.setInteractive(interactive)
})
ipcMain.on('antumi:desktop-pet-drag', (event, drag: unknown) => {
  if (!desktopPet.owns(event.sender)) return
  const parsed = PetDragEvent.safeParse(drag)
  if (parsed.success) desktopPet.handleDrag(parsed.data)
})
ipcMain.handle('antumi:desktop-pet-mini', (event, edge: unknown) => {
  if (!fromMain(event.sender) && !desktopPet.owns(event.sender)) return
  const parsed = PetEdge.nullable().safeParse(edge)
  if (parsed.success) desktopPet.setMiniEdge(parsed.data)
})
ipcMain.handle('antumi:desktop-pet-action', (event, action: unknown) => {
  if (!desktopPet.owns(event.sender)) return
  const parsed = DesktopPetAction.safeParse(action)
  if (!parsed.success || appQuitting) return
  revealMainWindow()
  const win = mainWindow
  if (!win || parsed.data.kind === 'reveal') return
  const deliver = () => { sendIfAlive(win, 'antumi:desktop-pet-action', parsed.data) }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', deliver)
  else deliver()
})

// Newer Antumi releases on GitHub. Only a packaged app looks, unless ANTUMI_UPDATE_API points it at
// a stand-in for GitHub's API (to try an update by hand). On macOS the app replaces its own bundle;
// elsewhere the user downloads the installer.
// An update is of this machine's app and backend alone: hosts elsewhere run on, and are connected to
// again by the new version.
const updateApi = process.env.ANTUMI_UPDATE_API
const updater = app.isPackaged || updateApi ? new AppUpdater({
  current: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  linuxPackage: process.env.APPIMAGE ? 'AppImage' : 'deb',
  api: updateApi ?? 'https://api.github.com',
  preferencesFile: join(app.getPath('userData'), 'update.json'),
  downloads: join(app.getPath('userData'), 'updates'),
  // Chromium's network stack, so the system proxy applies as in the browser.
  fetch: (url, init) => net.fetch(url, init),
  installBlocked: async () => {
    if (!app.isPackaged) return 'not-packaged'
    if (process.platform === 'darwin') return swapBlocked(bundleOf(app.getPath('exe')))
    // Only an app the NSIS installer put there can be updated by running the next one.
    if (process.platform === 'win32') return (await exists(join(dirname(app.getPath('exe')), 'Uninstall Antumi.exe'))) ? null : 'not-installed'
    if (process.platform === 'linux') return appImageBlocked(process.env.APPIMAGE)
    return 'unsupported'
  },
  install: async (installer, version, confirmed) => {
    if (process.platform === 'win32') return installOnWindows(installer, confirmed)
    if (process.platform === 'linux') return installAppImage(installer)
    const bundle = bundleOf(app.getPath('exe'))
    if (!bundle) throw new Error('not-a-bundle')
    // Named before staging, so the user is asked before the new version is copied out.
    if (!confirmed) {
      const blockers = await installBlockers()
      if (blockers?.length) throw new InstallBlocked(blockers)
    }
    await removeUpdateLeftovers('install')
    const staged = await stageFromDmg(installer, bundle, version)
    const restore = await backendHereToRestore()
    await replaceMacBundle({
      stop: () => stopBackendForInstall(confirmed),
      restore,
      replaceBundle: () => swapInto(bundle, staged)
    })
    try {
      await relaunchBundle(bundle)
    } catch (error) {
      // The old bundle is already renamed: better a relaunch with the wrong attribution than none.
      console.error('[antumi] could not relaunch through LaunchServices', error)
      app.relaunch()
    }
    app.quit()
  },
  publish: (state) => { sendIfAlive(mainWindow, 'antumi:update', state) }
}) : null

// What brings this machine's backend back after an install that did not happen. One that is switched
// off and was not running stays so.
async function backendHereToRestore(): Promise<() => Promise<void>> {
  const wanted = backend.isOn('local') || await runningCore() !== null
  return async () => { if (wanted) await ensureBackend(localCoreReady) }
}

// Windows will not overwrite an exe that runs, and daemon and core run as Antumi.exe from the
// install folder, so both must exit before the installer starts.
// The installer then runs silently into the same folder (--updated keeps it an update) and starts
// the new version when done (--force-run).
async function installOnWindows(installer: string, confirmed?: readonly string[]): Promise<void> {
  const restore = await backendHereToRestore()
  const stop = await stopBackendForInstall(confirmed)
  if (!stop.stopped) {
    if (stop.blockers) throw new InstallBlocked(stop.blockers)
    // Part of it may have gone before the rest would not: bring back what is missing.
    void restore()
    throw new Error(stop.process === 'core' ? 'core-unresponsive' : 'daemon-unresponsive')
  }
  const child = spawn(installer, ['/S', '--updated', '--force-run'], { detached: true, stdio: 'ignore', windowsHide: true })
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
  } catch (error) {
    // Nothing replaced the app: bring back what was stopped for it.
    void restore()
    throw error
  }
  child.unref()
  app.quit()
}

// The executable this runs from lives in the AppImage's mount, gone once it quits: the relaunch
// goes through the AppImage, by then the new version. Daemon and core outlive the app, as on macOS.
async function installAppImage(installer: string): Promise<void> {
  const appImage = process.env.APPIMAGE
  if (!appImage) throw new Error('not-appimage')
  await replaceAppImage(appImage, installer)
  app.relaunch({ execPath: appImage, args: process.argv.slice(1) })
  app.quit()
}

async function removeUpdateLeftovers(phase: 'launch' | 'install'): Promise<void> {
  const bundle = process.platform === 'darwin' && app.isPackaged ? bundleOf(app.getPath('exe')) : null
  if (!bundle) return
  for (const path of await leftovers(bundle, phase)) await shell.trashItem(path).catch(() => {})
}

ipcMain.handle('antumi:update-state', () => updater?.current() ?? null)
ipcMain.handle('antumi:update-check', (event) => ipcGuards.isMainWindow(event) ? updater?.check() : undefined)
ipcMain.handle('antumi:update-install', (event, confirmed: unknown) => {
  if (!ipcGuards.isMainWindow(event)) return
  const ids = z.array(z.string().min(1)).nonempty().optional().safeParse(confirmed)
  // The state it leaves, so the window that asked can offer to stop what blocked it.
  if (ids.success) return updater?.install(ids.data).then(() => updater.current())
})
ipcMain.handle('antumi:update-skip', (event, version: unknown) => ipcGuards.isMainWindow(event) ? updater?.skip(typeof version === 'string' ? version : null) : undefined)
ipcMain.handle('antumi:update-automatic', (event, automatic: unknown) => {
  if (!ipcGuards.isMainWindow(event) || typeof automatic !== 'boolean') return
  return updater?.setAutomatic(automatic)
})
ipcMain.handle('antumi:update-prerelease', (event, prerelease: unknown) => ipcGuards.isMainWindow(event) ? updater?.setPrerelease(prerelease === true) : undefined)

// One reading at a time, so the last told is the latest; asking while one waits its turn adds none.
let daemonBuildsRead = Promise.resolve()
let daemonBuildsAsked = false
function publishDaemonBuilds(): void {
  if (daemonBuildsAsked) return
  daemonBuildsAsked = true
  daemonBuildsRead = daemonBuildsRead.then(async () => {
    daemonBuildsAsked = false
    const builds = await backend.daemonBuilds()
    sendIfAlive(mainWindow, 'antumi:daemon-builds', builds)
  }).catch((error: unknown) => console.error('[antumi] leftover daemon state was not read', error))
}

ipcMain.handle('antumi:daemon-builds', () => backend.daemonBuilds())
ipcMain.handle('antumi:replace-stale-daemon', async (event, host: unknown, confirmed: unknown) => {
  if (event.sender !== mainWindow?.webContents) return
  const named = HostKey.safeParse(host)
  const ids = z.array(z.string().min(1)).nonempty().optional().safeParse(confirmed)
  if (!named.success || !ids.success) return
  const stop = await backend.replaceStaleDaemon(named.data, ids.data)
  publishDaemonBuilds()
  return stop ?? undefined
})

// How often a daemon an update left running, busy at launch, is asked again whether it can go,
// and a daemon that is gone is started again.
const OLD_DAEMON_CHECK_MS = 5 * 60_000

// Packaged, a second launch would race the first for daemon and core; hand it to the open window.
const primary = !app.isPackaged || app.requestSingleInstanceLock()
if (!primary) {
  app.quit()
}
// A conversation linked to from another app: macOS tells of the link, before the app is ready when the
// link started it; elsewhere it is an argument of the launch.
const conversationLinks = new ConversationLinks()
function followConversationLink(args: readonly string[]): void {
  if (!conversationLinks.receive(args) || !mainWindowInitialized) return
  const win = bringMainWindowUp()
  // One still loading asks for it by itself.
  sendIfAlive(win, 'antumi:conversation-linked')
}
app.on('open-url', (event, url) => {
  event.preventDefault()
  followConversationLink([url])
})
if (primary && process.platform !== 'darwin') conversationLinks.receive(process.argv)
app.on('second-instance', (_event, argv) => {
  if (mainWindowInitialized && !appQuitting) revealMainWindow()
  followConversationLink(argv)
})
ipcMain.handle('antumi:take-linked-conversation', (event) => fromMain(event.sender) ? conversationLinks.take() : null)

void app.whenReady().then(async () => {
  if (!primary) return
  protocol.handle(PREVIEW_SCHEME, (request) => servePreview(request, backend))
  protocol.handle(AGENT_PREVIEW_SCHEME, (request) => agentPreviewPages.serve(request, async ({ host, conversationId, path }, resource, origin) => {
    const endpoint = backend.connected(host) && await backend.sessions.endpoint(host)
    if (!endpoint) return new Response('not found', { status: 404 })
    const rpc = await connectRpc(coreUrl(endpoint))
    try {
      const file = await rpc.call('previews.read', { conversationId, path, resource })
      return file ? previewResponse(resource, Buffer.from(file.data, 'base64'), origin) : new Response('not found', { status: 404 })
    } finally {
      rpc.close()
    }
  }))
  protocol.handle(VISUALIZATION_SCHEME, (request) => visualizationPages.serve(request))
  protocol.handle(PLUGIN_PAGE_SCHEME, (request) => pluginPages.serve(request))
  protocol.handle(WALLPAPER_SCHEME, (request) => wallpaperStore.serve(request))
  // Only the main window's top-level frame may acquire audio-only microphone access; subframes
  // (agent previews, visualizations, plugins) and secondary windows never receive media permission.
  session.defaultSession.setPermissionCheckHandler((webContents, permission, _origin, details) => {
    const isMain = webContents !== null && fromMain(webContents)
    const isTopFrame = details?.isMainFrame !== false
    if (permission === 'media') {
      return isMainVoicePermissionAllowed({
        permission,
        isMainWindow: isMain,
        isMainFrame: isTopFrame,
        mediaTypes: details?.mediaType ? [details.mediaType] : undefined
      })
    }
    return isTopFrame && (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write')
  })
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const isMain = fromMain(webContents)
    const isTopFrame = details.isMainFrame !== false
    if (permission === 'media') {
      callback(isMainVoicePermissionAllowed({
        permission,
        isMainWindow: isMain,
        isMainFrame: isTopFrame,
        mediaTypes: 'mediaTypes' in details && Array.isArray(details.mediaTypes) ? details.mediaTypes : undefined
      }))
      return
    }
    callback(isTopFrame && (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write' || permission === 'fullscreen'))
  })
  // Windows names a notification's sender by this id, the installer's shortcut carries the same.
  if (process.platform === 'win32') app.setAppUserModelId('dev.antumi.desktop')
  uiLanguage = offeredLanguage(app.getPreferredSystemLanguages()[0])
  Menu.setApplicationMenu(Menu.buildFromTemplate(applicationMenu(uiLanguage, process.platform)))
  // Apply a previously verified download before opening a window or starting the backend.
  if (await updater?.start()) return
  closeBehavior = await readCloseBehavior(closeBehaviorFile)
  if (appQuitting) return
  // Start launching daemon and core alongside tray/window creation once pending updates are cleared.
  void backend.start().catch((error: unknown) => console.error('[antumi] the hosts were not started', error))
  createSystemTray()
  mainWindowInitialized = true
  createWindow()
  void removeUpdateLeftovers('launch')
  // Beside the backends: each core is let in as it comes up.
  void (async () => {
    const partitions = await BrowserPartitions.load(join(app.getPath('userData'), 'browser-partitions.json'), await backend.browserOwner())
    browserHost = await startBrowserHost(slot, antumiPaths().browserHostFile, partitions, confirmLeavePage, (file, host) => confirmOpenFrom(host, file, 'Native.openDownloadFrom', 'Native.openDownloadRisk'), (key) => uiText(key), askTabPermission)
    backend.useBrowser(browserHost)
  })().catch((error: unknown) => console.error('[antumi] the browser host did not start', error))
  // Left by a version that watched the backend it had switched away from.
  void rm(join(app.getPath('userData'), 'watched-backend.json'), { force: true }).catch(() => {})
  // A failed check is only logged: the next tick tries again.
  setInterval(
    () => {
      if (updater?.current().status !== 'installing') {
        void backend.replaceOldDaemon().then(publishDaemonBuilds)
      }
    },
    OLD_DAEMON_CHECK_MS
  ).unref()
  app.on('activate', () => {
    if (!mainWindowInitialized || appQuitting) return
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow()
      return
    }
    const win = bringMainWindowUp()
    if (!win || win.isFocused()) return
    // macOS can give a floating panel focus while switching Spaces. Wait for the
    // transition, and leave focus alone if the user has switched to another app.
    setTimeout(() => {
      if (appQuitting || mainWindow !== win) return
      const focused = BrowserWindow.getFocusedWindow()
      if (focused && (requestPopup.owns(focused.webContents) || desktopPet.owns(focused.webContents))) win.focus()
    }, 500).unref()
  })
})

// The tabs go with the app, and the host file with them, so core sees the browser as closed
// rather than finding a port nothing answers on.
let shuttingDown = false
app.on('before-quit', (event) => {
  appQuitting = true
  desktopPet.destroy()
  closeController.cancelPrompt()
  // Preferences live in localStorage, which Chromium writes to disk a little later; an update's
  // relaunch could otherwise start on the choice made just before it.
  session.defaultSession.flushStorageData()
  panelWindows.beginQuit()
  voiceService.dispose()
  readAloudService.dispose()
  updater?.stop()
  backend.stop()
  if (shuttingDown) return
  const ending = [browserHost?.shutdown(), backend.endConnections()].filter((each) => each != null)
  if (ending.length === 0) return
  event.preventDefault()
  shuttingDown = true
  // A host nothing had joined shuts down before this event is over, and Electron would then drop the
  // second quit along with the one refused here.
  void Promise.allSettled(ending).finally(() => setImmediate(() => app.quit()))
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  tray?.destroy()
  tray = null
})
