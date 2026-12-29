import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { app, BrowserWindow, clipboard, Menu, net, screen, session, shell, WebContentsView, type BrowserWindowConstructorOptions, type DownloadItem, type Event, type HandlerDetails, type Session, type WebContents, type WindowOpenHandlerResponse } from 'electron'
import { chromium } from 'playwright-core'
import { BROWSER_HOST_PROTOCOL_VERSION, writePrivateJson, type BrowserHostEvent, type BrowserHostResult } from '@antumi/protocol/node'
import { BROWSER_VIEWPORT, isAllowedBrowserUrl, isAllowedNavigationUrl, normalizeBrowserUrl, type BrowserNavigateTo, type BrowserStatus, type BrowserViewport } from '@antumi/protocol'
import type { HostKey } from '../../shared/backend-location'
import * as actions from './actions'
import { withinDeadline } from './action-deadline'
import { HostError } from './host-error'
import { HostGate, type TabReach } from './host-gate'
import { isPageAddress, refusedFromElsewhere } from './own-network'
import { startHostServer, type HostServer } from './host-server'
import { startTabProxy } from './tab-cdp-proxy'
import { askingInUserTabs, guardTabPermissions, type TabPermissionAsk } from './tab-permissions'
import { TabRegistry, type Tab } from './tabs'
import { chromeUserAgent, mobileClientHints, mobileRequestHeaders, mobileUserAgent, nextSiteUserAgent, siteUserAgent, type SiteUserAgent, type SiteUserAgents } from './user-agent'
import { applyViewport, applyViewportScale, deviceOf } from './viewport'
import type { WindowSlot } from './window-slot'
import { bindBrowserShortcuts } from './browser-shortcuts'
import { browserContextMenuTemplate, type BrowserContextMenuLabels } from './browser-context-menu'
import { BrowserCapture } from './browser-capture'
import { BrowserDownloads } from './browser-downloads'
import { PLUGIN_PARTITION, pluginPartition, type BrowserEntry, type BrowserMachine } from './browser-machine'
import type { BrowserPartitions } from './browser-partitions'
import { UserInputs } from './user-input'
import { pluginSessionRequest } from './plugin-session-request'
import { opensAsWindow, popupTitle, popupWindowOptions, POPUPS_PER_TAB } from './popup-window'

// Longer than the gate's wait, so a navigation held for the user is not a timeout.
const NAVIGATION_TIMEOUT_MS = 35_000
// Bounds teardown when a wedged page or peer ignores close, so app quit is never held up.
const CLOSE_TIMEOUT_MS = 4_000
const REFUSED_ADDRESS = '其他电脑上的插件不能打开这台电脑或本地网络的地址'
// For the agent, in Chromium's place; the interface has its own words for the reason (labels.ts).
const REFUSED_SCHEME = 'a tab of another computer opens only web pages (http, https), not files or pages of this computer'
const READY: BrowserStatus = { state: 'ready', running: true }

function finishWithin(work: Promise<unknown>, ms: number): Promise<void> {
  if (ms <= 0) {
    void work.catch(() => {})
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    timer.unref?.()
    work.then(
      () => { clearTimeout(timer); resolve() },
      () => { clearTimeout(timer); resolve() }
    )
  })
}

type Navigation = BrowserHostResult<'navigate'>

// Requests that may need another name: Google's, and what its sign-in loads from elsewhere.
const GOOGLE_REQUESTS = ['*://google.com/*', '*://*.google.com/*', '*://accounts.youtube.com/*', '*://*.gstatic.com/*', '*://*.googleusercontent.com/*']

// A session's names for itself, one a siteUserAgent. A tab's pages take theirs through
// followSiteUserAgent; requests to Google say Chrome here, and every request from a tab on Google's
// sign-in says Android, so a page never contradicts itself. Set up once a session: Electron keeps
// one header listener per session.
const sessionAgents = new WeakMap<Session, SiteUserAgents>()
function siteUserAgents(target: Session): SiteUserAgents {
  const known = sessionAgents.get(target)
  if (known) return known
  const own = target.getUserAgent()
  const agents = { own, chrome: chromeUserAgent(own, process.versions.chrome), android: mobileUserAgent(process.versions.chrome, true) }
  sessionAgents.set(target, agents)
  const hints = mobileClientHints(process.versions.chrome, true)
  target.webRequest.onBeforeSendHeaders({ urls: GOOGLE_REQUESTS }, (request, callback) => {
    if (request.webContents?.getUserAgent() === agents.android) callback({ requestHeaders: mobileRequestHeaders(request.requestHeaders, agents.android, hints) })
    else if (siteUserAgent(request.url) !== 'own') callback({ requestHeaders: { ...request.requestHeaders, 'User-Agent': agents.chrome } })
    else callback({})
  })
  return agents
}

// What a page reads as navigator.userAgent follows the site it is on, set as each navigation starts.
// A redirect across that line (V2EX's 「Sign in with Google」) is started again instead: changing
// the user agent mid-redirect trips a Chromium check that takes the whole app down, and changing
// it once the redirect is under way makes Chromium reload the page it came from.
// heldAtSize: whether the tab is held at a phone's or a tablet's size, which already passes for
// Android (applyViewport) and keeps doing so.
// keepAndroid: a popup that has taken Android on Google's sign-in keeps it after leaving Google;
// reloading that redirect to switch names back would drop the window.opener its login answers on.
function followSiteUserAgent(contents: WebContents, heldAtSize: () => boolean, keepAndroid = false): void {
  const agents = siteUserAgents(contents.session)
  const become = (agent: string) => {
    const wasAndroid = contents.getUserAgent() === agents.android
    contents.setUserAgent(agent)
    // navigator.userAgentData, which only the debugger sets.
    if ((agent !== agents.android && !wasAndroid) || heldAtSize() || !contents.debugger.isAttached()) return
    void contents.debugger.sendCommand('Emulation.setUserAgentOverride', agent === agents.android
      ? { userAgent: agent, platform: 'Linux armv8l', userAgentMetadata: mobileClientHints(process.versions.chrome, true) }
      : { userAgent: '' }).catch(() => {})
  }
  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    const agent = nextSiteUserAgent(agents, contents.getUserAgent(), details.url, keepAndroid)
    if (contents.getUserAgent() !== agent) become(agent)
  })
  contents.on('will-redirect', (details) => {
    const agent = nextSiteUserAgent(agents, contents.getUserAgent(), details.url, keepAndroid)
    if (!details.isMainFrame || contents.getUserAgent() === agent) return
    details.preventDefault()
    setImmediate(() => {
      if (contents.isDestroyed()) return
      become(agent)
      contents.loadURL(details.url).catch(() => {})
    })
  })
}

export type BrowserHost = {
  // Lets a machine's core use the browser, and says where it finds it; this machine's reads the
  // host file, which is there only while that core is let in. One let go of before finds the tabs
  // it left, and so does the same computer under another name.
  connect(machine: BrowserMachine): Promise<BrowserEntry>
  // Lets go of a machine: its token stops working and its sockets close. Its tabs stay as they are,
  // a page an agent is on included, for when it connects again, unless the caller asks for them to
  // be closed.
  disconnect(host: HostKey, options?: { closeTabs?: boolean }): Promise<void>
  viewOf(tabId: string): WebContentsView | null
  viewportOf(tabId: string): BrowserViewport | null
  shutdown(): Promise<void>
}

// What the host keeps of a machine, for as long as the app runs.
type MachineTabs = {
  at: BrowserMachine
  connected: boolean
  // Let go of with its tabs: one still opening is not to stay.
  closed: boolean
  tabs: TabRegistry
  downloads: BrowserDownloads
  // Decided before the first tab opens and kept while the machine is connected or has a tab, so it
  // never changes under an open one.
  partition: string | null
  deciding: Promise<string> | null
  ready: Promise<string> | null
  // What is being done in its partition that no tab shows yet.
  busy: number
}

function guardNavigationProtocol(contents: WebContents): void {
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigationUrl(url)) event.preventDefault()
  })
  contents.on('will-redirect', (details) => {
    if (details.isMainFrame && !isAllowedNavigationUrl(details.url)) details.preventDefault()
  })
}

// The browser host, in the app: tabs are WebContentsViews, driven for the agent through Playwright
// over each tab's own CDP proxy, and shown to the user by the window slot. Each machine's core
// connects over the host server with its own token, reaches only its own tabs, and keeps every
// policy; this only does.
// hostFile: where this machine's core looks for the host.
// partitions: the session each machine's tabs live in.
// confirmLeave: asks the user, there and then, whether to leave a page that asks before it is left.
// confirmOpen: asks the user whether to open here a file another machine's tab downloaded.
// askPermission: asks the user whether a page may use what it asks for (the camera, another app).
export async function startBrowserHost(slot: WindowSlot, hostFile: string, partitions: BrowserPartitions, confirmLeave: () => boolean, confirmOpen: (file: string, host: HostKey) => Promise<boolean>, label: BrowserContextMenuLabels, askPermission: TabPermissionAsk): Promise<BrowserHost> {
  const machines = new Map<HostKey, MachineTabs>()
  const views = new Map<string, WebContentsView>()
  const captures = new Map<string, BrowserCapture>()
  // The session each tab is in: its machine's, or a plugin's.
  const partitionOfTab = new Map<string, string>()
  // The proxy each session has now, for one that has had any: it goes with the session to the machine
  // that has it next.
  const proxies = new Map<string, string | null>()
  // By the plugin's session, which is one machine's.
  const pluginRequests = new Map<string, Set<AbortController>>()
  // Machines whose file the user is being asked about: one question at a time from each.
  const askingToOpen = new Set<HostKey>()
  type ViewportScaleState = { applied: number; desired: number; seq: number; syncing: boolean; changing: boolean }
  const viewportScales = new Map<string, ViewportScaleState>()
  // Windows the user opened from a page (a sign-in's popup), by the tab that opened them. They are
  // not tabs: the agent's tools never see them, they belong to the tab at the site gate, and they
  // close with it.
  type Popup = { window: BrowserWindow; contentsId: number; tab: Tab }
  const popups = new Map<number, Popup>()
  const popupsOfTab = new Map<string, Set<Popup>>()
  // From a site's second alert or confirm on, its box offers to stop them: in a loop, they would
  // keep the user from the whole app.
  const pageDialogs = () => ({ safeDialogs: true, safeDialogsMessage: label('Native.stopPageDialogs') })
  let server: HostServer | null = null
  let closing = false

  const emit = (host: HostKey, event: BrowserHostEvent) => server?.emit(host, event)
  const machineOf = (host: HostKey): MachineTabs => {
    const machine = machines.get(host)
    if (!machine) throw new HostError('browser-unavailable', '浏览器没有为这台机器打开')
    return machine
  }
  const registryOf = (tab: Tab) => machineOf(tab.host).tabs
  const allTabs = () => [...machines.values()].flatMap((machine) => machine.tabs.all())
  const findTab = (tabId: string): Tab | null => {
    for (const machine of machines.values()) {
      const tab = machine.tabs.find(tabId)
      if (tab) return tab
    }
    return null
  }
  const tabOf = (webContentsId: number) => allTabs().find((tab) => views.get(tab.id)?.webContents.id === webContentsId) ?? null
  // A popup's download, and what it asks for, is the tab's that opened it.
  const pageTabOf = (webContentsId: number) => tabOf(webContentsId) ?? popups.get(webContentsId)?.tab ?? null
  const onDownload = (_event: Event, item: DownloadItem, contents: WebContents) => {
    const tab = pageTabOf(contents.id)
    if (tab) machineOf(tab.host).downloads.start(item, tab)
  }
  const askInTab = askingInUserTabs(askPermission, (contents) => pageTabOf(contents.id))

  const applyProxy = async (machine: MachineTabs, partition: string) => {
    const { proxy } = machine.at
    if ((proxies.get(partition) ?? null) === proxy) return
    // Chromium sends loopback addresses past any proxy unless told not to.
    await session.fromPartition(partition).setProxy(proxy ? { proxyRules: proxy, proxyBypassRules: '<-loopback>' } : { mode: 'system' })
    proxies.set(partition, proxy)
  }
  // Gives up the partition of a machine let go of once nothing is open in it: the same computer under
  // another name then finds its sign-ins there.
  const release = (machine: MachineTabs) => {
    if (machine.connected || machine.busy > 0 || machine.tabs.size > 0) return
    if (machine.partition && machine.ready) session.fromPartition(machine.partition).removeListener('will-download', onDownload)
    partitions.release(machine.at.host)
    machine.partition = machine.deciding = machine.ready = null
  }
  const inPartition = async <T>(machine: MachineTabs, run: () => Promise<T>): Promise<T> => {
    machine.busy += 1
    try {
      return await run()
    } finally {
      machine.busy -= 1
      release(machine)
    }
  }
  // Asked by its tabs and its plugins' sign-ins, whichever comes first, and answered once.
  const decide = (machine: MachineTabs): Promise<string> => {
    const connected = (host: string) => [...machines.values()].some((other) => other.connected && other.at.host === host)
    machine.deciding ??= partitions.resolve(machine.at.host, () => machine.at.hostId(), connected).then((partition) => machine.partition = partition).catch((error: unknown) => {
      machine.deciding = null
      throw error
    })
    return machine.deciding
  }
  const prepare = async (machine: MachineTabs): Promise<string> => {
    const partition = await decide(machine)
    await applyProxy(machine, partition)
    const target = session.fromPartition(partition)
    siteUserAgents(target)
    guardTabPermissions(target, askInTab)
    target.on('will-download', onDownload)
    return partition
  }
  // The session a machine's tabs open in, set up once.
  const partitionOf = (machine: MachineTabs): Promise<string> => {
    machine.ready ??= prepare(machine).catch((error: unknown) => {
      machine.ready = null
      throw error
    })
    return machine.ready
  }

  // A plugin's tab goes out from this computer whichever machine the plugin is on.
  const reachOf = (host: HostKey, partition: string | undefined): TabReach =>
    host === 'local' ? 'here' : partition?.startsWith(PLUGIN_PARTITION) ? 'plugin-elsewhere' : 'elsewhere'

  const gate = new HostGate((webContentsId) => {
    const tab = tabOf(webContentsId)
    if (tab) return tab
    const popup = popups.get(webContentsId)
    return popup ? { id: popup.tab.id, host: popup.tab.host, conversationId: popup.tab.conversationId, popup: true } : null
  }, (host, check) => emit(host, { event: 'hostCheck', ...check }))
  // Tabs an agent's action is at work in: its clicks and keys reach the page as the user's do,
  // and are not to be told to core as the user taking the tab.
  const agentActing = new Set<string>()
  const userInputs = new UserInputs()
  // The agent's clicks wait on an element being visible and still, which a resting tab never is:
  // while any of the agent's calls is on it, it lays out, paints and runs its frames. A call past
  // its deadline lets the tab rest again even though its input may still be pending.
  const awake = new Map<string, number>()
  const keepAwake = async <T>(tabId: string, run: () => Promise<T>): Promise<T> => {
    const view = views.get(tabId)
    const contents = view?.webContents
    awake.set(tabId, (awake.get(tabId) ?? 0) + 1)
    contents?.setBackgroundThrottling(false)
    if (view) slot.wake(view)
    try {
      return await withinDeadline(run())
    } finally {
      const left = (awake.get(tabId) ?? 1) - 1
      if (left > 0) awake.set(tabId, left)
      else {
        awake.delete(tabId)
        if (contents && !contents.isDestroyed()) contents.setBackgroundThrottling(true)
        if (view && views.has(tabId)) slot.rest(view)
      }
    }
  }

  const forget = (tab: Tab) => {
    for (const popup of [...(popupsOfTab.get(tab.id) ?? [])]) if (!popup.window.isDestroyed()) popup.window.close()
    popupsOfTab.delete(tab.id)
    const view = views.get(tab.id)
    if (view) slot.release(view)
    views.delete(tab.id)
    partitionOfTab.delete(tab.id)
    awake.delete(tab.id)
    captures.delete(tab.id)
    viewportScales.delete(tab.id)
    slot.tabClosed(tab.id)
    registryOf(tab).remove(tab.id)
  }

  // Keeps a held viewport's CDP display scale matched to the panel as it resizes or moves windows,
  // coalescing rapid resize frames so only the latest scale is sent.
  const syncViewportScale = (tabId: string, scale: number): void => {
    const state = viewportScales.get(tabId)
    if (!state) return
    const target = scale > 0 && scale < 1 ? scale : 1
    state.desired = target
    if (state.syncing || state.changing || Math.abs(state.applied - target) < 1e-4) return
    state.syncing = true
    void (async () => {
      try {
        while (!state.changing && Math.abs(state.applied - state.desired) >= 1e-4) {
          const next = state.desired
          const seq = state.seq
          const view = views.get(tabId)
          if (!view || view.webContents.isDestroyed()) break
          const tab = findTab(tabId)
          if (!tab?.viewport || tab.debugging) break
          await applyViewportScale(view.webContents, tab.viewport, next)
          if (state.seq !== seq) break
          state.applied = next
        }
      } catch {
        // The tab closed or detached its debugger while the panel was resizing.
      } finally {
        state.syncing = false
      }
    })()
  }
  slot.onViewportScale(syncViewportScale)

  // The window the user's click (or an agent's action in the tab the user is looking at) asked a
  // page to open for it, on the session of the tab that opened it, and remembered so the site gate
  // still asks about where it goes and it goes when the tab does. A page inside it treats its input
  // as the tab's, and opens its own popups the same way.
  const openPopup = (tab: Tab, partition: string, opener: WebContents, features: string, inherited: BrowserWindowConstructorOptions): BrowserWindow => {
    const parent = BrowserWindow.fromWebContents(opener)
    const anchor = parent && !parent.isDestroyed() ? parent.getBounds() : null
    const workArea = screen.getDisplayMatching(anchor ?? { x: 0, y: 0, width: 0, height: 0 }).workArea
    const popup = new BrowserWindow({
      ...popupWindowOptions({
        inherited,
        features,
        parent: anchor,
        workArea,
        partition
      }),
      // A child of the window it came from, so it sits above the app and goes with it when the
      // window is closed (e.g. a split browser panel put back in the main window).
      ...(parent && !parent.isDestroyed() ? { parent } : {})
    })
    const contents = popup.webContents
    guardNavigationProtocol(contents)
    contents.setUserAgent(opener.getUserAgent())
    followSiteUserAgent(contents, () => deviceOf(tab.viewport) !== 'desktop', true)
    contents.setWindowOpenHandler((details) => opensFromPage(tab, contents, details))
    contents.on('input-event', (_event, input) => {
      if (userInputs.note(tab.id, input.type, agentActing.has(tab.id), Date.now())) emit(tab.host, { event: 'userInput', tabId: tab.id })
    })
    const nameSite = () => popup.setTitle(popupTitle(contents.mainFrame.origin, contents.getURL()))
    nameSite()
    contents.on('did-navigate', nameSite)
    popup.on('page-title-updated', (event) => event.preventDefault())
    popup.once('ready-to-show', () => { if (!popup.isDestroyed()) popup.show() })
    const contentsId = contents.id
    const entry: Popup = { window: popup, contentsId, tab }
    popups.set(contentsId, entry)
    const open = popupsOfTab.get(tab.id) ?? new Set<Popup>()
    open.add(entry)
    popupsOfTab.set(tab.id, open)
    popup.once('closed', () => {
      popups.delete(contentsId)
      const left = popupsOfTab.get(tab.id)
      left?.delete(entry)
      if (left && !left.size) popupsOfTab.delete(tab.id)
    })
    // Core drops this while an agent's action is in flight: where an agent's popup goes is still
    // the site gate's to ask about.
    emit(tab.host, { event: 'userInput', tabId: tab.id })
    return popup
  }

  // What a page of a tab opens: a window of its own when the user's click just asked for a sign-in
  // or payment popup, or an agent's action did in the tab the user is looking at; a tab of the
  // same owner's for any other link, nothing else. An agent working in a tab off screen or a page
  // opening one on its own never puts a window on the user's screen.
  const opensFromPage = (tab: Tab, opener: WebContents, details: HandlerDetails): WindowOpenHandlerResponse => {
    const { url } = details
    const http = /^https?:\/\//i.test(url)
    const acting = agentActing.has(tab.id)
    const byUser = userInputs.opensForUser(tab.id, acting, Date.now())
    if (opensAsWindow(details, { byUser, agentActing: acting, shown: slot.visibleTabId() === tab.id })) {
      if (!http && url !== 'about:blank') return { action: 'deny' }
      const partition = partitionOfTab.get(tab.id)
      if (!partition || (popupsOfTab.get(tab.id)?.size ?? 0) >= POPUPS_PER_TAB) return { action: 'deny' }
      return { action: 'allow', overrideBrowserWindowOptions: { webPreferences: pageDialogs() }, createWindow: (options) => openPopup(tab, partition, opener, details.features, options).webContents }
    }
    if (!http) return { action: 'deny' }
    openLinkTab(tab, url, byUser)
    return { action: 'deny' }
  }

  const open = (machine: MachineTabs, conversationId: string | null, viewport: BrowserViewport | null, userOwned = conversationId === null, within?: string): Promise<Tab> =>
    inPartition(machine, () => openTab(machine, conversationId, viewport, userOwned, within))

  const openTab = async (machine: MachineTabs, conversationId: string | null, viewport: BrowserViewport | null, userOwned: boolean, within?: string): Promise<Tab> => {
    const registry = machine.tabs
    const partition = within ?? await partitionOf(machine)
    // Off the panel a tab rests as a hidden page does (see WindowSlot), its frames and timers held
    // back, so a video or an animation left open costs nothing; keepAwake lifts that for the agent.
    const view = new WebContentsView({ webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, ...pageDialogs() } })
    view.setBounds({ x: 0, y: 0, ...BROWSER_VIEWPORT })
    const contents = view.webContents
    guardNavigationProtocol(contents)
    gate.install(contents.session, reachOf(machine.at.host, partition))
    followSiteUserAgent(contents, () => deviceOf(tabOf(contents.id)?.viewport ?? null) !== 'desktop')
    await contents.loadURL('about:blank')
    const scaleState: ViewportScaleState = { applied: 1, desired: 1, seq: 0, syncing: false, changing: false }
    let proxy = await startTabProxy(contents, () => scaleState.applied)
    let browser = await chromium.connectOverCDP(proxy.endpoint).catch((error: unknown) => {
      proxy.close()
      contents.close()
      throw error
    })
    const page = browser.contexts()[0]?.pages()[0]
    if (!page) {
      await browser.close().catch(() => {})
      proxy.close()
      contents.close()
      throw new HostError('browser-unavailable', '标签页没有打开')
    }
    if (viewport) await applyViewport(contents, viewport, null, 1)
    if (machine.closed) {
      await browser.close().catch(() => {})
      proxy.close()
      contents.close()
      throw new HostError('browser-unavailable', '浏览器没有运行')
    }
    let tab: Tab
    const capture = new BrowserCapture(() => tab.page)
    let restoring: Promise<void> | null = null
    const restore = () => {
      if (restoring) return restoring
      restoring = (async () => {
        if (!views.has(tab.id) || contents.isDestroyed()) return
        const nextProxy = await startTabProxy(contents, () => scaleState.applied)
        if (!views.has(tab.id) || contents.isDestroyed()) {
          nextProxy.close()
          return
        }
        const nextBrowser = await chromium.connectOverCDP(nextProxy.endpoint).catch((error: unknown) => {
          nextProxy.close()
          throw error
        })
        const resumed = nextBrowser.contexts()[0]?.pages()[0]
        if (!resumed) {
          await finishWithin(nextBrowser.close(), CLOSE_TIMEOUT_MS)
          nextProxy.close()
          throw new HostError('browser-unavailable', '无法恢复浏览器连接，请重新打开开发者工具后关闭')
        }
        if (!views.has(tab.id) || contents.isDestroyed()) {
          await finishWithin(nextBrowser.close(), CLOSE_TIMEOUT_MS)
          nextProxy.close()
          return
        }
        proxy = nextProxy
        browser = nextBrowser
        registry.replacePage(tab, resumed)
        if (tab.viewport) {
          scaleState.seq += 1
          scaleState.changing = true
          try {
            const scale = slot.viewportScaleOf(tab.id, tab.viewport)
            await applyViewport(contents, tab.viewport, tab.viewport, scale)
            const applied = scale > 0 && scale < 1 ? scale : 1
            scaleState.applied = applied
            scaleState.desired = applied
          } finally {
            scaleState.changing = false
          }
          syncViewportScale(tab.id, slot.viewportScaleOf(tab.id, tab.viewport))
        }
      })().finally(() => { restoring = null })
      return restoring
    }
    const devtools = async () => {
      if (contents.isDevToolsOpened()) { contents.closeDevTools(); return }
      if (tab.debugging) { await restore(); return }
      await capture.cancel()
      // Electron DevTools takes the debugger transport. Keep the page, then reconnect on close.
      registry.setDebugging(tab, true)
      proxy.close()
      await finishWithin(browser.close(), CLOSE_TIMEOUT_MS)
      contents.once('devtools-closed', () => { void restore().catch((error: unknown) => console.error('[browser] reconnect after DevTools:', error)) })
      try { contents.openDevTools({ mode: 'detach', activate: true }) }
      catch (error) { await restore(); throw error }
    }
    const close = async () => {
      if (!views.has(tab.id)) return
      const deadline = Date.now() + CLOSE_TIMEOUT_MS
      await finishWithin(capture.cancel(), CLOSE_TIMEOUT_MS)
      forget(tab)
      await finishWithin(browser.close(), deadline - Date.now())
      proxy.close()
      if (!contents.isDestroyed()) contents.close()
      release(machine)
    }
    tab = registry.add(conversationId, page, {
      close,
      devtools,
      cancelCapture: () => capture.cancel(),
      setViewport: async (next) => {
        scaleState.seq += 1
        scaleState.changing = true
        try {
          const scale = next ? slot.viewportScaleOf(tab.id, next) : 1
          await applyViewport(contents, next, tab.viewport, scale)
          const applied = next && scale > 0 && scale < 1 ? scale : 1
          scaleState.applied = applied
          scaleState.desired = applied
          registry.setViewport(tab, next)
        } finally {
          scaleState.changing = false
        }
        slot.setViewport(tab.id, next)
      }
    }, viewport, userOwned)
    captures.set(tab.id, capture)
    viewportScales.set(tab.id, scaleState)
    views.set(tab.id, view)
    partitionOfTab.set(tab.id, partition)
    slot.rest(view)
    contents.once('destroyed', () => {
      userInputs.forget(tab.id)
      void close()
    })
    // A popup the user's click asked a page for (a sign-in, a payment) gets a window of its own: it
    // answers the site that opened it through window.opener, which a tab of ours would not keep.
    // Every other link that wants a window of its own gets a tab of the same owner's instead; one
    // the user just clicked takes that tab for them before it goes, as their click took this one.
    contents.setWindowOpenHandler((details) => opensFromPage(tab, contents, details))
    bindBrowserShortcuts(contents, tab.id, slot, process.platform === 'darwin' ? 'darwin' : process.platform === 'win32' ? 'win32' : 'linux', () => capture.active)
    contents.on('context-menu', (_event, params) => {
      const template = browserContextMenuTemplate(params, {
        back: contents.navigationHistory.canGoBack(),
        forward: contents.navigationHistory.canGoForward()
      }, label, {
        openLink: (url) => openLinkTab(tab, url, true),
        copyText: (text) => clipboard.writeText(text),
        navigate: (step) => {
          if (step === 'back') contents.navigationHistory.goBack()
          else if (step === 'forward') contents.navigationHistory.goForward()
          else contents.reload()
        },
        edit: (action) => {
          if (action === 'undo') contents.undo()
          else if (action === 'redo') contents.redo()
          else if (action === 'cut') contents.cut()
          else if (action === 'copy') contents.copy()
          else if (action === 'paste') contents.paste()
          else contents.selectAll()
        }
      })
      if (template.length) Menu.buildFromTemplate(template).popup()
    })
    // A page that asks before it is left (an editor with unsaved work) has its leaving called off
    // by Electron without a word unless this answers; the dialog Playwright is told of is gone by
    // the time it replies. Back, reload and the page's own links then all did nothing. The user is
    // asked, as Chrome asks.
    // The user clicking or typing in the page takes the tab, as navigating it from the panel does:
    // where it goes then is theirs to say, and the agent waits. Scrolling to read does not.
    contents.on('input-event', (_event, input) => {
      if (userInputs.note(tab.id, input.type, agentActing.has(tab.id), Date.now())) emit(tab.host, { event: 'userInput', tabId: tab.id })
    })
    contents.on('will-prevent-unload', (event) => {
      if (confirmLeave()) event.preventDefault()
    })
    contents.on('focus', () => slot.sendToRenderer('antumi:browser-focused', { tabId: tab.id, focused: true }))
    contents.on('blur', () => slot.sendToRenderer('antumi:browser-focused', { tabId: tab.id, focused: false }))
    return tab
  }

  const goto = async (tab: Tab, to: BrowserNavigateTo): Promise<Navigation> => {
    const { page } = tab
    const registry = registryOf(tab)
    const reach = reachOf(tab.host, partitionOfTab.get(tab.id))
    const refusal = () => reach === 'plugin-elsewhere' ? new HostError('plugin-site-denied', REFUSED_ADDRESS) : new HostError('browser-web-pages-only', REFUSED_SCHEME)
    if ('url' in to) {
      if (tab.conversationId !== null && !isAllowedBrowserUrl(to.url)) {
        throw new HostError('browser-url-disallowed', '内置浏览器只允许访问 http、https 或 about:blank 页面')
      }
      if (reach !== 'here') {
        const url = normalizeBrowserUrl(to.url)
        // Taken for a bare host, though it names a scheme: chrome://version.
        const otherScheme = url !== to.url.trim() && /^[a-z][a-z0-9+.-]*:\/\//i.test(to.url.trim())
        if (otherScheme || !isPageAddress(url) || (reach === 'plugin-elsewhere' && refusedFromElsewhere(url))) throw refusal()
      }
    }
    try {
      if ('url' in to) await page.goto(normalizeBrowserUrl(to.url), { waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS })
      else if (to.history === 'back') await page.goBack({ waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS })
      else if (to.history === 'forward') await page.goForward({ waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS })
      else await page.reload({ waitUntil: 'load', timeout: NAVIGATION_TIMEOUT_MS })
    } catch (error) {
      const outcome = gate.takeOutcome(tab.id)
      if (outcome === 'refused') throw refusal()
      if (outcome !== 'done') return { tab: registry.describe(tab), outcome, snapshot: null }
      const message = error instanceof Error ? error.message : String(error)
      // A slow page still shows what it has; anything else is a failure the agent should know,
      // in Chromium's words (net::ERR_NAME_NOT_RESOLVED at https://…), without Playwright's.
      if (!/Timeout/i.test(message)) throw new HostError('browser-navigation-failed', (message.split('\n')[0] ?? message).replace(/^page\.\w+: /, ''))
    }
    await registry.refreshTitle(tab)
    return { tab: registry.describe(tab), outcome: 'done', snapshot: await actions.snapshot(page) }
  }

  // A link opened from a tab gets a tab of the same owner's; one the user opened is theirs to take,
  // as their click took the tab it came from.
  const openLinkTab = (opener: Tab, url: string, byUser: boolean) => {
    void open(machineOf(opener.host), opener.conversationId, null, opener.userOwned, partitionOfTab.get(opener.id)).then((opened) => {
      // Sent before anything else can emit tabs: core shows the new tab only when this input lands
      // on a tab its latest tabs event added (BrowserService's freshTabs).
      if (byUser) emit(opened.host, { event: 'userInput', tabId: opened.id })
      return goto(opened, { url })
    }).catch(() => {})
  }

  // An action on a tab, then the page as it stands afterwards. One that overran its deadline stops
  // counting the tab's input as the agent's, so the user can take it back.
  const act = async (host: HostKey, tabId: string, run: (tab: Tab) => Promise<void>): Promise<BrowserHostResult<'click'>> => {
    const registry = machineOf(host).tabs
    // Before anything is done to the tab: another machine's is not to be woken.
    registry.get(tabId)
    return keepAwake(tabId, async () => {
      const tab = registry.get(tabId)
      registry.touch(tab)
      agentActing.add(tabId)
      try {
        await run(tab)
        await actions.settle(tab.page)
      } finally {
        agentActing.delete(tabId)
      }
      await registry.refreshTitle(tab)
      return { tab: registry.describe(tab), snapshot: await actions.snapshot(tab.page) }
    }).finally(() => agentActing.delete(tabId))
  }

  // The host file follows whether this machine's core is let in, one change after another.
  let fileWork: Promise<void> = Promise.resolve()
  const changeHostFile = (change: () => Promise<void>): Promise<void> => {
    const done = fileWork.then(change)
    fileWork = done.catch(() => {})
    return done
  }
  const removeHostFile = () => changeHostFile(() => rm(hostFile, { force: true }).catch(() => {}))

  const newMachine = (at: BrowserMachine): MachineTabs => {
    // Under its name of the moment, and nothing once another's record has taken its place.
    const tell = (event: () => BrowserHostEvent) => { if (machines.get(machine.at.host) === machine) emit(machine.at.host, event()) }
    const machine: MachineTabs = {
      at,
      connected: false,
      closed: false,
      tabs: new TabRegistry(at.host, () => tell(() => ({ event: 'tabs', tabs: machine.tabs.list() }))),
      downloads: new BrowserDownloads(path.join(app.getPath('downloads'), 'Antumi'), (downloads) => tell(() => ({ event: 'downloads', downloads }))),
      partition: null,
      deciding: null,
      ready: null,
      busy: 0
    }
    return machine
  }

  // The tabs the same computer has open under another name become this one's, their pages as they are.
  // Only once the other name is let go of, with nothing still opening there, and nothing open here: a
  // machine has one session. Never to or from this computer's own name, whose tabs may be on its files
  // and go out another way: there each name keeps its tabs until it is back.
  const takeOver = async (at: BrowserMachine): Promise<MachineTabs | null> => {
    const free = () => {
      const own = machines.get(at.host)
      return !own || (own.tabs.size === 0 && own.busy === 0 && !own.deciding)
    }
    const left = () => [...machines.values()].filter((other) => other.at.host !== at.host && other.at.host !== 'local' && !other.connected && other.busy === 0 && other.tabs.size > 0)
    if (at.host === 'local' || !free() || left().length === 0) return null
    const id = await at.hostId().catch(() => null)
    for (const other of left()) {
      if (!free() || !partitions.handOver(other.at.host, at.host, id)) continue
      machines.get(at.host)?.downloads.dispose()
      machines.delete(other.at.host)
      other.at = at
      other.tabs.rename(at.host)
      return other
    }
    return null
  }

  const connect = async (at: BrowserMachine): Promise<BrowserEntry> => {
    if (!server || closing) throw new Error('the browser host is not running')
    const { host } = at
    const machine = await takeOver(at) ?? machines.get(host) ?? newMachine(at)
    machine.downloads.setMirror(at.mirror)
    machine.at = at
    machine.connected = true
    machine.closed = false
    machines.set(host, machine)
    if (machine.partition) await applyProxy(machine, machine.partition)
    void partitions.joined(host, at.hostId).catch(() => {})
    const entry = { port: server.port, token: server.admit(host) }
    if (host === 'local') {
      await changeHostFile(async () => {
        await mkdir(path.dirname(hostFile), { recursive: true, mode: 0o700 })
        await writePrivateJson(hostFile, { ...entry, pid: process.pid, protocolVersion: BROWSER_HOST_PROTOCOL_VERSION })
      })
    }
    return entry
  }

  const disconnect = async (host: HostKey, { closeTabs = false }: { closeTabs?: boolean } = {}): Promise<void> => {
    const machine = machines.get(host)
    if (!machine) return
    machine.connected = false
    server?.dismiss(host)
    if (closeTabs) {
      machine.closed = true
      gate.cancel(host)
      await Promise.all(machine.tabs.all().map((tab) => tab.attachment.close()))
    }
    release(machine)
    if (host === 'local') await removeHostFile()
  }

  const shutdown = async () => {
    if (closing) return
    closing = true
    slot.onViewportScale(null)
    viewportScales.clear()
    for (const requests of pluginRequests.values()) for (const request of requests) request.abort()
    gate.cancelAll()
    for (const machine of machines.values()) {
      machine.closed = true
      if (machine.partition) session.fromPartition(machine.partition).removeListener('will-download', onDownload)
      machine.downloads.dispose()
    }
    await finishWithin(Promise.all(allTabs().map((tab) => tab.attachment.close())), CLOSE_TIMEOUT_MS)
    if (server) await finishWithin(server.close(), CLOSE_TIMEOUT_MS)
    if (machines.get('local')?.connected) await removeHostFile()
    await partitions.close()
  }

  server = await startHostServer({
    'plugin.session': ({ key, site, request }, host) => inPartition(machineOf(host), async () => {
      const machine = machineOf(host)
      const partition = pluginPartition(key, await decide(machine))
      const current = session.fromPartition(partition)
      siteUserAgents(current)
      guardTabPermissions(current, askInTab)
      const pluginTabs = () => machine.tabs.all().filter((tab) => partitionOfTab.get(tab.id) === partition)
      if (request.action === 'disconnect') {
        for (const controller of pluginRequests.get(partition) ?? []) controller.abort()
        await Promise.all(pluginTabs().map((tab) => tab.attachment.close()))
        await current.clearStorageData()
        await current.clearCache()
        return { connected: false }
      }
      // Said here, as a sign-in page opens after the answer is out.
      if (host !== 'local' && (request.action === 'open' || request.action === 'request')) {
        const target = request.action === 'request' ? request.origin ?? site.origin : site.origin
        if (refusedFromElsewhere(target) || await gate.leadsHere(target, current)) throw new HostError('plugin-site-denied', REFUSED_ADDRESS)
      }
      if (request.action === 'open') {
        const existing = pluginTabs()[0]
        if (existing) {
          void keepAwake(existing.id, () => goto(existing, { url: new URL(site.loginPath, site.origin).href })).catch(() => {})
          return { connected: true, tabId: existing.id }
        }
        const tab = await open(machine, null, null, true, partition)
        void keepAwake(tab.id, () => goto(tab, { url: new URL(site.loginPath, site.origin).href })).catch(() => {})
        return { connected: true, tabId: tab.id }
      }
      const connected = (await current.cookies.get({ url: site.origin })).length > 0
      if (request.action === 'status') return { connected }
      if (!connected) throw new HostError('plugin-login-required', '请先在浏览器登录')
      const controller = new AbortController()
      const requests = pluginRequests.get(partition) ?? new Set<AbortController>()
      pluginRequests.set(partition, requests)
      requests.add(controller)
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(request.timeoutMs ?? 12_000)])
        const response = await pluginSessionRequest(site.origin, request, signal, (options) => net.request({ ...options, session: current, headers: { ...options.headers, 'User-Agent': current.getUserAgent() } }), site.requestOrigins)
        return { connected: true, response }
      } finally {
        requests.delete(controller)
        if (!requests.size) pluginRequests.delete(partition)
      }
    }),
    status: () => READY,
    'tabs.list': (_params, host) => ({ tabs: machineOf(host).tabs.list() }),
    'tabs.open': async ({ conversationId, url, viewport }, host) => {
      const machine = machineOf(host)
      const tab = await open(machine, conversationId ?? null, viewport ?? null)
      if (!url) return { tab: machine.tabs.describe(tab), outcome: 'done', snapshot: null }
      return keepAwake(tab.id, () => goto(tab, { url }))
    },
    'tabs.close': async ({ tabId }, host) => {
      await machineOf(host).tabs.get(tabId).attachment.close()
      return { ok: true }
    },
    'tabs.closeAll': async ({ conversationId }, host) => {
      const registry = machineOf(host).tabs
      for (const tab of registry.ofConversation(conversationId)) {
        if (tab.userOwned) registry.share(tab, null)
        else await tab.attachment.close().catch(() => {})
      }
      return { ok: true }
    },
    'tabs.share': async ({ tabId, conversationId }, host) => {
      const registry = machineOf(host).tabs
      const tab = registry.get(tabId)
      await tab.attachment.cancelCapture?.()
      return registry.share(tab, conversationId)
    },
    capture: ({ tabId, mode, accent }, host) => {
      const tab = machineOf(host).tabs.get(tabId)
      if (tab.debugging) throw new HostError('browser-debugging', '关闭开发者工具后再选取页面')
      const capture = captures.get(tabId)
      if (!capture) throw new HostError('browser-tab-not-found', '标签页不存在')
      return capture.capture(mode, accent)
    },
    'capture.cancel': async ({ tabId }, host) => { await machineOf(host).tabs.get(tabId).attachment.cancelCapture?.(); return { ok: true } },
    devtools: async ({ tabId }, host) => { await machineOf(host).tabs.get(tabId).attachment.devtools?.(); return { ok: true } },
    navigate: async ({ tabId, to, viewport }, host) => {
      const registry = machineOf(host).tabs
      const tab = registry.get(tabId)
      registry.touch(tab)
      if (viewport !== undefined && JSON.stringify(viewport) !== JSON.stringify(tab.viewport)) await tab.attachment.setViewport(viewport)
      return keepAwake(tabId, () => goto(tab, to))
    },
    viewport: async ({ tabId, viewport }, host) => {
      await machineOf(host).tabs.get(tabId).attachment.setViewport(viewport)
      return { ok: true }
    },
    snapshot: ({ tabId }, host) => act(host, tabId, async () => {}),
    screenshot: async ({ tabId, ...options }, host) => {
      const registry = machineOf(host).tabs
      const tab = registry.get(tabId)
      registry.touch(tab)
      const jpeg = await keepAwake(tabId, () => actions.screenshot(tab.page, options))
      return { tab: registry.describe(tab), jpeg: jpeg.toString('base64') }
    },
    click: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.click(tab.page, params)),
    type: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.type(tab.page, params)),
    press: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.press(tab.page, params)),
    hover: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.hover(tab.page, params)),
    scroll: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.scroll(tab.page, params)),
    select: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.select(tab.page, params)),
    wait: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.wait(tab.page, params)),
    upload: ({ tabId, ...params }, host) => act(host, tabId, (tab) => actions.upload(tab.page, params)),
    'downloads.list': (_params, host) => machineOf(host).downloads.list(),
    'downloads.action': async ({ id, action }, host) => {
      const { downloads } = machineOf(host)
      if (action === 'cancel') downloads.cancel(id)
      else {
        const file = await downloads.completedPath(id)
        if (action === 'reveal') {
          shell.showItemInFolder(file)
          return { ok: true }
        }
        // What asks is that machine's core, which picked the file too: opening may run it here, so
        // the user says so to this app itself.
        if (host !== 'local') {
          if (askingToOpen.has(host)) return { ok: true }
          askingToOpen.add(host)
          const agreed = await confirmOpen(file, host).finally(() => askingToOpen.delete(host))
          if (!agreed) return { ok: true }
        }
        const error = await shell.openPath(file)
        if (error) throw new HostError('browser-download-open-failed', error)
      }
      return { ok: true }
    },
    console: async ({ tabId, sinceNavigation, requestId }, host) => {
      const registry = machineOf(host).tabs
      const tab = registry.get(tabId)
      return { ...registry.console(tab, sinceNavigation ?? false), network: tab.network.list(), ...(requestId ? { request: await tab.network.detail(requestId) } : {}) }
    },
    'host.resolve': ({ checkId, allow }, host) => {
      gate.resolve(host, checkId, allow)
      return { ok: true }
    },
    // Ends the browser for the core that asks, and no other's. After its answer is out.
    shutdown: (_params, host) => {
      setImmediate(() => void disconnect(host, { closeTabs: true }))
      return { ok: true }
    }
  })

  return {
    connect,
    disconnect,
    viewOf: (tabId) => views.get(tabId) ?? null,
    viewportOf: (tabId) => findTab(tabId)?.viewport ?? null,
    shutdown
  }
}
