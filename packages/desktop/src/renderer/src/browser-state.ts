import { createContext, useEffect, useMemo, useState } from 'react'
import { isBrowserTool, type AgentKind, type AgentProfile, type BrowserTab, type RpcConnection } from '@antumi/protocol'
import { perform, showBrowserTab, useCore, type CoreState, useWindowAndCore, useHostKey } from './core-store'
import { maximizedUtilityPanel, showBrowserPanel, useWindow, type WindowState } from './window-store'
import { urlPath } from './file-links'
import { usePreferences } from './preferences'
import { browserHomepage } from './desktop-bridge'
import { t } from './i18n'
import { coreOf, perHost } from './hosts'
import type { HostKey } from '../../shared/backend-location'
import { createPerHostStore } from './per-host-store'

// Browser tabs as core reports them while a view watches: a conversation's under its id, the
// user's own under USER_TABS, every tab there is under ALL_TABS (the detached window's scope); and
// which one each scope's live view shows.
type BrowserTabs = { tabs: BrowserTab[]; selectedId: string | null }
export const USER_TABS = 'user'
export const ALL_TABS = '*'
export const useBrowserTabs = createPerHostStore<Record<string, BrowserTabs>>(() => ({}))
export const ChatBrowserTabs = createContext<readonly BrowserTab[] | undefined>(undefined)

// One watch per chat, shared by every historical browser card without opening the browser panel.
export function useWatchBrowserTabs(conversationId: string | null): readonly BrowserTab[] | undefined {
  const host = useHostKey()
  const rpc = useCore((state) => state.rpc)
  const tabs = useBrowserTabs((state) => conversationId ? state[conversationId]?.tabs : undefined)
  const [known, setKnown] = useState<{ rpc: RpcConnection; id: string } | null>(null)
  useEffect(() => {
    if (!rpc || !conversationId || !rpc.features.includes('browser')) return
    let current = true
    let changed = false
    const off = rpc.on('browser.tabsChanged', ({ conversationId: id, tabs: next }) => {
      if (id !== conversationId) return
      changed = true
      receiveBrowserTabs(host, id, next)
      setKnown({ rpc, id })
    })
    void rpc.call('browser.watch', { conversationId }).then((next) => {
      if (!current) return
      if (!changed) receiveBrowserTabs(host, conversationId, next)
      setKnown({ rpc, id: conversationId })
    }).catch(() => {})
    return () => {
      current = false
      off()
      void rpc.call('browser.unwatch', { conversationId }).catch(() => {})
    }
  }, [rpc, conversationId, host])
  return known?.rpc === rpc && known?.id === conversationId ? tabs : undefined
}

function scopeOf(conversationId: string | null): string {
  return conversationId ?? USER_TABS
}

export function browserPanelScope(w: WindowState, s: Pick<CoreState, 'tasks'>): string {
  if (w.settingsOpen || w.marketOpen || w.worktreesOpen || w.routinesOpen || w.overviewOpen || w.inboxOpen) return USER_TABS
  if (w.section === 'conversations') return w.conversationDraft ? USER_TABS : scopeOf(w.selectedConversationId)
  if (w.section !== 'tasks' || !w.selectedId) return USER_TABS
  return scopeOf((w.view === 'chat' ? w.taskMemberConversationId : null) ?? s.tasks[w.selectedId]?.conversationId ?? null)
}

// That of what is on screen now.
export function followedBrowserScope(host: HostKey | null): string {
  return browserPanelScope(useWindow.getState(), coreOf(host).getState())
}

// A tab asked for by name whose chat is not the one on screen (a port of another chat, a helper's
// page): the dock shows that chat's tabs until the user moves on.
type BrowserDetour = { scope: string; from: string }
export const useBrowserDetour = createPerHostStore<{ detour: BrowserDetour | null }>(() => ({ detour: null }))
const detours = perHost((): { end: (() => void) | null } => ({ end: null }))

function detour(host: HostKey, scope: string, from: string): void {
  if (followedBrowserScope(host) !== from) return
  useBrowserDetour.of(host).setState({ detour: { scope, from } })
  const current = detours(host)
  if (current.end) return
  const moved = () => {
    if (followedBrowserScope(host) === useBrowserDetour.of(host).getState().detour?.from) return
    useBrowserDetour.of(host).setState({ detour: null })
    current.end?.()
    current.end = null
  }
  const offWindow = useWindow.subscribe(moved)
  const offCore = coreOf(host).subscribe(moved)
  current.end = () => { offWindow(); offCore() }
}

// The scope the dock shows: the chat on screen's, or the one a detour lent it.
export function dockScope(w: WindowState, s: Pick<CoreState, 'tasks'>, lent: BrowserDetour | null): string {
  const followed = browserPanelScope(w, s)
  return lent?.from === followed ? lent.scope : followed
}

export function useDockScope(): string {
  const lent = useBrowserDetour((s) => s.detour)
  return useWindowAndCore((w, s) => dockScope(w, s, lent))
}

// Whether the dock is showing this scope right now: the chat it follows, with the browser panel up
// and the browser not in a window of its own. Only the tab the user is looking at is worth keeping
// when the chat's first tab arrives.
function dockShowing(host: HostKey, scope: string): boolean {
  const w = useWindow.getState()
  const maximized = maximizedUtilityPanel(w)
  return w.browserPanelOpen && !w.panelWindows.includes('browser')
    && (!maximized || maximized === 'browser') && dockScope(w, coreOf(host).getState(), useBrowserDetour.of(host).getState().detour) === scope
}

// Every tab, grouped by owner, with the scope of all kept in step.
function withAll(host: HostKey, state: Record<string, BrowserTabs>): Record<string, BrowserTabs> {
  const all = Object.entries(state).filter(([key]) => key !== ALL_TABS).flatMap(([, each]) => each.tabs)
  const wanted = wantedOf(host)
  const awaited = wantedAmong(wanted.focus, all)
  const next = selectAfter(state[ALL_TABS], all)
  const scopes: Record<string, BrowserTabs> = { ...state, [ALL_TABS]: next }
  if (awaited && wanted.focus) {
    const scope = showScope(host, wanted.focus, awaited)
    wanted.focus = null
    return chooseTab(scopes, scope, awaited.id)
  }
  return scopes
}

// The selection stays where it was while that tab is open; otherwise the one the agent last used,
// else the newest. An empty list has no tab to keep, so the scope falls back on the user's own.
export function selectAfter(current: BrowserTabs | undefined, tabs: readonly BrowserTab[], personalTabs: readonly BrowserTab[] = []): BrowserTabs {
  const selected = current?.selectedId
  const kept = selected && tabs.length > 0 && (tabs.some((tab) => tab.id === selected) || personalTabs.some((tab) => tab.id === selected)) ? selected : null
  return { tabs: [...tabs], selectedId: kept ?? tabs.find((tab) => tab.active)?.id ?? tabs.at(-1)?.id ?? null }
}

// Which scope shows which tab, and the user's own selection kept in step: the tab picked in a chat is
// the one the next chat without tabs of its own shows.
function chooseTab(state: Record<string, BrowserTabs>, scope: string, tabId: string | null): Record<string, BrowserTabs> {
  const next: Record<string, BrowserTabs> = { ...state, [scope]: { tabs: state[scope]?.tabs ?? [], selectedId: tabId } }
  const personal = state[USER_TABS]
  if (tabId && scope !== USER_TABS && personal?.tabs.some((tab) => tab.id === tabId)) {
    next[USER_TABS] = { tabs: personal.tabs, selectedId: tabId }
  }
  return next
}

export function receiveBrowserTabs(host: HostKey, conversationId: string | null, tabs: readonly BrowserTab[]): void {
  const scope = scopeOf(conversationId)
  useBrowserTabs.of(host).setState((s) => {
    const shown = shownTabs(s, scope, dockShowing(host, scope))
    const next = { ...s, [scope]: selectAfter(shown, tabs, conversationId ? s[USER_TABS]?.tabs : undefined) }
    if (!conversationId) {
      for (const [key, each] of Object.entries(s)) {
        if (key !== USER_TABS && key !== ALL_TABS) next[key] = selectAfter(each, each.tabs, tabs)
      }
    }
    return withAll(host, next)
  })
}

// Everything at once, as watchAll answers: each owner's tabs replace what was known of them.
export function receiveAllBrowserTabs(host: HostKey, tabs: readonly BrowserTab[]): void {
  useBrowserTabs.of(host).setState((s) => {
    const groups = new Map<string, BrowserTab[]>()
    for (const tab of tabs) {
      const scope = scopeOf(tab.conversationId)
      const group = groups.get(scope)
      if (group) group.push(tab)
      else groups.set(scope, [tab])
    }
    const next: Record<string, BrowserTabs> = {}
    for (const scope of new Set([...Object.keys(s), ...groups.keys()])) {
      if (scope !== ALL_TABS) next[scope] = selectAfter(shownTabs(s, scope, dockShowing(host, scope)), groups.get(scope) ?? [], scope === USER_TABS ? undefined : groups.get(USER_TABS))
    }
    return withAll(host, { ...next, ...(s[ALL_TABS] ? { [ALL_TABS]: s[ALL_TABS] } : {}) })
  })
}

export function selectBrowserTab(host: HostKey, scope: string, tabId: string | null): void {
  useBrowserTabs.of(host).setState((s) => chooseTab(s, scope, tabId))
}

const NO_TABS: BrowserTabs = { tabs: [], selectedId: null }

// What the dock shows for a scope: its own tabs, then the user's own. A chat without tabs of
// its own keeps showing one the user opened; ALL_TABS and USER_TABS already hold every tab.
export function dockTabs(state: Record<string, BrowserTabs>, scope: string): BrowserTabs {
  const own = state[scope] ?? NO_TABS
  const personal = scope === ALL_TABS || scope === USER_TABS ? NO_TABS : state[USER_TABS] ?? NO_TABS
  return {
    tabs: [...own.tabs, ...personal.tabs],
    selectedId: own.selectedId
      ?? own.tabs.find((tab) => tab.active)?.id
      ?? own.tabs.at(-1)?.id
      ?? personal.selectedId
      ?? personal.tabs.find((tab) => tab.active)?.id
      ?? personal.tabs.at(-1)?.id
      ?? null
  }
}

// A chat with no tabs of its own shows one of the user's. While the dock shows that chat, carry
// the shown tab's id as the selection (it can be a personal tab, absent from this scope's own
// tabs), so the agent's first tab joins the strip without pulling the panel off the page. A chat
// the dock is not showing follows its own tabs.
function shownTabs(state: Record<string, BrowserTabs>, scope: string, shown: boolean): BrowserTabs | undefined {
  const own = state[scope]
  if (!shown || (own && own.tabs.length > 0)) return own
  return { tabs: [], selectedId: dockTabs(state, scope).selectedId }
}

export function useBrowserPanelTabs(scope: string): BrowserTabs {
  const state = useBrowserTabs()
  return useMemo(() => dockTabs(state, scope), [state, scope])
}

// How many tabs the panel would show, for its button; its own window shows every one.
export function useBrowserTabCount(windowed: boolean): number {
  const docked = useDockScope()
  return useBrowserTabs((state) => dockTabs(state, windowed ? ALL_TABS : docked).tabs.length)
}

// What the panel should show once it knows the tabs: a conversation's own, or one tab by id,
// asked for before the list has arrived (the panel just opened, or the tab is being made).
type BrowserFocus = { conversationId: string } | { tabId: string; scope: string }
const wantedOf = perHost((): { focus: BrowserFocus | null } => ({ focus: null }))

function focusScope(want: BrowserFocus, tab: BrowserTab): string {
  if ('conversationId' in want || want.scope === ALL_TABS) return ALL_TABS
  return tab.conversationId ?? want.scope
}

function showScope(host: HostKey, want: BrowserFocus, tab: BrowserTab): string {
  const scope = focusScope(want, tab)
  if ('scope' in want && want.scope !== ALL_TABS && scope !== want.scope) detour(host, scope, want.scope)
  return scope
}

function wantedAmong(wanted: BrowserFocus | null, tabs: readonly BrowserTab[]): BrowserTab | undefined {
  if (!wanted) return undefined
  if ('tabId' in wanted) {
    const id = wanted.tabId
    return tabs.find((tab) => tab.id === id)
  }
  const conversationId = wanted.conversationId
  const own = tabs.filter((tab) => tab.conversationId === conversationId)
  return own.find((tab) => tab.active) ?? own.at(-1)
}

function focus(host: HostKey, want: BrowserFocus): void {
  const wanted = wantedOf(host)
  wanted.focus = want
  const found = wantedAmong(want, useBrowserTabs.of(host).getState()[ALL_TABS]?.tabs ?? [])
  if (found) {
    wanted.focus = null
    selectBrowserTab(host, showScope(host, want, found), found.id)
  }
}

export function focusBrowserConversation(host: HostKey, conversationId: string): void {
  focus(host, { conversationId })
}

export function focusBrowserTab(host: HostKey | null, tabId: string, scope = followedBrowserScope(host)): void {
  if (host) focus(host, { tabId, scope })
}

// Only tabs the user starts without an address inherit the local browser's homepage.
export async function openUserBrowserTab(host: HostKey, scope = followedBrowserScope(host), url?: string): Promise<void> {
  const target = url ?? await browserHomepage()
  const opened = await perform(host, (rpc) => rpc.call('browser.newTab', target ? { url: target } : {}))
  if (opened) focusBrowserTab(host, opened.id, scope)
}

// A file URL for an absolute path.
export function fileUrl(path: string): string {
  return `file://${urlPath(path)}`
}

// Opens a file the agent wrote as a tab of its conversation (the user's own without one), with the
// panel up on it: the page then runs as a page of its own, full size, and the agent's browser tools
// see it too. A tab already showing it is reloaded instead, so a page opened again is the file as it
// stands now. Core lets a connection open tabs only while it watches them, which the panel does once
// it is up; asking here as well spares waiting for it, and answers with the tabs there are. The host
// comes from the caller, as a conversation read in a chat platform's record is in no host's list.
export async function openFileInBrowser(host: HostKey, path: string, conversationId: string | null): Promise<void> {
  showBrowserPanel(null)
  const url = fileUrl(path)
  const tab = await perform(host, async (rpc) => {
    const open = (await rpc.call('browser.watchAll', {})).find((each) => each.conversationId === conversationId && each.url === url)
    return open
      ? rpc.call('browser.userNavigate', { tabId: open.id, to: { history: 'reload' } })
      : rpc.call('browser.newTab', { ...(conversationId ? { conversationId } : {}), url })
  })
  if (!tab) return
  const scope = conversationId ?? followedBrowserScope(host)
  if (useWindow.getState().panelWindows.includes('browser')) showBrowserTab(host, tab.id, scope)
  else focusBrowserTab(host, tab.id, scope)
}

// A web page the user asked for from outside the browser (a link in a plugin's page), in a tab of
// their own with the panel up on it, as a port is opened. Without a browser in core it goes to the
// system's, as a link in a reply does.
export async function openWebPage(host: HostKey, url: string): Promise<void> {
  const scope = followedBrowserScope(host)
  if (!coreOf(host).getState().rpc?.features.includes('browser')) {
    window.open(url, '_blank', 'noreferrer')
    return
  }
  showBrowserPanel(null)
  const tab = await perform(host, async (rpc) => {
    await rpc.call('browser.watchAll', {})
    return rpc.call('browser.newTab', { url })
  })
  if (tab) {
    showBrowserTab(host, tab.id, scope)
    return
  }
  // A core that refused, or one that is not there, leaves the page nowhere to open. The Harmony shell
  // has no window of its own to try in, so the system's browser takes it; a desktop failure stays
  // visible as the error above rather than scattering the page.
  if (window.antumi?.platform === 'ohos') window.open(url, '_blank', 'noreferrer')
}

// Follows every tab while the browser panel is up.
export function useWatchAllBrowser(): void {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  useEffect(() => {
    if (!rpc) return
    let live = true
    void rpc.call('browser.watchAll', {}).then((tabs) => {
      if (live) receiveAllBrowserTabs(host, tabs)
    }).catch(() => {})
    return () => {
      live = false
      void rpc.call('browser.unwatchAll', {}).catch(() => {})
    }
  }, [rpc, host])
}

// The key of the first browser call under way, or null: the panel opens on it, once.
export function firstBrowserCall(items: readonly { kind: string; name?: string; status?: string; stageId: string; id: string }[]): string | null {
  const found = items.find((item) => item.kind === 'tool' && item.name !== undefined && isBrowserTool(item.name) && item.status === 'running')
  return found ? `${found.stageId}/${found.id}` : null
}

// Whether the panel should open on its own for that call, as the user prefers.
export function shouldOpenBrowser(): boolean {
  return usePreferences.getState().openBrowserOnTab
}

// Whose a tab or a visited page is, where everyone's show: a conversation by its title, the
// user's own by nothing.
// The agent of the conversation holding a tab, for its mark; null for a tab of the user's own.
export function useConversationAgents(): (conversationId: string | null) => AgentKind | null {
  const conversations = useCore((s) => s.conversations)
  const tasks = useCore((s) => s.tasks)
  return (conversationId) => {
    if (conversationId === null) return null
    return conversations[conversationId]?.agent ?? Object.values(tasks).find((each) => each.conversationId === conversationId)?.agent ?? null
  }
}

export function useConversationProfiles(): (conversationId: string | null) => AgentProfile | null {
  const conversations = useCore((s) => s.conversations)
  return (conversationId) => conversationId === null ? null : conversations[conversationId]?.profile ?? null
}

export function useConversationNames(): (conversationId: string | null) => string | null {
  const conversations = useCore((s) => s.conversations)
  const tasks = useCore((s) => s.tasks)
  return (conversationId) => {
    if (conversationId === null) return null
    const conversation = conversations[conversationId]
    if (conversation) return conversation.title
    const task = Object.values(tasks).find((each) => each.conversationId === conversationId)
    return task?.title ?? t('BrowserPanel.conversation')
  }
}
