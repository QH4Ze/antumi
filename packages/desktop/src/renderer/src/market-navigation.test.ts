import './test-dom'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { SidebarNavigation } from './components/SidebarNavigation'
import { toggleSidebar } from './components/WindowBrand'
import { openConversationDraft, selectConversation, selectTask, setInboxOpen, visibleConversationIds } from './core-store'
import { escapesMarket } from './panel-shortcuts'
import { DEFAULT_PREFERENCES, usePreferences } from './preferences'
import { renderToStaticMarkup, seedConversation, testCore, TEST_HOST } from './test-host'
import { closeMarket, openMarket, openOverview, openPluginPage, setMarketFocused, setRoutinesOpen, setSettingsOpen, setWorktreesOpen, toggleFilesPanel, useWindow } from './window-store'

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const now = () => useWindow.getState()

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(DEFAULT_PREFERENCES, true)
  seedConversation('chat')
})
afterEach(() => vi.unstubAllGlobals())

describe('leaving the market', () => {
  it('finds the conversation and the panels beside it as they were', () => {
    selectConversation('chat')
    toggleFilesPanel()
    openMarket()
    expect(now()).toMatchObject({ marketOpen: true, filesPanelOpen: false, utilityPanelOrder: [] })
    closeMarket()
    expect(now()).toMatchObject({ marketOpen: false, section: 'conversations', selectedConversationId: 'chat', filesPanelOpen: true, utilityPanelOrder: ['files'] })
  })

  it('brings the inspector back too, and does the same through the conversations entry', () => {
    selectConversation('chat')
    useWindow.setState({ conversationInspectorOpen: true })
    openMarket()
    expect(now().conversationInspectorOpen).toBe(false)
    selectConversation('chat')
    expect(now()).toMatchObject({ marketOpen: false, conversationInspectorOpen: true })
  })

  it('leaves a panel in its own window where it has gone', () => {
    selectConversation('chat')
    toggleFilesPanel()
    openMarket()
    useWindow.setState({ panelWindows: ['files'] })
    closeMarket()
    expect(now()).toMatchObject({ filesPanelOpen: false, utilityPanelOrder: [] })
  })

  it('keeps an unsent draft and its projects', () => {
    openConversationDraft(TEST_HOST, ['/repo'])
    const { conversationDraftProjects } = now()
    openMarket()
    closeMarket()
    expect(now()).toMatchObject({ conversationDraft: true, section: 'conversations' })
    expect(now().conversationDraftProjects).toBe(conversationDraftProjects)
  })

  it('goes back to a plugin page, which stays chosen meanwhile', () => {
    openPluginPage(TEST_HOST, 'acme.forum', 'forum')
    openMarket()
    expect(now().pluginPage).toEqual({ host: TEST_HOST, plugin: 'acme.forum', page: 'forum' })
    closeMarket()
    expect(now()).toMatchObject({ section: 'plugin', marketOpen: false, pluginPage: { plugin: 'acme.forum', page: 'forum' } })
  })

  it('returns to the plugin settings it was opened from', () => {
    selectConversation('chat')
    setSettingsOpen(true, 'plugins')
    openMarket()
    expect(now()).toMatchObject({ marketOpen: true, settingsOpen: false })
    closeMarket()
    expect(now()).toMatchObject({ marketOpen: false, settingsOpen: true, settingsSection: 'plugins', selectedConversationId: 'chat' })
  })

  it('still has its way back after the settings were open over it', () => {
    openOverview()
    openMarket()
    setSettingsOpen(true, 'plugins')
    openMarket()
    expect(now()).toMatchObject({ marketOpen: true, settingsOpen: false })
    closeMarket()
    expect(now()).toMatchObject({ settingsOpen: false, overviewOpen: true })
  })

  it.each([
    ['task board', () => selectTask(null)], ['conversation', () => selectConversation('chat')], ['draft', () => openConversationDraft(TEST_HOST)],
    ['overview', () => openOverview()], ['inbox', () => setInboxOpen(true)], ['routines', () => setRoutinesOpen(true)],
    ['worktrees', () => setWorktreesOpen(true)], ['plugin page', () => openPluginPage(TEST_HOST, 'acme.forum', 'forum')]
  ])('is what opening the %s does', (_label, open) => {
    openMarket()
    open()
    expect(now().marketOpen).toBe(false)
  })
})

describe('the market over the window', () => {
  it('hides the conversation under it, so nothing there counts as read', () => {
    selectConversation('chat')
    expect([...visibleConversationIds(now(), testCore.getState(), [])]).toEqual(['chat'])
    openMarket()
    expect([...visibleConversationIds(now(), testCore.getState(), [])]).toEqual([])
  })

  it('shows its menu as icons, named on request, without touching the user’s own choice', () => {
    openMarket()
    expect(now().marketMenuWide).toBe(false)
    toggleSidebar()
    expect(now().marketMenuWide).toBe(true)
    expect(usePreferences.getState().sidebarMenuCollapsed).toBe(DEFAULT_PREFERENCES.sidebarMenuCollapsed)
    closeMarket()
    openMarket()
    expect(now().marketMenuWide).toBe(false)
  })

  it('has its entry last in the menu, over the status bar, and marks only it as open', () => {
    openOverview()
    const menu = () => renderToStaticMarkup(createElement(SidebarNavigation))
    expect(menu()).toMatch(/sidebar-market"[^>]*aria-current="false"/)
    openMarket()
    expect(menu().match(/aria-current="true"/g)).toHaveLength(1)
    expect(menu()).toMatch(/sidebar-market" aria-current="true"[^]*<\/button><\/div><\/nav>$/)
  })
})

describe('Esc in the market', () => {
  const press = (defaultPrevented = false) => escapesMarket({ defaultPrevented, target: null })

  it('gives the window back first, then leaves', () => {
    selectConversation('chat')
    openMarket()
    setMarketFocused(true)
    expect(press()).toBe(true)
    expect(now()).toMatchObject({ marketOpen: true, marketFocused: false })
    expect(press()).toBe(true)
    expect(now()).toMatchObject({ marketOpen: false, selectedConversationId: 'chat' })
    expect(press()).toBe(false)
  })

  it('is left to what took it, and to what lies over the market', () => {
    openMarket()
    setMarketFocused(true)
    expect(press(true)).toBe(false)
    useWindow.setState({ search: 'all' })
    expect(press()).toBe(false)
    useWindow.setState({ search: null })
    setSettingsOpen(true)
    expect(press()).toBe(false)
    expect(now().marketFocused).toBe(true)
  })
})
