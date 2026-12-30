import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { createRpcClient, type Environment } from '@antumi/protocol'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { insideTestHost, renderToStaticMarkup, seedConversation, testCore } from '../test-host'
import { useFirstThings } from '../use-first-things'
import { FirstThingsPanel } from './FirstThings'
import { ProjectPicker } from './ProjectPicker'

const env = (codex: boolean): Environment => ({ checks: [
  { tool: 'claude', status: 'ok', signedIn: true, version: '1.0.0', path: '/bin/claude' },
  { tool: 'codex', status: 'ok', signedIn: codex, version: '1.0.0', path: '/bin/codex' }
], checkedAt: 0, searchPath: [] })
const rpc = (...features: string[]) => ({ ...createRpcClient(() => {}), features, close() {}, closed: new Promise<void>(() => {}) })
const read = () => insideTestHost(useFirstThings)
const render = () => renderToStaticMarkup(createElement(FirstThingsPanel, { things: read().things }))

beforeEach(() => {
  testCore.setState({ ...testCore.getInitialState(), connection: 'connected', environment: env(true), rpc: rpc('direct-agent-calls', 'discussions') }, true)
  usePreferences.setState(DEFAULT_PREFERENCES, true)
  setLocale('zh-CN')
})

describe('FirstThings', () => {
  it('offers the four ways of handing work over, naming who reviews', () => {
    const html = render()
    expect(html.match(/class="first-thing"/g)).toHaveLength(4)
    for (const way of ['会话', '任务', '委派', '群聊']) expect(html).toContain(`>${way}<`)
    expect(html).toContain('让 Codex 审最近的改动')
    // Which project comes last, on the page a card opens.
    expect(html).not.toContain('添加项目')
  })

  it('has the picker say a project is the one thing left, until there is one', () => {
    const picker = (paths: string[], wanted?: { asked: number }) => renderToStaticMarkup(createElement(ProjectPicker, { projects: paths.map((path) => ({ path, worktreePath: null })), onChange() {}, compact: true, wanted }))
    expect(picker([], { asked: 0 })).toContain('先选一个项目')
    expect(picker([], { asked: 0 })).toContain('添加项目')
    expect(picker([])).not.toContain('先选一个项目')
  })

  it('says what is missing when no second agent is ready', () => {
    testCore.setState({ environment: env(false) })
    expect(render()).toContain('要再准备好一个 Agent')
  })

  it('leaves out what this core cannot do, and everything once put away or not connected', () => {
    testCore.setState({ rpc: rpc() })
    expect(read().things).toEqual(['understand', 'change'])
    testCore.setState({ connection: 'connecting' })
    expect(read()).toEqual({ things: [], newcomer: false })
    testCore.setState({ connection: 'connected' })
    usePreferences.setState({ firstThingsHidden: true })
    expect(read().things).toEqual([])
  })

  it('takes the user for a newcomer only until their first conversation', () => {
    expect(read().newcomer).toBe(true)
    seedConversation('a')
    expect(read().newcomer).toBe(false)
  })
})
