import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { agentSetupIdentity, createRpcClient, type Environment, type EnvironmentCheck, type EnvironmentTool, type ExternalSession } from '@antumi/protocol'
import { declineBringOver, useBringOver } from '../bring-over-controller'
import { useExternalSessions } from '../external-sessions'
import { setHostPreference } from '../host-preferences'
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { openSetup, updateSetup, useWelcoming } from '../setup-controller'
import { SetupProgress } from '../setup-progress'
import { testCore, TEST_HOST, renderToStaticMarkup } from '../test-host'
import { chat } from '../test-two-hosts'
import { openConversationDraft } from '../core-store'
import { openGuide, setSettingsOpen, useWindow } from '../window-store'
import { WelcomePage } from './WelcomePage'
import { WaitingScreen, type Patience, type WaitingFor } from './WelcomeWaiting'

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
vi.mock('./SessionTerminal', () => ({ SessionTerminal: () => null }))

const check = (tool: EnvironmentTool, signedIn: boolean | null, status: EnvironmentCheck['status'] = 'ok'): EnvironmentCheck => ({ tool, status, signedIn, version: '1.0.0', path: `/bin/${tool}` })
const environment = (...checks: EnvironmentCheck[]): Environment => ({ checks, checkedAt: 0, searchPath: [] })
const session: ExternalSession = { agent: 'codex', sessionId: 'a', cwd: '/work/shop', projectGroupPath: '/work/shop', title: 'Fix the CSV export', firstPrompt: 'fix it', startedAt: 0, updatedAt: Date.now(), status: 'new', conversationId: null, problem: null }
const orca = { id: 'orca', name: 'Orca', directory: '/orca' }
const render = () => renderToStaticMarkup(createElement(WelcomePage))
const primaries = (html: string) => html.match(/button primary/g)?.length ?? 0

beforeEach(() => {
  testCore.setState({
    ...testCore.getInitialState(), connection: 'connected', environment: environment(check('codex', true)), sources: [],
    rpc: { ...createRpcClient(() => {}), features: ['discussions', 'direct-agent-calls'], close() {}, closed: new Promise(() => {}) }
  }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES, setup: SetupProgress.parse({ status: 'active' }) }, true)
  useExternalSessions.of(TEST_HOST).setState({ sessions: [], sources: undefined, loading: false })
  useBringOver.of(TEST_HOST).setState({ ...useBringOver.of(TEST_HOST).getInitialState(), workbenches: [] }, true)
  setHostPreference(TEST_HOST, 'broughtOver', [])
  setHostPreference(TEST_HOST, 'disabledAgents', [])
  setLocale('zh-CN')
})

describe('a wait', () => {
  const wait = (what: WaitingFor, patience: Patience) => renderToStaticMarkup(createElement(WaitingScreen, { what, patience, onSkip: () => {} }))

  it('says why it goes on, and offers the way around it once it is long', () => {
    expect(wait('agents', 'usual')).toContain('正在看这台电脑上有哪些 Agent')
    expect(wait('agents', 'slow')).toContain('有的 Agent 回应比较慢')
    expect(wait('connection', 'slow')).toContain('还在启动')
    expect(wait('work', 'slow')).toContain('还在找')
    for (const what of ['connection', 'agents', 'work'] as const) {
      expect(wait(what, 'slow')).not.toContain('直接进入')
      expect(wait(what, 'long')).toContain('直接进入')
    }
  })

  it('shows marks only while agents are looked for, and never says one was found', () => {
    expect(wait('agents', 'long')).toContain('data-agent="claude"')
    expect(wait('agents', 'long')).not.toContain('已就绪')
    expect(wait('connection', 'long')).not.toContain('data-agent')
    expect(wait('work', 'long')).not.toContain('data-agent')
  })
})

describe('the agents screen', () => {
  it('waits for what is installed, with the way past it there from the start', () => {
    testCore.setState({ connection: 'connecting', environment: null })
    expect(render()).toContain('正在启动')
    expect(render()).toContain('直接进入')
    testCore.setState({ connection: 'connected' })
    expect(render()).toContain('正在看这台电脑上有哪些 Agent')
  })

  it('offers to sign in where a command does it, and a word of the user where it cannot be told', () => {
    testCore.setState({ environment: environment(check('codex', false), check('opencode', null)) })
    const html = render()
    expect(html).toContain('先准备好一个 Agent')
    expect(html).toContain('要登录')
    expect(html).toContain('>登录</button>')
    expect(html).toContain('没法确认，可能已经能用')
    expect(html).toContain('已经能用')
    expect(primaries(html)).toBe(0)
  })

  it('lists four at first, what is installed before what is not', () => {
    testCore.setState({ environment: environment(
      check('claude', null, 'missing'), check('codex', false), check('kimi', false), check('gemini', null, 'missing'), check('cursor', false), check('opencode', false), check('pi', false)
    ) })
    const html = render()
    expect(html.match(/class="welcome-agent"/g)).toHaveLength(4)
    expect(html).not.toContain('没安装')
    expect(html).toContain('显示另外 3 个')
    testCore.setState({ environment: environment(check('claude', null, 'missing'), check('codex', null, 'missing'), check('gemini', null, 'missing')) })
    const bare = render()
    expect(bare).toContain('Claude Code')
    expect(bare).toContain('Codex')
    expect(bare).toContain('显示另外 1 个')
  })

  it('goes on once the user says an agent works', () => {
    const unknown = environment(check('opencode', null))
    testCore.setState({ environment: unknown })
    expect(render()).toContain('先准备好一个 Agent')
    updateSetup({ agent: 'opencode', confirmed: agentSetupIdentity('opencode', unknown) })
    expect(render()).not.toContain('先准备好一个 Agent')
    // Counted as ready from then on, or there is no way back from among the agents.
    expect(render()).toContain('已就绪：OpenCode')
    expect(render().match(/welcome-ready-mark/g)).toHaveLength(1)
    expect(render()).toContain('要再准备好一个 Agent')
    testCore.setState({ environment: environment(check('opencode', null), check('codex', true)) })
    expect(render()).not.toContain('要再准备好一个 Agent')
  })
})

describe('the bring-over screen', () => {
  it('is one list with one button, and gone once declined', () => {
    useExternalSessions.of(TEST_HOST).setState({ sessions: null })
    expect(render()).toContain('正在查找这台电脑上之前的工作')
    useExternalSessions.of(TEST_HOST).setState({ sessions: ['a', 'b', 'c'].map((sessionId) => ({ ...session, sessionId })) })
    useBringOver.of(TEST_HOST).setState({ workbenches: [orca] })
    const html = render()
    expect(html).toContain('把之前的工作带过来')
    expect(html).toContain('你在 Orca 里的项目和最近的会话')
    expect(html).toContain('Codex 的历史')
    expect(html).toContain('1 个常用项目、3 个最近的会话')
    expect(primaries(html)).toBe(1)
    declineBringOver(TEST_HOST, [{ id: 'orca', name: 'Orca', agents: [], projects: null }])
    expect(render()).toContain('从一件事开始')
  })

  it('is not among the steps where there is nothing to bring', () => {
    expect(render()).not.toContain('带过来')
    expect(render()).toContain('从一件事开始')
  })
})

describe('the last screen', () => {
  it('shows who is ready by their marks, counting those past the eighth', () => {
    const many = ['claude', 'codex', 'opencode', 'cursor', 'gemini', 'kimi', 'pi', 'omp', 'dsh', 'kiro'] as const
    testCore.setState({ environment: environment(...many.map((tool) => check(tool, true))) })
    const html = render()
    expect(html.match(/welcome-ready-mark/g)).toHaveLength(8)
    expect(html).toContain('>+2</span>')
  })

  it('tells what came in and offers to go on with it', () => {
    updateSetup({ sessionChoice: 'resumed' })
    useBringOver.of(TEST_HOST).setState({ outcome: { projects: 2, sessions: 1, recent: [{ ...session, status: 'imported', conversationId: 'c1' }], setups: [{ name: 'Orca', count: 2 }], unread: [], missed: 0 } })
    const html = render()
    expect(html).toContain('带过来了：2 个项目、1 个会话')
    expect(html).toContain('接着聊')
    expect(html).toContain('Orca 里还有 2 个 setup 命令没带')
    expect(html.match(/data-done/g)).toHaveLength(2)
  })

  it('still has a way in when there is nothing left to suggest', () => {
    usePreferences.setState({ firstThingsHidden: true })
    const html = render()
    expect(html).toContain('准备好了')
    expect(html).toContain('开始使用')
    expect(primaries(html)).toBe(1)
  })
})

describe('when the page has the window', () => {
  let welcoming = false
  const Probe = () => { welcoming = useWelcoming(); return null }
  const shown = () => { renderToStaticMarkup(createElement(Probe)); return welcoming }

  it('is there from the first frame for a new user only', () => {
    usePreferences.setState({ setup: SetupProgress.parse({ status: 'new' }), guideSeen: false })
    expect(shown()).toBe(true)
    testCore.setState({ conversations: { c1: chat(1, 'Earlier') } })
    expect(shown()).toBe(false)
    testCore.setState({ conversations: {} })
    usePreferences.setState({ guideSeen: true })
    expect(shown()).toBe(false)
    for (const status of ['paused', 'complete', 'dismissed'] as const) {
      updateSetup({ status })
      expect(shown()).toBe(false)
    }
  })

  it('makes room for settings and the guide, and comes back after them', () => {
    expect(shown()).toBe(true)
    setSettingsOpen(true, 'agents')
    expect(shown()).toBe(false)
    setSettingsOpen(false)
    expect(shown()).toBe(true)
    openGuide()
    expect(shown()).toBe(false)
  })

  it('can be asked for from wherever the user is, keeping the agent chosen', () => {
    updateSetup({ status: 'paused', agent: 'codex' })
    openConversationDraft(TEST_HOST)
    openSetup()
    expect(shown()).toBe(true)
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, section: 'tasks', conversationDraft: false })
    expect(usePreferences.getState().setup.agent).toBe('codex')
  })
})
