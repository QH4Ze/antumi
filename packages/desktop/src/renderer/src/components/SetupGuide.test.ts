import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { agentSetupIdentity, ModelProvider, type Environment, type ExternalSession } from '@antumi/protocol'
import { openGuide, openOverview, setSettingsOpen, useWindow } from '../window-store'
import { useExternalSessions } from '../external-sessions'
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { useProviderProbes } from '../provider-probes'
import { openSetup, updateSetup } from '../setup-controller'
import { declineBringOver, useBringOver } from '../bring-over-controller'
import { setHostPreference } from '../host-preferences'
import { useFeatureTour } from '../feature-tour-controller'
import { SetupProgress } from '../setup-progress'
import { SetupGuide } from './SetupGuide'
import { ProviderPicker } from './ProviderPicker'
import { testCore, TEST_HOST, renderToStaticMarkup } from '../test-host'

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
vi.mock('./PetSprite', () => ({ usePetSkin: () => ({ render: () => createElement('span', { 'data-test-pet': true }) }) }))

const env = (signedIn: boolean | null, status: 'ok' | 'unknown' = 'ok'): Environment => ({ checks: [{ tool: 'codex', status, signedIn, version: '1.0.0', path: '/bin/codex' }], checkedAt: 0, searchPath: [] })
const codexProvider = ModelProvider.parse({ id: 'example', name: 'Example', preset: 'custom', anthropic: null, openai: { responsesUrl: 'https://api.example.com/v1', chatUrl: null }, models: [{ id: 'model', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'model', smallModel: 'model', agents: ['codex'], hasKey: true, revision: 2, createdAt: 0, updatedAt: 0 })
const session: ExternalSession = { agent: 'codex', sessionId: 'a', cwd: '/work/shop', projectGroupPath: '/work/shop', title: 'Fix the CSV export', firstPrompt: 'fix it', startedAt: 0, updatedAt: Date.now(), status: 'new', conversationId: null, problem: null }
const render = () => renderToStaticMarkup(createElement(SetupGuide))

beforeEach(() => {
  testCore.setState({ ...testCore.getInitialState(), connection: 'connected', environment: env(false), sources: [] }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES, petLevel: 'off', setup: SetupProgress.parse({ status: 'active' }) }, true)
  useProviderProbes.of(TEST_HOST).setState({ probes: {} })
  useExternalSessions.of(TEST_HOST).setState({ sessions: [], loading: false })
  useBringOver.of(TEST_HOST).setState(useBringOver.of(TEST_HOST).getInitialState(), true)
  useBringOver.of(TEST_HOST).setState({ workbenches: [] })
  setHostPreference(TEST_HOST, 'broughtOver', [])
  setLocale('zh-CN')
})

describe('ProviderPicker', () => {
  it('offers local configuration before any Antumi provider has been added', () => {
    const html = renderToStaticMarkup(createElement(ProviderPicker, { agent: 'codex', value: null, onChange: () => {} }))
    expect(html).toContain('aria-label="模型服务商：本机配置"')
  })

  it('can hide the picker until the current agent has a usable provider', () => {
    const renderPicker = (agent: 'codex' | 'claude') => renderToStaticMarkup(createElement(ProviderPicker, { agent, value: null, hideWhenLocalOnly: true, onChange: () => {} }))
    expect(renderPicker('codex')).toBe('')
    testCore.setState({ modelProviders: [{ ...codexProvider, hasKey: false }] })
    expect(renderPicker('codex')).toBe('')
    testCore.setState({ modelProviders: [codexProvider] })
    expect(renderPicker('claude')).toBe('')
    expect(renderPicker('codex')).toContain('aria-label="模型服务商：本机配置"')
  })

  it('shows a missing selected provider rather than relabeling it as local configuration', () => {
    const html = renderToStaticMarkup(createElement(ProviderPicker, { agent: 'codex', value: '00000000-0000-4000-8000-000000000123', hideWhenLocalOnly: true, onChange: () => {} }))
    expect(html).toContain('模型服务商不可用')
  })
})

describe('SetupGuide', () => {
  it('lets a native relay proceed without an official login or adding another provider', () => {
    const environment = env(true)
    environment.checks = environment.checks.map((check) => ({ ...check, authSource: 'native-provider' }))
    testCore.setState({ environment })
    const html = render()
    expect(html).toContain('要接入任务来源吗？')
    expect(html).not.toContain('codex login')
    expect(html).not.toContain('需要登录账号')
  })
  it('explains a proven sign-out without inviting the user to confirm an unknown state', () => {
    const html = render()
    expect(html).toContain('需要登录账号')
    expect(html).toContain('codex login')
    expect(html).toContain('打开外部智能体')
    expect(html).toContain('选择要使用的外部智能体')
    expect(html).not.toContain('已在外部智能体中配置')
    expect(html).not.toContain('data-test-pet')
    expect(html).not.toContain('开始第一条会话')
  })

  it('only accepts native confirmation when the account status, rather than the CLI, is unknown', () => {
    testCore.setState({ environment: env(null) })
    expect(render()).toContain('已在外部智能体中配置')
    testCore.setState({ environment: env(null, 'unknown') })
    expect(render()).not.toContain('已在外部智能体中配置')
  })

  it('keeps a confirmed native setup visibly unverified and goes directly to the source question', () => {
    const environment = env(null)
    testCore.setState({ environment })
    updateSetup({ confirmed: agentSetupIdentity('codex', environment) })
    const html = render()
    expect(html).toContain('原生配置由你确认')
    expect(html).toContain('尚未进行连接验证')
    expect(html).toContain('暂时不用')
  })

  it('persists pause, resume, and completion without generating a conversation', () => {
    updateSetup({ status: 'paused', agent: 'codex' })
    expect(render()).toBe('')
    openSetup()
    expect(usePreferences.getState().setup.agent).toBe('codex')
    expect(render()).toContain('检查使用环境')
    testCore.setState({ environment: env(true) })
    updateSetup({ sourceChoice: 'skip' })
    expect(render()).toContain('开始使用')
    updateSetup({ status: 'complete' })
    testCore.setState({ environment: env(false) })
    expect(render()).toBe('')
    expect(testCore.getState().conversations).toEqual({})
  })

  it('offers earlier work as one list with one button once the agent is ready, and moves on when declined', () => {
    testCore.setState({ environment: env(true) })
    useExternalSessions.of(TEST_HOST).setState({ sessions: null })
    expect(render()).toContain('正在查找这台电脑上之前的工作')
    useExternalSessions.of(TEST_HOST).setState({ sessions: ['a', 'b', 'c'].map((sessionId) => ({ ...session, sessionId })) })
    useBringOver.of(TEST_HOST).setState({ workbenches: [{ id: 'orca', name: 'Orca', directory: '/orca' }] })
    const html = render()
    expect(html).toContain('把之前的工作带过来')
    expect(html).toContain('Orca')
    expect(html).toContain('项目和最近的会话')
    expect(html).toContain('Codex 的历史')
    expect(html).toContain('1 个常用项目、3 个最近的会话')
    expect(html.match(/button primary/g)).toHaveLength(1)
    expect(html).not.toContain('暂时不用')
    declineBringOver(TEST_HOST, [{ id: 'orca', name: 'Orca', agents: [], projects: null }])
    expect(render()).toContain('暂时不用')
  })

  it('tells what came in, then asks about task sources in one line beside the conversation gone on with', () => {
    testCore.setState({ environment: env(true) })
    updateSetup({ sessionChoice: 'resumed' })
    useBringOver.of(TEST_HOST).setState({ outcome: { projects: 2, sessions: 1, recent: [{ ...session, status: 'imported', conversationId: 'c1' }], setups: [{ name: 'Orca', count: 2 }], unread: [], missed: 0 } })
    const html = render()
    expect(html).toContain('带过来了：2 个项目、1 个会话')
    expect(html).toContain('接着聊')
    expect(html).toContain('Orca 里还有 2 个 setup 命令没带')
    expect(html).not.toContain('要接入任务来源')
    useBringOver.of(TEST_HOST).setState({ outcome: null })
    expect(render()).toContain('接入后，分给你的事项')
    useWindow.setState({ overviewOpen: false, section: 'conversations', selectedConversationId: 'c1' })
    expect(render()).toContain('还有一步：要接入任务来源吗？')
    expect(render()).not.toContain('接入后，分给你的事项')
    expect(render()).not.toContain('button primary')
  })

  it('offers the feature tour at the end instead of starting it', () => {
    testCore.setState({ environment: env(true) })
    updateSetup({ sourceChoice: 'skip' })
    expect(render()).toContain('看一遍功能导览')
    expect(useFeatureTour.getState().step).toBeNull()
  })

  it('keeps the pet and actions available in settings, without forcing an off pet on', () => {
    useWindow.setState({ settingsOpen: true })
    expect(render()).toContain('打开外部智能体')
    expect(render()).not.toContain('data-test-pet')
    usePreferences.setState({ petLevel: 'medium' })
    expect(render()).toContain('data-test-pet')
  })

  it('hides while reading the guide and restores the same progress on leaving it', () => {
    updateSetup({ agent: 'codex', sourceChoice: 'configure' })
    const progress = usePreferences.getState().setup
    openGuide()
    expect(render()).toBe('')
    expect(usePreferences.getState().setup).toEqual(progress)
    openOverview()
    expect(render()).toContain('检查使用环境')
    expect(usePreferences.getState().setup).toEqual(progress)
  })

  it('shows setup when following a settings link from the guide or explicitly resuming', () => {
    openGuide()
    setSettingsOpen(true, 'agents')
    expect(render()).toContain('打开外部智能体')
    openGuide()
    updateSetup({ status: 'paused', agent: 'codex' })
    openSetup()
    expect(useWindow.getState().guideOpen).toBe(false)
    expect(usePreferences.getState().setup.agent).toBe('codex')
    expect(render()).toContain('检查使用环境')
  })

  it('shows waiting on disconnection rather than recommending configuration from stale data', () => {
    testCore.setState({ connection: 'connecting' })
    expect(render()).toContain('连接工作台后继续检查')
    expect(render()).not.toContain('打开外部智能体')
  })

  it('distinguishes configured providers from tested ones and ignores results from earlier edits', () => {
    testCore.setState({ modelProviders: [codexProvider] })
    expect(render()).toContain('尚未执行连接测试')
    useProviderProbes.of(TEST_HOST).setState({ probes: { example: { revision: 2, result: { ok: false, checks: [], at: 0 } } } })
    expect(render()).toContain('连接测试未通过')
    updateSetup({ sourceChoice: 'skip' })
    expect(render()).not.toContain('开始使用')
    useProviderProbes.of(TEST_HOST).setState({ probes: { example: { revision: 1, result: { ok: true, checks: [], at: 0 } } } })
    expect(render()).not.toContain('连接测试已通过')
  })

  it('renders English copy and yields its reserved area while another operation needs input', () => {
    setLocale('en')
    useWindow.setState({ newTaskOpen: true })
    expect(render()).toContain('Sign in to an account')
    expect(render()).toContain('data-blocked="true"')
  })

  it('steps aside while the feature tour is showing, and is back once it is over', () => {
    expect(render()).not.toBe('')
    useFeatureTour.setState({ step: 0, missing: 0 })
    expect(render()).toBe('')
    useFeatureTour.setState({ step: null, missing: 0 })
    expect(render()).not.toBe('')
  })
})
