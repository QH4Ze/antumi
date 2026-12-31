import { createElement } from 'react'
import type { StateCreator } from 'zustand'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginInfo, PluginPage } from '@antumi/protocol'
import type { HostKey } from '../../../shared/backend-location'
import { forgetPageBadges, receivePageBadges } from '../plugin-page-badges'
import { registerHost } from '../hosts'
import { useWindow } from '../window-store'
import { PluginPageEntries } from './PluginPageEntries'
import { renderToStaticMarkup } from '../test-host'

vi.mock('zustand', async (load) => {
  const zustand = await load<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const HERE: HostKey = 'local'
const BOX: HostKey = 'ssh:box'

const plugin = (id: string, pages: PluginPage[]): PluginInfo => ({
  id, name: id, version: '1.0.0', enabled: true, sources: [], pages, versions: ['1.0.0'], origin: { kind: 'local', path: '/x' }, problem: null
})
const page = (id: string, label: string, afterInbox?: boolean): PluginPage => ({ id, label, entry: `${id}/index.html`, ...(afterInbox ? { afterInbox } : {}) })
const badge = (plugin: string, page: string, count?: number, error?: boolean) => ({
  plugin, page, ...(count !== undefined ? { count } : {}), ...(error ? { error: true } : {}), at: 1
})

const local = registerHost(HERE)
const box = registerHost(BOX)
const setPlugins = (host: typeof local, plugins: PluginInfo[]) => host.setState({
  connection: 'connected',
  rpc: { features: ['plugin-pages'] } as never,
  plugins
})

beforeEach(() => {
  useWindow.setState(useWindow.getInitialState(), true)
  setPlugins(local, [])
  setPlugins(box, [])
  forgetPageBadges(HERE)
  forgetPageBadges(BOX)
})

describe('PluginPageEntries', () => {
  it('puts afterInbox pages in their own group in a stable plugin order, and keeps others in the original group', () => {
    setPlugins(local, [
      plugin('zeta.todo', [page('todo', '待办', true)]),
      plugin('yard.board', [page('board', '看板')]),
      plugin('acme.notes', [page('notes', '笔记')]),
      plugin('alpha.inbox', [page('queue', '队列', true)])
    ])
    const after = renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))
    expect(after.indexOf('队列')).toBeGreaterThanOrEqual(0)
    expect(after.indexOf('队列')).toBeLessThan(after.indexOf('待办'))
    expect(after).not.toContain('笔记')
    const usual = renderToStaticMarkup(createElement(PluginPageEntries))
    // Those that ask for nothing stay in the order core lists them in, not sorted.
    expect(usual.indexOf('看板')).toBeGreaterThanOrEqual(0)
    expect(usual.indexOf('看板')).toBeLessThan(usual.indexOf('笔记'))
    expect(usual).not.toContain('待办')
    expect(usual).not.toContain('队列')
  })

  it('shows the badge of the host the entry would open, never adding two hosts together', () => {
    useWindow.setState({ configurationHost: BOX })
    const plugins = [plugin('acme.todo', [page('todo', '待办', true)])]
    setPlugins(local, plugins)
    setPlugins(box, plugins)
    receivePageBadges(HERE, [badge('acme.todo', 'todo', 2)])
    receivePageBadges(BOX, [badge('acme.todo', 'todo', 5)])

    const onBox = renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))
    expect(onBox).toContain('aria-label="待办，5 项"')
    expect(onBox).toContain('inbox-entry-count')
    expect(onBox).not.toContain('7 项')
    expect(onBox).not.toContain('2 项')

    useWindow.setState({ configurationHost: HERE })
    const onHere = renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))
    expect(onHere).toContain('aria-label="待办，2 项"')
    expect(onHere).not.toContain('5 项')
  })

  it('shows an error mark and a readable name when collapsed, and hides a zero count', () => {
    setPlugins(local, [plugin('acme.todo', [page('todo', '待办', true)])])
    receivePageBadges(HERE, [badge('acme.todo', 'todo', undefined, true)])
    const html = renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))
    expect(html).toContain('aria-label="待办，有错误"')
    expect(html).toContain('inbox-entry-alert')
    expect(html).not.toContain('inbox-entry-count')

    receivePageBadges(HERE, [badge('acme.todo', 'todo', 4, true)])
    expect(renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))).toContain('aria-label="待办，4 项，有错误"')

    forgetPageBadges(HERE)
    const plain = renderToStaticMarkup(createElement(PluginPageEntries, { afterInbox: true }))
    expect(plain).toContain('aria-label="待办"')
    expect(plain).not.toContain('inbox-entry-count')
    expect(plain).not.toContain('inbox-entry-alert')
  })
})
