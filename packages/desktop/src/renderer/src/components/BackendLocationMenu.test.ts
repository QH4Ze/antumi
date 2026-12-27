import '../test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import type { ConnectedHost, HostKey } from '../../../shared/backend-location'
import { hostStatus } from '../backend-location-labels'
import { shownHosts, useShownHosts } from '../host-filter'
import { coreOf, removeHost } from '../hosts'
import { setLocale } from '../i18n'
import { usePreferences } from '../preferences'
import { container, elements, handler } from '../test-dom'
import { renderToStaticMarkup } from '../test-host'
import { tellHosts, told } from '../test-hosts-told'
import { BOX, connected, HERE } from '../test-two-hosts'
import { BackendLocationMenu, BackendLocationMenuItems } from './BackendLocationMenu'

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const again = told('ssh:other-alias', 'off', { on: true, sameAs: BOX })
const menu = () => renderToStaticMarkup(createElement(BackendLocationMenu))
beforeEach(() => setLocale('zh-CN'))
afterEach(() => tellHosts())

it('counts a computer once, however many ways it is reached', () => {
  tellHosts(told(HERE), told(BOX), again)
  expect(menu()).toContain('已连接 2/2')
  // The dot is for one that needs looking at.
  expect(menu()).not.toContain('agent-status-dot')
  tellHosts(told(HERE), told(BOX, 'interrupted'), again)
  expect(menu()).toContain('已连接 1/2')
  tellHosts(told(HERE, 'off', { on: false }), told(BOX), again)
  expect(menu()).toContain('服务器 dev@box.example.com')
})

it('says in its row which computer it is', () => {
  tellHosts(told(HERE), told(BOX), again)
  expect(hostStatus(again)).toBe('和「服务器 dev@box.example.com」是同一台电脑')
})

describe('the project and chat filter in the menu', () => {
  const NAS = told('ssh:nas', 'off', { on: false })
  const rows = (hidden: string[] = [], hosts = [told(HERE), told(BOX)]) =>
    renderToStaticMarkup(createElement(BackendLocationMenuItems, {
      hosts,
      filter: shownHosts([HERE, BOX], hidden),
      onOpen: () => {}
    }))
  const checked = (html: string) => [...html.matchAll(/role="menuitemcheckbox"[^>]*aria-checked="true"/g)]
  const unchecked = (html: string) => [...html.matchAll(/role="menuitemcheckbox"[^>]*aria-checked="false"/g)]

  beforeEach(() => {
    connected(HERE)
    connected(BOX)
    tellHosts(told(HERE), told(BOX))
    usePreferences.setState(usePreferences.getInitialState(), true)
  })
  afterEach(() => {
    removeHost(BOX)
    coreOf(HERE).setState({ attentionSummaryMode: null, rpc: null, connection: 'connecting' })
    tellHosts()
    usePreferences.setState(usePreferences.getInitialState(), true)
  })

  it('checks every computer by default, keeping each one’s state', () => {
    const html = rows()
    expect(html).toContain('筛选项目和会话')
    expect(html).toContain('全部电脑')
    expect(checked(html)).toHaveLength(3)
    expect(unchecked(html)).toHaveLength(0)
    expect(html.match(/已连接/g)).toHaveLength(2)
    expect(html).toContain('管理运行位置…')
  })

  it('shows only the computers checked, and lets the last one shown stay checked', () => {
    const html = rows([HERE])
    expect(checked(html)).toHaveLength(1)
    expect(unchecked(html)).toHaveLength(2)
    // The one still shown cannot be left out; the hidden one can be checked again.
    expect(html).toMatch(/aria-checked="true"[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*box/s)
    expect(html).not.toMatch(/aria-checked="false"[^>]*disabled=""/)
  })

  // The rows as drawn, and what clicking one opens in the settings.
  const drawn = (hosts: ConnectedHost[], listed: HostKey[]) => {
    const opened: (HostKey | null)[] = []
    const place = container()
    const root = createRoot(place.element)
    act(() => root.render(createElement(BackendLocationMenuItems, { hosts, filter: shownHosts(listed, []), onOpen: (host) => opened.push(host) })))
    const row = (text: string) => {
      const found = elements(place.node, (element) => element.getAttribute('role')?.startsWith('menuitem') === true && element.textContent.includes(text))[0]
      if (!found) throw new Error(`no row ${text}`)
      return found
    }
    return { opened, row, unmount: () => act(() => root.unmount()) }
  }

  it('opens the settings of one that has nothing to list', () => {
    const failed = told('ssh:broken', 'failed')
    const alias = told('ssh:other', 'up', { sameAs: BOX })
    const { opened, row, unmount } = drawn([told(HERE), told(BOX), NAS, failed, alias], [HERE, BOX])
    for (const text of ['nas', 'broken', '同一台电脑']) {
      expect(row(text).getAttribute('role')).toBe('menuitem')
      act(() => handler(row(text), 'onClick')({}))
    }
    expect(opened).toEqual([NAS.key, failed.key, alias.key])
    expect(usePreferences.getState().conversationHiddenHosts).toEqual([])
    unmount()
  })

  it('has nothing to filter while one computer is listed, and opens the settings of each', () => {
    const { opened, row, unmount } = drawn([told(HERE), NAS], [HERE])
    expect(() => row('全部电脑')).toThrow()
    act(() => handler(row('本机'), 'onClick')({}))
    act(() => handler(row('管理运行位置'), 'onClick')({}))
    expect(opened).toEqual([HERE, null])
    unmount()
  })

  it('toggles a computer as it is clicked', () => {
    function Harness() {
      const filter = useShownHosts('conversationHiddenHosts')
      return createElement(BackendLocationMenuItems, { hosts: [told(HERE), told(BOX)], filter, onOpen: () => {} })
    }
    const place = container()
    const root = createRoot(place.element)
    const draw = () => act(() => root.render(createElement(Harness)))
    const boxes = () => elements(place.node, (element) => element.getAttribute('role') === 'menuitemcheckbox')
    draw()
    const local = boxes().find((element) => element.textContent.includes('本机'))
    if (!local) throw new Error('no local row')
    act(() => handler(local, 'onClick')({}))
    expect(usePreferences.getState().conversationHiddenHosts).toEqual([HERE])
    draw()
    expect(boxes().find((element) => element.textContent.includes('全部电脑'))?.getAttribute('aria-checked')).toBe('false')
    expect(boxes().find((element) => element.textContent.includes('本机'))?.getAttribute('aria-checked')).toBe('false')
    // Clicking it again brings it back.
    const hidden = boxes().find((element) => element.textContent.includes('本机'))
    if (!hidden) throw new Error('no local row')
    act(() => handler(hidden, 'onClick')({}))
    expect(usePreferences.getState().conversationHiddenHosts).toEqual([])
    draw()
    expect(boxes().find((element) => element.textContent.includes('全部电脑'))?.getAttribute('aria-checked')).toBe('true')
    act(() => root.unmount())
  })
})
