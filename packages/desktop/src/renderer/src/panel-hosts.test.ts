import './test-dom'
import { createElement } from 'react'
import { PluginInfo } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { PanelKind } from '../../shared/panel-window'
import type { HostKey } from '../../shared/backend-location'
import { FrontScope } from './components/HostScopes'
import { PanelWindow } from './components/PanelWindow'
import { UtilityPanelDock } from './components/UtilityPanelDock'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { renderToStaticMarkup } from './test-host'
import { tellHosts, told } from './test-hosts-told'
import { BOX, connected, HERE } from './test-two-hosts'
import { pluginPanelKind, type UtilityPanelKind } from './utility-panel-order'
import { useWindow } from './window-store'

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

// Two projects with the same path look alike in a panel but for the computer it names.
const PLUGIN = pluginPanelKind('a.one', 'status')
const plugins = [PluginInfo.parse({
  id: 'a.one', name: 'One', version: '1.0.0', description: '', enabled: true, problem: null, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' },
  views: [{ id: 'status', slot: 'panel', title: 'Status', render: 'declarative' }]
})]
const DOCKED: readonly UtilityPanelKind[] = ['browser', 'terminal', 'ports', 'files', 'git', PLUGIN]
const CLOSED = { browser: false, terminal: false, ports: false, files: false, git: false, devices: false }
const dock = (kind: UtilityPanelKind) => renderToStaticMarkup(createElement(FrontScope, null, createElement(UtilityPanelDock, { open: { ...CLOSED, [kind]: true }, order: [kind] })))
const header = (page: string) => /<header class="terminal-panel-header.*?<\/header>/s.exec(page)?.[0] ?? ''
const named = (page: string) => /host-mark-name">([^<]*)</.exec(header(page))?.[1] ?? null
const front = (host: HostKey) => useWindow.setState({ lastHost: host })

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  connected(HERE, { plugins })
  connected(BOX, { plugins })
  tellHosts(told(HERE), told(BOX))
})
afterEach(() => {
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

describe.each([
  { place: 'the dock', kinds: DOCKED, draw: dock },
  { place: 'a window of its own', kinds: PanelKind.options, draw: (kind: UtilityPanelKind) => renderToStaticMarkup(createElement(PanelWindow, { kind: PanelKind.parse(kind) })) }
])('a panel in $place', ({ kinds, draw }) => {
  it.each(kinds)('names the computer its %s is of, by the lists\' rule', (kind) => {
    front(BOX)
    expect(named(draw(kind))).toBe('box')
    front(HERE)
    expect(header(draw(kind))).not.toBe('')
    expect(named(draw(kind))).toBeNull()
    removeHost(HERE)
    front(BOX)
    expect(named(draw(kind))).toBeNull()
  })
})
