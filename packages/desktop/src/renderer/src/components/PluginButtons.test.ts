import { createElement } from 'react'
import type { StateCreator } from 'zustand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRpcClient, type PluginInfo, type RpcConnection } from '@antumi/protocol'
import { runningKey, usePluginCommandRuns } from '../plugin-command-run'
import { PluginButtons } from './PluginButtons'
import { TEST_HOST, testCore, renderToStaticMarkup } from '../test-host'
import { useHostPreferences } from '../host-preferences'

vi.mock('zustand', async (load) => {
  const zustand = await load<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const plugin = (id: string, commands: string[]): PluginInfo => ({
  id, name: id.toUpperCase(), version: '1.0.0', enabled: true, sources: [], pages: [], versions: ['1.0.0'], origin: { kind: 'local', path: '/x' }, problem: null,
  commands: commands.map((command) => ({ id: command, title: command })), menus: { titlebar: commands, composer: commands }
})
const show = (plugins: PluginInfo[], features = ['plugin-commands']) => {
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features, close() {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, plugins })
  return renderToStaticMarkup(createElement(PluginButtons, { place: 'titlebar' }))
}

beforeEach(() => {
  usePluginCommandRuns.setState({ running: {}, byInput: {}, notice: null })
  useHostPreferences.of(TEST_HOST).setState({ hiddenPluginButtons: [] })
})

describe('PluginButtons', () => {
  it('draws nothing without a plugin that has any, or on a core without commands', () => {
    expect(show([])).toBe('')
    expect(show([plugin('a', [])])).toBe('')
    expect(show([plugin('a', ['sync'])], [])).toBe('')
  })

  it('names the command and its plugin, and has no menu for one button', () => {
    const html = show([plugin('a', ['sync'])])
    expect(html).toContain('aria-label="sync（A）"')
    expect(html).not.toContain('aria-haspopup')
  })

  it('says once the name a plugin shares with its command', () => {
    const html = show([{ ...plugin('a', ['sync']), name: 'sync' }])
    expect(html).toContain('aria-label="sync" ')
    expect(html).toContain('data-tooltip="sync"')
  })

  it('has a menu for a narrow window from two buttons on, and always once they do not fit', () => {
    expect(show([plugin('a', ['one', 'two'])])).toContain('data-narrow-only=""')
    const many = show([plugin('a', ['one', 'two']), plugin('b', ['one', 'two'])])
    expect(many).toContain('aria-haspopup="menu"')
    expect(many).not.toContain('data-narrow-only')
  })

  it('shows a running command as busy', () => {
    usePluginCommandRuns.setState({ running: { [runningKey(TEST_HOST, 'a', 'sync')]: 'sync' } })
    const html = show([plugin('a', ['sync'])])
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('chat-spinner')
  })

  it('leaves out a plugin whose buttons the user put away', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenPluginButtons: ['a'] })
    expect(show([plugin('a', ['sync'])])).toBe('')
  })
})
