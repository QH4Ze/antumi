import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { setLocale } from '../i18n'
import { useMenuTip } from '../menu-tip'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { renderToStaticMarkup } from '../test-host'
import { useWindow } from '../window-store'
import { MenuTip } from './MenuTip'
import { toggleSidebar } from './WindowBrand'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

// Rendered to markup, a store reads as it is now rather than as it began. Both forms of create.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live<T> }
})

const shown = () => renderToStaticMarkup(createElement(MenuTip, { onCollapse: toggleSidebar })).includes('menu-tip')
const dismissed = { ...DEFAULT_PREFERENCES.setup, status: 'dismissed' as const }

beforeEach(() => {
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES, setup: dismissed }, true)
  useMenuTip.setState({ due: true })
  setLocale('zh-CN')
})

describe('MenuTip', () => {
  it('tells someone with the menu expanded', () => {
    expect(shown()).toBe(true)
  })

  it('waits for enough days of use', () => {
    useMenuTip.setState({ due: false })
    expect(shown()).toBe(false)
  })

  it('waits for the first-launch guide to be over', () => {
    for (const status of ['new', 'active'] as const) {
      usePreferences.setState({ setup: { ...dismissed, status } })
      expect(shown()).toBe(false)
    }
    usePreferences.setState({ setup: { ...dismissed, status: 'complete' } })
    expect(shown()).toBe(true)
  })

  it('does not come back once the menu has been collapsed', () => {
    toggleSidebar()
    toggleSidebar()
    expect(usePreferences.getState()).toMatchObject({ sidebarMenuCollapsed: false, menuTipDone: true })
    expect(shown()).toBe(false)
  })

  it('is left unanswered by the market menu\'s own switch', () => {
    useWindow.setState({ marketOpen: true })
    toggleSidebar()
    expect(usePreferences.getState().menuTipDone).toBe(false)
    expect(shown()).toBe(false)
  })
})
