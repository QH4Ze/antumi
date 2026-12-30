import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { CallbackResponse } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserHostEvent } from '@antumi/protocol/node'
import { connectBrowserHost, type HostLink } from '../../../../core/src/browser-host-client'
import type { HostKey } from '../../shared/backend-location'
import { startBrowserHost, type BrowserHost } from './browser-host'
import type { BrowserEntry, BrowserMachine } from './browser-machine'
import { BrowserPartitions } from './browser-partitions'
import { WindowSlot } from './window-slot'

type GateListener = (details: { url: string; resourceType: string; webContentsId: number }, callback: (response: CallbackResponse) => void) => void

// Electron and Playwright stood in for, down to what the host uses of them: a page's goto goes
// through its session's request gate, as Chromium's does.
const fake = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  const downloads = { dir: '' }
  // What names resolve to, where that matters.
  const names = new Map<string, string>()

  class FakeSession extends EventEmitter {
    gate: GateListener | null = null
    setProxy = vi.fn(async (_config: unknown) => {})
    setPermissionCheckHandler = vi.fn()
    setPermissionRequestHandler = vi.fn()
    cookies: { get: () => Promise<unknown[]> } = { get: async () => [] }
    clearStorageData = vi.fn(async () => {})
    clearCache = async () => {}
    resolveHost = vi.fn(async (host: string) => ({ endpoints: [{ address: names.get(host) ?? '93.184.216.34' }] }))
    webRequest = {
      onBeforeRequest: (_filter: unknown, listener: GateListener) => { this.gate = listener },
      onBeforeSendHeaders: vi.fn()
    }
    constructor(readonly partition: string) { super() }
    getUserAgent() { return 'Mozilla/5.0 Electron/1' }
  }
  const sessions = new Map<string, FakeSession>()
  const fromPartition = (partition: string) => {
    const known = sessions.get(partition) ?? new FakeSession(partition)
    sessions.set(partition, known)
    return known
  }

  type OpenHandler = (details: { url: string; disposition: string; features: string }) => { action: string; createWindow?: (options: object) => unknown }
  let nextId = 1
  class FakeContents extends EventEmitter {
    id = nextId++
    destroyed = false
    devtoolsOpened = false
    openHandler: OpenHandler | null = null
    throttled = vi.fn()
    debugger = { isAttached: () => false }
    mainFrame = { origin: 'https://opener.test' }
    getURL() { return 'about:blank' }
    constructor(readonly session: FakeSession) { super() }
    getUserAgent() { return this.session.getUserAgent() }
    setUserAgent() {}
    async loadURL() {}
    async setVisualZoomLevelLimits() {}
    setBackgroundThrottling(on: boolean) { this.throttled(on) }
    setWindowOpenHandler(handler: OpenHandler) { this.openHandler = handler }
    isDevToolsOpened() { return this.devtoolsOpened }
    openDevTools() { this.devtoolsOpened = true }
    closeDevTools() { this.devtoolsOpened = false; this.emit('devtools-closed') }
    isDestroyed() { return this.destroyed }
    close() { this.destroyed = true; this.emit('destroyed') }
  }
  const allContents: FakeContents[] = []
  class WebContentsView {
    webContents: FakeContents
    constructor({ webPreferences }: { webPreferences: { partition: string } }) {
      this.webContents = new FakeContents(fromPartition(webPreferences.partition))
      allContents.push(this.webContents)
    }
    setBounds() {}
    setVisible() {}
  }
  class BrowserWindow extends EventEmitter {
    static fromWebContents() { return null }
    webContents: FakeContents
    destroyed = false
    constructor({ webPreferences }: { webPreferences: { partition: string } }) {
      super()
      this.webContents = new FakeContents(fromPartition(webPreferences.partition))
      allContents.push(this.webContents)
    }
    isDestroyed() { return this.destroyed }
    show() {}
    setTitle = vi.fn()
    close() { this.destroyed = true; this.emit('closed') }
  }

  class FakePage extends EventEmitter {
    href = 'about:blank'
    constructor(readonly contents: FakeContents) { super() }
    url() { return this.href }
    async title() { return '' }
    isClosed() { return this.contents.destroyed }
    mainFrame() { return this }
    async goto(url: string) {
      const response = await new Promise<{ cancel?: boolean }>((resolve) => {
        if (this.contents.session.gate) this.contents.session.gate({ url, resourceType: 'mainFrame', webContentsId: this.contents.id }, resolve)
        else resolve({})
      })
      if (response.cancel) throw new Error('net::ERR_BLOCKED_BY_CLIENT')
      this.href = url
      this.emit('framenavigated', this)
    }
  }
  const pageOf = (endpoint: string) => {
    const contents = allContents.find((each) => String(each.id) === endpoint)
    if (!contents) throw new Error('no such page')
    return new FakePage(contents)
  }
  type FakeBrowser = { contexts: () => Array<{ pages: () => FakePage[] }>; close: ReturnType<typeof vi.fn<() => Promise<void>>> }
  const proxies: Array<{ endpoint: string; close: ReturnType<typeof vi.fn> }> = []
  const browsers: FakeBrowser[] = []
  const hooks: {
    connectOverCDP: ((endpoint: string) => Promise<FakeBrowser>) | null
    browserClose: (() => Promise<void>) | null
    hangServerClose: boolean
  } = {
    connectOverCDP: null,
    browserClose: null,
    hangServerClose: false
  }
  const realServerCloses: Array<() => Promise<void>> = []
  const defaultBrowser = (endpoint: string): FakeBrowser => {
    const page = pageOf(endpoint)
    const browser: FakeBrowser = {
      contexts: () => [{ pages: () => [page] }],
      close: vi.fn(async () => { if (hooks.browserClose) await hooks.browserClose() })
    }
    browsers.push(browser)
    return browser
  }
  type Sent = { on: () => void; end: () => void; abort: () => void }
  const request = vi.fn<(options: { session: FakeSession }) => Sent>()
  const shell = { openPath: vi.fn(async (_file: string) => ''), showItemInFolder: vi.fn() }
  return { downloads, names, shell, request, sessions, fromPartition, allContents, WebContentsView, BrowserWindow, pageOf, proxies, browsers, hooks, realServerCloses, defaultBrowser }
})

vi.mock('electron', () => ({
  app: { getPath: () => fake.downloads.dir },
  net: { request: fake.request },
  shell: fake.shell,
  session: { fromPartition: fake.fromPartition },
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) },
  WebContentsView: fake.WebContentsView,
  BrowserWindow: fake.BrowserWindow
}))
vi.mock('playwright-core', () => ({
  chromium: { connectOverCDP: async (endpoint: string) => fake.hooks.connectOverCDP ? fake.hooks.connectOverCDP(endpoint) : fake.defaultBrowser(endpoint) }
}))
vi.mock('./tab-cdp-proxy', () => ({
  startTabProxy: async (contents: { id: number }) => {
    const proxy = { endpoint: String(contents.id), close: vi.fn() }
    fake.proxies.push(proxy)
    return proxy
  }
}))
vi.mock('./host-server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./host-server')>()
  return {
    ...actual,
    startHostServer: async (...args: Parameters<typeof actual.startHostServer>) => {
      const server = await actual.startHostServer(...args)
      const realClose = server.close.bind(server)
      fake.realServerCloses.push(realClose)
      return {
        ...server,
        close: () => fake.hooks.hangServerClose ? new Promise<void>(() => {}) : realClose()
      }
    }
  }
})
vi.mock('./actions', () => ({ snapshot: async () => 'snapshot', settle: async () => {}, click: async () => {} }))

const ID_A = 'aaaaaaaa-6a4c-4a6e-9d55-0d1f5c7f3c11'
const ID_B = 'bbbbbbbb-6a4c-4a6e-9d55-0d1f5c7f3c11'
const CONVERSATION = 'cccccccc-6a4c-4a6e-9d55-0d1f5c7f3c11'
const LOCAL = 'persist:antumi-browser'

let dir: string
let hostFile: string
let host: BrowserHost
let links: HostLink[]
const confirmOpen = vi.fn<(file: string, host: HostKey) => Promise<boolean>>()

// The host as the app starts it, on whichever machine it is on; again for a restart.
async function start(owner: HostKey = 'local') {
  const partitions = await BrowserPartitions.load(path.join(dir, 'browser-partitions.json'), owner)
  return startBrowserHost(new WindowSlot(false), hostFile, partitions, () => true, confirmOpen, (key) => key, async () => false)
}
async function restart(owner?: HostKey) {
  await host.shutdown()
  fake.sessions.clear()
  host = await start(owner)
}
const partitionIn = async (at: BrowserMachine) => {
  const { link } = await join(at)
  return contentsOf((await link.request('tabs.open', {})).tab.id).session.partition
}

const machine = (key: HostKey, patch: Partial<BrowserMachine> = {}): BrowserMachine => ({ host: key, hostId: async () => null, proxy: null, mirror: null, ...patch })
const serverA = () => machine('ssh:a', { hostId: async () => ID_A, proxy: 'socks5://127.0.0.1:1001' })
const serverB = () => machine('ssh:b', { hostId: async () => ID_B, proxy: 'socks5://127.0.0.1:1002' })

// A core's side, through core's own client: its link and all it was told.
async function core(entry: BrowserEntry) {
  const link = await connectBrowserHost({ ...entry, pid: 1, protocolVersion: 3 })
  links.push(link)
  const events: BrowserHostEvent[] = []
  link.onEvent((event) => events.push(event))
  const closed = vi.fn()
  link.onClose(closed)
  return { link, events, closed }
}
const join = async (at: BrowserMachine) => core(await host.connect(at))
const contentsOf = (tabId: string) => {
  const id = host.viewOf(tabId)?.webContents.id
  const found = fake.allContents.find((contents) => contents.id === id)
  if (!found) throw new Error('no such tab')
  return found
}
const sessionOf = (partition: string) => {
  const found = fake.sessions.get(partition)
  if (!found) throw new Error(`no session ${partition}`)
  return found
}

beforeEach(async () => {
  vi.stubGlobal('process', Object.create(process, { versions: { value: { ...process.versions, chrome: '140.0.0.0' } } }))
  dir = mkdtempSync(path.join(tmpdir(), 'antumi-browser-host-'))
  hostFile = path.join(dir, 'browser', 'host.json')
  fake.downloads.dir = dir
  fake.names.clear()
  fake.sessions.clear()
  fake.allContents.length = 0
  fake.proxies.length = 0
  fake.browsers.length = 0
  fake.hooks.connectOverCDP = null
  fake.hooks.browserClose = null
  fake.hooks.hangServerClose = false
  fake.realServerCloses.length = 0
  fake.shell.openPath.mockClear()
  fake.shell.showItemInFolder.mockClear()
  confirmOpen.mockReset()
  links = []
  host = await start()
})
afterEach(async () => {
  vi.useRealTimers()
  fake.hooks.connectOverCDP = null
  fake.hooks.browserClose = null
  fake.hooks.hangServerClose = false
  links.forEach((link) => link.close())
  await host.shutdown()
  await Promise.all(fake.realServerCloses.splice(0).map((close) => close().catch(() => {})))
  vi.unstubAllGlobals()
  rmSync(dir, { recursive: true, force: true })
})

describe('a machine\'s own tabs', () => {
  it('lists, tells of and acts on the tabs of the core that asks, and no other\'s', async () => {
    const a = await join(serverA())
    const b = await join(serverB())
    const own = (await a.link.request('tabs.open', {})).tab
    const { tab } = await a.link.request('tabs.open', { conversationId: CONVERSATION })
    expect((await a.link.request('tabs.list', {})).tabs.map((each) => each.id)).toEqual([own.id, tab.id])
    expect((await b.link.request('tabs.list', {})).tabs).toEqual([])

    const contents = contentsOf(tab.id)
    contents.throttled.mockClear()
    const unknown = { reason: 'browser-tab-not-found', message: '标签页不存在' }
    for (const tabId of [own.id, tab.id]) {
      await expect(b.link.request('tabs.close', { tabId })).rejects.toMatchObject(unknown)
      await expect(b.link.request('tabs.share', { tabId, conversationId: null })).rejects.toMatchObject(unknown)
      await expect(b.link.request('navigate', { tabId, to: { url: 'http://localhost:3000/' } })).rejects.toMatchObject(unknown)
      await expect(b.link.request('viewport', { tabId, viewport: null })).rejects.toMatchObject(unknown)
      await expect(b.link.request('snapshot', { tabId })).rejects.toMatchObject(unknown)
      await expect(b.link.request('screenshot', { tabId })).rejects.toMatchObject(unknown)
      await expect(b.link.request('click', { tabId, ref: 'e1' })).rejects.toMatchObject(unknown)
      await expect(b.link.request('console', { tabId })).rejects.toMatchObject(unknown)
      await expect(b.link.request('capture', { tabId, mode: 'element' })).rejects.toMatchObject(unknown)
      await expect(b.link.request('capture.cancel', { tabId })).rejects.toMatchObject(unknown)
      await expect(b.link.request('devtools', { tabId })).rejects.toMatchObject(unknown)
    }
    // Another machine's conversation of the same id closes nothing here.
    await b.link.request('tabs.closeAll', { conversationId: CONVERSATION })
    expect(contents.throttled).not.toHaveBeenCalled()
    expect((await a.link.request('tabs.list', {})).tabs).toHaveLength(2)

    contents.emit('input-event', {}, { type: 'mouseDown' })
    await vi.waitFor(() => expect(a.events).toContainEqual({ event: 'userInput', tabId: tab.id }))
    expect(b.events).toEqual([])
  })

  it('asks the tab\'s own core about a site, and takes no other\'s answer', async () => {
    const a = await join(serverA())
    const b = await join(serverB())
    const opening = a.link.request('tabs.open', { conversationId: CONVERSATION, url: 'https://example.com/' })
    const check = await vi.waitFor(() => {
      const found = a.events.find((event) => event.event === 'hostCheck')
      if (found?.event !== 'hostCheck') throw new Error('not asked yet')
      return found
    })
    expect(b.events).toEqual([])
    await b.link.request('host.resolve', { checkId: check.checkId, allow: true })
    await a.link.request('host.resolve', { checkId: check.checkId, allow: false })
    expect((await opening).outcome).toBe('denied')
  })

  it('puts a finished download on the machine of the tab, in that machine\'s list only', async () => {
    const put = vi.fn(async () => '/home/a/.antumi/downloads/1/file.txt')
    const other = vi.fn(async () => '/home/b/file.txt')
    const a = await join({ ...serverA(), mirror: put })
    const b = await join({ ...serverB(), mirror: other })
    const { tab } = await a.link.request('tabs.open', {})
    await b.link.request('tabs.open', {})
    const contents = contentsOf(tab.id)
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'file.txt', getURL: () => 'http://localhost/file.txt', getReceivedBytes: () => 1, getTotalBytes: () => 1,
      isPaused: () => false, setSavePath: () => {}, cancel: () => {}
    })
    contents.session.emit('will-download', {}, item, contents)
    item.emit('done', {}, 'completed')
    await vi.waitFor(async () => expect(await a.link.request('downloads.list', {})).toMatchObject([{ state: 'completed', path: '/home/a/.antumi/downloads/1/file.txt' }]))
    const [download] = await a.link.request('downloads.list', {})
    expect(put).toHaveBeenCalledOnce()
    expect(other).not.toHaveBeenCalled()
    expect(await b.link.request('downloads.list', {})).toEqual([])
    await expect(b.link.request('downloads.action', { id: download?.id ?? '', action: 'reveal' })).rejects.toMatchObject({ reason: 'browser-download-not-found' })
    expect(b.events.some((event) => event.event === 'downloads')).toBe(false)
  })
})

describe('opening a download here', () => {
  const downloaded = async (at: BrowserMachine) => {
    const { link } = await join(at)
    const contents = contentsOf((await link.request('tabs.open', {})).tab.id)
    let file = ''
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'run.command', getURL: () => 'https://example.com/run.command', getReceivedBytes: () => 1, getTotalBytes: () => 1,
      isPaused: () => false, setSavePath: (to: string) => { file = to }, cancel: () => {}
    })
    contents.session.emit('will-download', {}, item, contents)
    item.emit('done', {}, 'completed')
    const id = await vi.waitFor(async () => {
      const [download] = await link.request('downloads.list', {})
      if (download?.state !== 'completed') throw new Error('not down yet')
      return download.id
    })
    return { file, act: (action: 'open' | 'reveal') => link.request('downloads.action', { id, action }) }
  }

  it('waits for the user where another machine asks, once at a time, and does nothing on a no', async () => {
    const { file, act } = await downloaded(serverA())
    let answer: (agreed: boolean) => void = () => {}
    confirmOpen.mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    const opening = act('open')
    await vi.waitFor(() => expect(confirmOpen).toHaveBeenCalledWith(file, 'ssh:a'))
    await act('open')
    expect(confirmOpen).toHaveBeenCalledOnce()
    answer(false)
    await opening
    expect(fake.shell.openPath).not.toHaveBeenCalled()

    confirmOpen.mockResolvedValue(true)
    await act('open')
    expect(fake.shell.openPath).toHaveBeenCalledExactlyOnceWith(file)
  })

  it('asks nothing for this machine\'s own, nor to show where a file is', async () => {
    const own = await downloaded(machine('local'))
    await own.act('open')
    expect(fake.shell.openPath).toHaveBeenCalledExactlyOnceWith(own.file)
    const other = await downloaded(serverA())
    await other.act('reveal')
    expect(fake.shell.showItemInFolder).toHaveBeenCalledExactlyOnceWith(other.file)
    expect(confirmOpen).not.toHaveBeenCalled()
  })
})

describe('a machine\'s session', () => {
  it('is this machine\'s as ever for its own tabs, and one with its own way out for each other', async () => {
    const here = await join(machine('local'))
    const a = await join(serverA())
    const b = await join(serverB())
    const partitions: string[] = []
    for (const { link } of [here, a, b]) partitions.push(contentsOf((await link.request('tabs.open', {})).tab.id).session.partition)
    expect(partitions).toEqual([LOCAL, `${LOCAL}-${ID_A}`, `${LOCAL}-${ID_B}`])
    expect(sessionOf(LOCAL).setProxy).not.toHaveBeenCalled()
    expect(sessionOf(`${LOCAL}-${ID_A}`).setProxy.mock.calls).toEqual([[{ proxyRules: 'socks5://127.0.0.1:1001', proxyBypassRules: '<-loopback>' }]])
    expect(sessionOf(`${LOCAL}-${ID_B}`).setProxy.mock.calls).toEqual([[{ proxyRules: 'socks5://127.0.0.1:1002', proxyBypassRules: '<-loopback>' }]])
    for (const partition of partitions) {
      const session = sessionOf(partition)
      expect(session.gate).not.toBeNull()
      expect(session.webRequest.onBeforeSendHeaders).toHaveBeenCalledOnce()
      expect(session.listenerCount('will-download')).toBe(1)
      expect(session.setPermissionRequestHandler).toHaveBeenCalledOnce()
    }
  })

  it('asks for the id once, with the first tab, and holds every tab until it is known', async () => {
    let answer: (id: string) => void = () => {}
    const hostId = vi.fn(() => new Promise<string>((resolve) => { answer = resolve }))
    const a = await join({ ...serverA(), hostId })
    expect(hostId).not.toHaveBeenCalled()
    const opening = [a.link.request('tabs.open', {}), a.link.request('tabs.open', {})]
    await vi.waitFor(() => expect(hostId).toHaveBeenCalled())
    expect(fake.allContents).toHaveLength(0)
    answer(ID_A)
    const opened = await Promise.all(opening)
    expect(opened.map(({ tab }) => contentsOf(tab.id).session.partition)).toEqual([`${LOCAL}-${ID_A}`, `${LOCAL}-${ID_A}`])
    expect(hostId).toHaveBeenCalledOnce()
  })

  it('is not shared by two places that give one id, whose ways out differ', async () => {
    const a = await join(serverA())
    const copy = await join({ ...serverB(), hostId: async () => ID_A })
    const first = contentsOf((await a.link.request('tabs.open', {})).tab.id).session
    const second = contentsOf((await copy.link.request('tabs.open', {})).tab.id).session
    expect(second.partition).not.toBe(first.partition)
    expect(second.setProxy).toHaveBeenCalledOnce()
    expect(first.setProxy).toHaveBeenCalledOnce()
  })

  it('is the opening tab\'s for a popup and for a link\'s new tab', async () => {
    const a = await join(serverA())
    await join(serverB())
    const contents = contentsOf((await a.link.request('tabs.open', {})).tab.id)
    contents.emit('input-event', {}, { type: 'mouseDown' })
    const allowed = contents.openHandler?.({ url: 'http://localhost/pay', disposition: 'new-window', features: 'width=400' })
    expect(allowed?.action).toBe('allow')
    allowed?.createWindow?.({})
    expect(fake.allContents.at(-1)?.session).toBe(contents.session)
    contents.openHandler?.({ url: 'http://localhost/docs', disposition: 'foreground-tab', features: '' })
    await vi.waitFor(async () => expect((await a.link.request('tabs.list', {})).tabs).toHaveLength(2))
    expect(fake.allContents.at(-1)?.session).toBe(contents.session)
  })
})

describe('a machine\'s session over restarts', () => {
  it('is the shared one for a server the app was on first, and one of its own for this machine', async () => {
    rmSync(path.join(dir, 'browser-partitions.json'), { force: true })
    await restart('ssh:a')
    // Whichever opens a tab first.
    const here = await join(machine('local', { hostId: async () => ID_B }))
    await host.connect(serverA())
    const own = contentsOf((await here.link.request('tabs.open', {})).tab.id).session.partition
    expect(own).toBe(`${LOCAL}-${ID_B}`)
    expect(await partitionIn(serverA())).toBe(LOCAL)
    expect(sessionOf(LOCAL).setProxy).toHaveBeenCalledWith({ proxyRules: 'socks5://127.0.0.1:1001', proxyBypassRules: '<-loopback>' })

    await restart()
    expect(await partitionIn(machine('local', { hostId: async () => ID_B }))).toBe(own)
    expect(await partitionIn(serverA())).toBe(LOCAL)
  })

  it('stays when its core starts giving an id, and goes with the id to a renamed alias', async () => {
    const before = await partitionIn(machine('ssh:a'))
    await restart()
    expect(await partitionIn(serverA())).toBe(before)
    // Shutdown flushes the record. Reading it during the rename can block replacement on Windows.
    await restart()
    expect(await readFile(path.join(dir, 'browser-partitions.json'), 'utf8')).toContain(ID_A)
    expect(await partitionIn(machine('ssh:renamed', { hostId: async () => ID_A }))).toBe(before)
  })
})

describe('a plugin\'s sign-in', () => {
  const KEY = 'a'.repeat(64)
  const OWN = `persist:antumi-plugin-${KEY}`
  const session = { key: KEY, site: { id: 'forum', origin: 'https://forum.example', loginPath: '/login' } }
  type Core = Awaited<ReturnType<typeof join>>
  const ask = ({ link }: Core, action: 'open' | 'status' | 'disconnect') => link.request('plugin.session', { ...session, request: { action, site: 'forum' } })
  const signedIn = async (at: BrowserMachine) => {
    const tabId = (await ask(await join(at), 'open')).tabId
    return contentsOf(tabId ?? '').session.partition
  }

  it('is each machine\'s own for a plugin at the same path, and goes out from this one', async () => {
    const partitions = [await signedIn(machine('local')), await signedIn(serverA()), await signedIn(serverB())]
    // This machine has the shared partition, so its plugins stay signed in over the upgrade.
    expect(partitions).toEqual([OWN, `${OWN}-${ID_A}`, `${OWN}-${ID_B}`])
    for (const partition of partitions) expect(sessionOf(partition).setProxy).not.toHaveBeenCalled()
  })

  it('stays the server\'s the app was on before there were several', async () => {
    rmSync(path.join(dir, 'browser-partitions.json'), { force: true })
    await restart('ssh:a')
    expect(await signedIn(machine('local', { hostId: async () => ID_B }))).toBe(`${OWN}-${ID_B}`)
    expect(await signedIn(serverA())).toBe(OWN)
  })

  it('stays when the machine starts giving an id', async () => {
    const before = await signedIn(machine('ssh:a'))
    expect(before).toMatch(/-at-[0-9a-f]{32}$/)
    await restart()
    expect(await signedIn(serverA())).toBe(before)
    await restart()
    expect(await readFile(path.join(dir, 'browser-partitions.json'), 'utf8')).toContain(ID_A)
    expect(await signedIn(serverA())).toBe(before)
  })

  it('is of the partition its tabs are in, asked for at once', async () => {
    const a = await join({ ...machine('ssh:a'), hostId: async () => ID_A })
    const [plugin, tab] = await Promise.all([ask(a, 'open'), a.link.request('tabs.open', {})])
    expect(contentsOf(plugin.tabId ?? '').session.partition).toBe(`${OWN}-${ID_A}`)
    expect(contentsOf(tab.tab.id).session.partition).toBe(`${LOCAL}-${ID_A}`)
  })

  it('ends on one machine with its session, its tab and its requests, and no other\'s', async () => {
    const a = await join(serverA())
    const b = await join(serverB())
    await ask(a, 'open')
    const other = (await ask(b, 'open')).tabId
    const sent = new Map<string, ReturnType<typeof vi.fn>>()
    fake.request.mockImplementation(({ session: { partition } }) => {
      const abort = vi.fn()
      sent.set(partition, abort)
      return { on: () => {}, end: () => {}, abort }
    })
    for (const partition of [`${OWN}-${ID_A}`, `${OWN}-${ID_B}`]) sessionOf(partition).cookies.get = async () => [{}]
    const request = { action: 'request' as const, site: 'forum', path: '/private' }
    const ended = a.link.request('plugin.session', { ...session, request }).catch((error: unknown) => error)
    void b.link.request('plugin.session', { ...session, request }).catch(() => {})
    await vi.waitFor(() => expect(sent.size).toBe(2))

    await ask(a, 'disconnect')
    expect(await ended).toMatchObject({ reason: 'plugin-request-cancelled' })
    expect(sent.get(`${OWN}-${ID_A}`)).toHaveBeenCalledOnce()
    expect(sent.get(`${OWN}-${ID_B}`)).not.toHaveBeenCalled()
    expect(sessionOf(`${OWN}-${ID_A}`).clearStorageData).toHaveBeenCalledOnce()
    expect(sessionOf(`${OWN}-${ID_B}`).clearStorageData).not.toHaveBeenCalled()
    expect((await a.link.request('tabs.list', {})).tabs).toEqual([])
    expect((await b.link.request('tabs.list', {})).tabs.map((tab) => tab.id)).toEqual([other])
  })
})

describe('a plugin\'s tab of another machine', () => {
  const KEY = 'a'.repeat(64)
  const refused = { reason: 'plugin-site-denied' }
  const open = async ({ link }: Awaited<ReturnType<typeof join>>, origin = 'https://forum.example') =>
    (await link.request('plugin.session', { key: KEY, site: { id: 'forum', origin, loginPath: '/login' }, request: { action: 'open', site: 'forum' } })).tabId ?? ''
  const load = (tabId: string, url: string, resourceType = 'mainFrame') => new Promise<CallbackResponse>((resolve) => {
    const contents = contentsOf(tabId)
    contents.session.gate?.({ url, resourceType, webContentsId: contents.id }, resolve)
  })

  it('is kept from this computer and its network, where this computer\'s own goes as ever', async () => {
    const a = await join(serverA())
    const here = await join(machine('local'))
    const theirs = await open(a)
    const own = await open(here)
    for (const url of ['http://localhost:3000/', 'http://192.168.1.1/', 'http://[::ffff:127.0.0.1]:8080/', 'file:///etc/hosts']) {
      await expect(a.link.request('navigate', { tabId: theirs, to: { url } }), url).rejects.toMatchObject(refused)
    }
    expect((await here.link.request('navigate', { tabId: own, to: { url: 'http://localhost:3000/' } })).outcome).toBe('done')
    // Where a page sends itself, a redirect or a frame of it.
    expect(await load(theirs, 'http://127.0.0.1:8080/')).toEqual({ cancel: true })
    expect(await load(theirs, 'http://127.0.0.1:8080/', 'subFrame')).toEqual({ cancel: true })
    expect(await load(theirs, 'https://cdn.example.com/', 'subFrame')).toEqual({})
    expect(await load(own, 'http://127.0.0.1:8080/')).toEqual({})
  })

  it('is kept from them behind a public name too, wherever it meets one', async () => {
    fake.names.set('localtest.me', '127.0.0.1')
    const a = await join(serverA())
    const here = await join(machine('local'))
    const theirs = await open(a)
    const own = await open(here)
    await expect(a.link.request('navigate', { tabId: theirs, to: { url: 'https://localtest.me:8443/' } })).rejects.toMatchObject(refused)
    expect(await load(theirs, 'https://localtest.me:8443/')).toEqual({ cancel: true })
    expect(await load(theirs, 'https://localtest.me:8443/', 'subFrame')).toEqual({ cancel: true })
    // The user is not asked about it.
    expect(a.events.some((event) => event.event === 'hostCheck' && event.host === 'localtest.me')).toBe(false)
    const site = { id: 'forum', origin: 'https://forum.example', requestOrigins: ['https://localtest.me'], loginPath: '/login' }
    sessionOf(contentsOf(theirs).session.partition).cookies.get = async () => [{}]
    fake.request.mockClear()
    await expect(a.link.request('plugin.session', { key: KEY, site, request: { action: 'request', site: 'forum', origin: 'https://localtest.me', path: '/' } })).rejects.toMatchObject(refused)
    expect(fake.request).not.toHaveBeenCalled()

    // This computer's own plugin, and a tab that goes out through the server, are not looked up at all.
    expect(await load(own, 'https://localtest.me:8443/', 'subFrame')).toEqual({})
    const plain = (await a.link.request('tabs.open', {})).tab.id
    expect(await load(plain, 'https://localtest.me:8443/', 'subFrame')).toEqual({})
    for (const tabId of [own, plain]) expect(sessionOf(contentsOf(tabId).session.partition).resolveHost).not.toHaveBeenCalled()
  })

  it('says why, where a redirect took it there', async () => {
    const a = await join(serverA())
    const tabId = await open(a)
    const { session } = contentsOf(tabId)
    const gate = session.gate
    session.gate = (details, callback) => gate?.({ ...details, url: 'http://10.0.0.1/admin' }, callback)
    await expect(a.link.request('navigate', { tabId, to: { url: 'https://forum.example/go' } })).rejects.toMatchObject(refused)
  })

  it('has no sign-in at such an address, nor a request to one', async () => {
    const a = await join(serverA())
    await expect(open(a, 'https://127.0.0.1:8443')).rejects.toMatchObject(refused)
    const site = { id: 'forum', origin: 'https://forum.example', requestOrigins: ['https://192.168.1.1'], loginPath: '/login' }
    sessionOf((contentsOf(await open(a))).session.partition).cookies.get = async () => [{}]
    fake.request.mockClear()
    await expect(a.link.request('plugin.session', { key: KEY, site, request: { action: 'request', site: 'forum', origin: 'https://192.168.1.1', path: '/' } })).rejects.toMatchObject(refused)
    expect(fake.request).not.toHaveBeenCalled()
  })

  it('leaves its other tabs their way: they go out through that machine', async () => {
    const a = await join(serverA())
    expect((await a.link.request('tabs.open', { url: 'http://localhost:3000/' })).outcome).toBe('done')
  })

  it('cannot be asked for by a key that names another machine', async () => {
    const a = await join(serverA())
    const request = { action: 'status' as const, site: 'forum' }
    const site = { id: 'forum', origin: 'https://forum.example', loginPath: '/login' }
    for (const key of [`${KEY}-${ID_B}`, `${KEY.slice(0, 27)}-${ID_B}`, '', '../x']) await expect(a.link.request('plugin.session', { key, site, request }), key).rejects.toThrow()
    expect([...fake.sessions.keys()].filter((partition) => partition.includes(ID_B))).toEqual([])
  })
})

describe('this computer\'s files', () => {
  const refused = { reason: 'browser-web-pages-only', message: expect.stringContaining('only web pages') }

  it('are out of reach of another machine\'s tab, however it is sent there', async () => {
    const a = await join(serverA())
    const { tab } = await a.link.request('tabs.open', {})
    for (const url of ['file:///etc/hosts', 'chrome://version', 'devtools://devtools/bundled/inspector.html', 'view-source:file:///etc/hosts', 'javascript:alert(1)', 'antumi-preview://local/etc/hosts']) {
      await expect(a.link.request('navigate', { tabId: tab.id, to: { url } }), url).rejects.toMatchObject(refused)
    }
    await expect(a.link.request('tabs.open', { url: 'file:///etc/hosts' })).rejects.toMatchObject(refused)
    // A redirect there, and a popup of the tab.
    const { session } = contentsOf(tab.id)
    const { gate } = session
    session.gate = (details, callback) => gate?.({ ...details, url: 'file:///etc/hosts' }, callback)
    await expect(a.link.request('navigate', { tabId: tab.id, to: { url: 'http://localhost:3000/' } })).rejects.toMatchObject(refused)
    session.gate = gate
    const contents = contentsOf(tab.id)
    contents.emit('input-event', {}, { type: 'mouseDown' })
    const popup = { disposition: 'new-window', features: 'width=400' }
    expect(contents.openHandler?.({ ...popup, url: 'file:///etc/hosts' }).action).toBe('deny')
    contents.openHandler?.({ ...popup, url: 'about:blank' }).createWindow?.({})
    const webContentsId = fake.allContents.at(-1)?.id ?? 0
    expect(webContentsId).not.toBe(contents.id)
    expect(await new Promise((resolve) => gate?.({ url: 'file:///etc/hosts', resourceType: 'mainFrame', webContentsId }, resolve))).toEqual({ cancel: true })
    // Pages go as ever.
    for (const url of ['http://localhost:3000/', 'localhost:3000', 'about:blank', 'data:text/html,hi']) {
      expect((await a.link.request('navigate', { tabId: tab.id, to: { url } })).outcome, url).toBe('done')
    }
  })

  it('open in a tab of its own, as they always did', async () => {
    const here = await join(machine('local'))
    const opened = await here.link.request('tabs.open', { url: 'file:///etc/hosts' })
    expect(opened).toMatchObject({ outcome: 'done', tab: { url: 'file:///etc/hosts' } })
  })
})

describe('letting go of a machine', () => {
  it('closes its sockets and ends its token, and keeps its tabs for when it is back', async () => {
    const entry = await host.connect(serverA())
    const a = await core(entry)
    const b = await join(serverB())
    const { tab } = await a.link.request('tabs.open', { conversationId: CONVERSATION })
    const contents = contentsOf(tab.id)
    await host.disconnect('ssh:a')
    await vi.waitFor(() => expect(a.closed).toHaveBeenCalled())
    await expect(core(entry)).rejects.toMatchObject({ reason: 'browser-unavailable' })
    expect(b.closed).not.toHaveBeenCalled()
    expect(contents.isDestroyed()).toBe(false)
    expect((await b.link.request('tabs.list', {})).tabs).toEqual([])

    // The tunnel may have another port by then; the session stays the tab's.
    const again = await host.connect({ ...serverA(), proxy: 'socks5://127.0.0.1:2001' })
    expect(again.token).not.toBe(entry.token)
    const back = await core(again)
    expect((await back.link.request('tabs.list', {})).tabs.map((each) => each.id)).toEqual([tab.id])
    expect(contents.session.setProxy).toHaveBeenLastCalledWith({ proxyRules: 'socks5://127.0.0.1:2001', proxyBypassRules: '<-loopback>' })
  })

  it('closes its tabs when asked to, one still opening included, and no other\'s', async () => {
    let answer: (id: string) => void = () => {}
    const b = await join(serverB())
    const kept = (await b.link.request('tabs.open', {})).tab
    // Asked only as the tab opens, for the partition it is to be in.
    let asked = () => {}
    const pending = new Promise<void>((resolve) => { asked = resolve })
    const a = await join({ ...serverA(), hostId: () => new Promise<string>((resolve) => { answer = resolve; asked() }) })
    const opening = a.link.request('tabs.open', {}).catch(() => null)
    await pending
    await host.disconnect('ssh:a', { closeTabs: true })
    answer(ID_A)
    await opening
    await vi.waitFor(() => expect(fake.allContents.filter((contents) => !contents.isDestroyed())).toHaveLength(1))
    expect(host.viewOf(kept.id)).not.toBeNull()
  })

  it('ends the browser only for the core that shuts it down', async () => {
    const a = await join(serverA())
    const b = await join(serverB())
    await a.link.request('tabs.open', {})
    await b.link.request('tabs.open', {})
    expect(await a.link.request('shutdown', {})).toEqual({ ok: true })
    await vi.waitFor(() => expect(a.closed).toHaveBeenCalled())
    expect((await b.link.request('tabs.list', {})).tabs).toHaveLength(1)
  })
})

describe('one computer under two names', () => {
  const alias = () => machine('ssh:b', { hostId: async () => ID_A, proxy: 'socks5://127.0.0.1:1002' })
  const downloads = (partition: string) => sessionOf(partition).listenerCount('will-download')
  const open = async ({ link }: Awaited<ReturnType<typeof join>>) => {
    const { tab } = await link.request('tabs.open', {})
    return { id: tab.id, partition: contentsOf(tab.id).session.partition }
  }

  it('keeps its sign-ins when the second takes over, with the second\'s way out', async () => {
    const a = await join(serverA())
    const first = await open(a)
    await a.link.request('tabs.close', { tabId: first.id })
    await host.disconnect('ssh:a')
    const b = await join(alias())
    expect((await open(b)).partition).toBe(first.partition)
    expect(sessionOf(first.partition).setProxy).toHaveBeenLastCalledWith({ proxyRules: 'socks5://127.0.0.1:1002', proxyBypassRules: '<-loopback>' })
    expect(downloads(first.partition)).toBe(1)
  })

  it('passes its open tabs to the name that takes over, as they are, and back', async () => {
    const put = vi.fn(async () => '/home/a/file.txt')
    const a = await join(serverA())
    const kept = await open(a)
    const shared = (await a.link.request('tabs.open', { conversationId: CONVERSATION })).tab.id
    const contents = contentsOf(kept.id)
    const loaded = vi.spyOn(contents, 'loadURL')
    await host.disconnect('ssh:a')
    const b = await join({ ...alias(), mirror: put })
    expect((await b.link.request('tabs.list', {})).tabs.map((tab) => tab.id)).toEqual([kept.id, shared])
    expect(contentsOf(kept.id)).toBe(contents)
    expect(loaded).not.toHaveBeenCalled()
    expect((await open(b)).partition).toBe(kept.partition)
    expect(contents.session.setProxy).toHaveBeenLastCalledWith({ proxyRules: 'socks5://127.0.0.1:1002', proxyBypassRules: '<-loopback>' })
    expect(downloads(kept.partition)).toBe(1)

    // What happens in one is told to the new name, whose downloads go where it says.
    contents.emit('input-event', {}, { type: 'mouseDown' })
    await vi.waitFor(() => expect(b.events).toContainEqual({ event: 'userInput', tabId: kept.id }))
    const item = Object.assign(new EventEmitter(), {
      getFilename: () => 'file.txt', getURL: () => 'http://localhost/file.txt', getReceivedBytes: () => 1, getTotalBytes: () => 1,
      isPaused: () => false, setSavePath: () => {}, cancel: () => {}
    })
    contents.session.emit('will-download', {}, item, contents)
    item.emit('done', {}, 'completed')
    await vi.waitFor(async () => expect(await b.link.request('downloads.list', {})).toMatchObject([{ state: 'completed', path: '/home/a/file.txt' }]))
    expect((await b.link.request('navigate', { tabId: kept.id, to: { url: 'http://localhost:3000/' } })).outcome).toBe('done')

    await host.disconnect('ssh:b')
    const back = await join(serverA())
    expect((await back.link.request('tabs.list', {})).tabs).toHaveLength(3)
    await back.link.request('tabs.close', { tabId: kept.id })
    // On record for the next run, whichever name is on then.
    await restart()
    expect(await partitionIn(alias())).toBe(kept.partition)
  })

  it('passes no tab of a name still connected, of another computer, or of this computer\'s own name', async () => {
    const a = await join(serverA())
    await open(a)
    expect((await (await join(alias())).link.request('tabs.list', {})).tabs).toEqual([])
    await host.disconnect('ssh:b')
    await host.disconnect('ssh:a')
    expect((await (await join(serverB())).link.request('tabs.list', {})).tabs).toEqual([])
    const here = await join(machine('local', { hostId: async () => ID_A }))
    expect((await here.link.request('tabs.list', {})).tabs).toEqual([])
    const own = await open(here)
    await host.disconnect('local')
    const over = await join(machine('ssh:self', { hostId: async () => ID_A }))
    expect((await over.link.request('tabs.list', {})).tabs.map((tab) => tab.id)).not.toContain(own.id)
  })

  it('never has the partition moved from under an open tab where the tabs cannot pass', async () => {
    const a = await join(serverA())
    const kept = await open(a)
    await host.disconnect('ssh:a')
    // It did not say which computer it is as it connected.
    const says = vi.fn<() => Promise<string | null>>(async () => ID_A).mockResolvedValueOnce(null)
    const b = await join({ ...alias(), hostId: says })
    const own = await open(b)
    expect(own.partition).not.toBe(kept.partition)
    expect(sessionOf(kept.partition).setProxy).toHaveBeenLastCalledWith({ proxyRules: 'socks5://127.0.0.1:1001', proxyBypassRules: '<-loopback>' })
    // The first's last tab goes while the second has one open: that one stays where it is.
    contentsOf(kept.id).close()
    await vi.waitFor(() => expect(host.viewOf(kept.id)).toBeNull())
    expect((await open(b)).partition).toBe(own.partition)
  })

  it('takes a server\'s proxy off a session that this computer has next, and lets its tabs open files', async () => {
    rmSync(path.join(dir, 'browser-partitions.json'), { force: true })
    await restart('ssh:a')
    const a = await join(serverA())
    const first = await open(a)
    expect(first.partition).toBe(LOCAL)
    await a.link.request('tabs.close', { tabId: first.id })
    await host.disconnect('ssh:a')
    const here = await join(machine('local', { hostId: async () => ID_A }))
    const tab = await open(here)
    expect(tab.partition).toBe(LOCAL)
    expect(sessionOf(LOCAL).setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
    expect((await here.link.request('navigate', { tabId: tab.id, to: { url: 'file:///etc/hosts' } })).outcome).toBe('done')
  })
})

describe('the host file', () => {
  it('carries this machine\'s token while its core is let in, beside others', async () => {
    const a = await host.connect(serverA())
    // A core of this machine left running from before must not find the browser as its own.
    expect(existsSync(hostFile)).toBe(false)
    const here = await host.connect(machine('local'))
    expect(JSON.parse(await readFile(hostFile, 'utf8'))).toMatchObject({ port: here.port, token: here.token, pid: process.pid })
    expect(here.token).not.toBe(a.token)
    await host.disconnect('local')
    expect(existsSync(hostFile)).toBe(false)
    await expect(core(here)).rejects.toMatchObject({ reason: 'browser-unavailable' })
    await core(a)
  })

  it('goes with the app', async () => {
    await host.connect(machine('local'))
    await host.shutdown()
    expect(existsSync(hostFile)).toBe(false)
  })
})

describe('devtools restore cleanup', () => {
  it('closes the new proxy if connectOverCDP throws after DevTools closes', async () => {
    const here = await join(machine('local'))
    const { tab } = await here.link.request('tabs.open', {})
    const contents = contentsOf(tab.id)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await here.link.request('devtools', { tabId: tab.id })
      expect(fake.proxies[0]?.close).toHaveBeenCalledOnce()

      fake.hooks.connectOverCDP = async () => { throw new Error('cdp refused') }
      contents.closeDevTools()
      await vi.waitFor(() => expect(fake.proxies[1]?.close).toHaveBeenCalledOnce())
      expect((await here.link.request('tabs.list', {})).tabs[0]?.debugging).toBe(true)

      // A later retry succeeds cleanly without leaving the tab stuck.
      fake.hooks.connectOverCDP = null
      await here.link.request('devtools', { tabId: tab.id })
      expect((await here.link.request('tabs.list', {})).tabs[0]?.debugging).toBe(false)
    } finally {
      errorLog.mockRestore()
    }
  })

  it('closes the new browser and proxy if the restored browser has no page', async () => {
    const here = await join(machine('local'))
    const { tab } = await here.link.request('tabs.open', {})
    const contents = contentsOf(tab.id)
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await here.link.request('devtools', { tabId: tab.id })
      const emptyBrowser = { contexts: () => [{ pages: () => [] }], close: vi.fn(async () => {}) }
      fake.hooks.connectOverCDP = async () => emptyBrowser
      contents.closeDevTools()
      await vi.waitFor(() => expect(fake.proxies[1]?.close).toHaveBeenCalledOnce())
      expect(emptyBrowser.close).toHaveBeenCalledOnce()
      expect((await here.link.request('tabs.list', {})).tabs[0]?.debugging).toBe(true)
    } finally {
      errorLog.mockRestore()
    }
  })

  it('releases the new browser and proxy if the tab closes mid-restore', async () => {
    const here = await join(machine('local'))
    const { tab } = await here.link.request('tabs.open', {})
    const contents = contentsOf(tab.id)
    await here.link.request('devtools', { tabId: tab.id })

    let finishConnect: () => void = () => {}
    const restoredBrowser = { contexts: () => [{ pages: () => [fake.pageOf(String(contents.id))] }], close: vi.fn(async () => {}) }
    fake.hooks.connectOverCDP = () => new Promise((resolve) => {
      finishConnect = () => resolve(restoredBrowser)
    })
    contents.closeDevTools()
    await vi.waitFor(() => expect(fake.proxies).toHaveLength(2))
    await here.link.request('tabs.close', { tabId: tab.id })
    finishConnect()
    await vi.waitFor(() => expect(fake.proxies[1]?.close).toHaveBeenCalledOnce())
    expect(restoredBrowser.close).toHaveBeenCalledOnce()
  })
})

describe('shutdown teardown timeout', () => {
  it('finishes shutdown and cleans up resources when browser.close hangs', async () => {
    const here = await join(machine('local'))
    const { tab } = await here.link.request('tabs.open', {})
    const contents = contentsOf(tab.id)
    const proxy = fake.proxies[0]
    expect(existsSync(hostFile)).toBe(true)

    fake.hooks.browserClose = () => new Promise<void>(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let finished = false
    const ending = host.shutdown().then(() => { finished = true })
    await vi.advanceTimersByTimeAsync(3_900)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await ending
    expect(finished).toBe(true)
    expect(proxy?.close).toHaveBeenCalledOnce()
    expect(contents.isDestroyed()).toBe(true)
    expect(existsSync(hostFile)).toBe(false)
  })

  it('finishes shutdown and removes the host file when server.close hangs', async () => {
    await host.connect(machine('local'))
    expect(existsSync(hostFile)).toBe(true)

    fake.hooks.hangServerClose = true
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let finished = false
    const ending = host.shutdown().then(() => { finished = true })
    await vi.advanceTimersByTimeAsync(3_900)
    expect(finished).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    await ending
    expect(finished).toBe(true)
    expect(existsSync(hostFile)).toBe(false)
  })
})
