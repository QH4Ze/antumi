import './test-dom'
import { createElement } from 'react'
import type { ComputerAwakeStatus } from '@antumi/protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import type { HostKey } from '../../shared/backend-location'
import { AwakeNotice } from './components/LaterHosts'
import { MarketEntry } from './components/MarketEntry'
import { StatusBar } from './components/StatusBar'
import { HostScope } from './host-scope'
import { coreOf, hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { renderToStaticMarkup } from './test-host'
import { tellHosts, told } from './test-hosts-told'
import { BOX, connected, fakeCore, HERE } from './test-two-hosts'
import { useWindow } from './window-store'

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const FEATURES = ['keep-awake']
const awake = (patch: Partial<ComputerAwakeStatus> = {}): ComputerAwakeStatus => ({ mode: 'auto', active: false, supported: true, workingAgents: 0, scheduledRuns: 0, problem: null, ...patch })
const inFront = (host: HostKey, element: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(HostScope, { host }, element))
const bar = (host: HostKey) => inFront(host, createElement(StatusBar, { panelsInTitleBar: true }))

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  connected(HERE, { rpc: fakeCore({}, FEATURES).rpc, awake: awake() })
  connected(BOX, { rpc: fakeCore({}, FEATURES).rpc, awake: awake({ problem: 'awake assertion exited (1)' }) })
  tellHosts(told(HERE), told(BOX))
})
afterEach(() => {
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

describe('keeping awake', () => {
  it('is of this computer whichever is in front, and says so', () => {
    for (const host of [HERE, BOX]) {
      expect(bar(host)).toMatch(/aria-label="Keep awake: [^"]* · This computer"/)
      expect(bar(host)).not.toContain('assertion')
    }
  })

  it('is not offered for a server', () => {
    removeHost(HERE)
    expect(bar(BOX)).not.toMatch(/[Kk]eep(ing)? awake|assertion/)
    expect(inFront(BOX, createElement(AwakeNotice, { mode: 'on', children: () => 'asleep' }))).toBe('')
  })

  it('says plainly that this computer could not be kept awake', () => {
    removeHost(BOX)
    connected(HERE, { rpc: fakeCore({}, FEATURES).rpc, awake: awake({ problem: 'awake assertion exited (1)' }) })
    expect(bar(HERE)).toContain('aria-label="Couldn’t keep this computer awake"')
  })
})

describe('the plugin market', () => {
  const entry = () => renderToStaticMarkup(createElement(MarketEntry))

  it('is in the sidebar while any host has one or has yet to say', () => {
    connected(HERE, { rpc: fakeCore({}, []).rpc })
    connected(BOX, { rpc: fakeCore({}, ['plugin-market']).rpc })
    expect(entry()).toContain('sidebar-market')
    coreOf(BOX).setState({ rpc: null })
    expect(entry()).toContain('sidebar-market')
  })

  it('is left out once every host says it has none', () => {
    connected(HERE, { rpc: fakeCore({}, []).rpc })
    connected(BOX, { rpc: fakeCore({}, []).rpc })
    expect(entry()).toBe('')
  })
})
