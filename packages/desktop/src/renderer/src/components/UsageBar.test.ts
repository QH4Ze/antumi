import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import type { AgentKind, AgentUsage, ModelProvider, PluginInfo, ProviderPlanUsage } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { usePluginQuotas } from '../plugin-quotas'
import { UsageBar } from './UsageBar'
import { UsageSettings } from './UsageSettings'
import { testCore, TEST_HOST, renderToStaticMarkup } from '../test-host'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from '../host-preferences'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const session = { kind: 'session' as const, model: null, usedPercent: 10, windowMinutes: 300, resetsAt: null }
const reading = (agent: AgentKind, status: AgentUsage['status'] = 'ok'): AgentUsage => ({ agent, status, plan: null, error: null, updatedAt: Date.now(), resetCredits: null, windows: status === 'ok' ? [session] : [] })
const walletOnly = (agent: AgentKind): AgentUsage => ({ ...reading(agent), windows: [], wallet: { balance: '12.5', hasCredits: true, unlimited: false }, subscription: { status: 'none', remainingPercent: null, endsAt: null } })
const render = () => renderToStaticMarkup(createElement(UsageBar))
const provider = (planUsage?: ProviderPlanUsage): ModelProvider => ({
  id: 'minimax-cn-1', name: 'MiniMax 套餐', preset: 'minimax-cn', anthropic: null, openai: null,
  models: [{ id: 'm', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'm', smallModel: 'm', agents: [],
  hasKey: true, revision: 1, createdAt: 0, updatedAt: 0, ...(planUsage ? { planUsage } : {})
})
const plan = (changes: Partial<ProviderPlanUsage> = {}): ProviderPlanUsage => ({ status: 'ok', windows: [{ ...session, usedPercent: 35 }], plan: 'Plus', error: null, updatedAt: Date.now(), ...changes })

const plugin: PluginInfo = {
  id: 'demo.gateway', name: 'Gateway', version: '1.0.0', sources: [], pages: [], enabled: true, versions: ['1.0.0'], origin: { kind: 'local', path: '/p' }, problem: null,
  icon: { path: 'M1 1h8' }, quotas: [{ id: 'plan', title: '网关套餐' }, { id: 'extra', title: '加油包', icon: { path: 'M2 2h9' } }]
}

beforeEach(() => {
  usePluginQuotas.of(TEST_HOST).setState({ quotas: [] })
  testCore.setState({ ...testCore.getInitialState(), usage: { claude: reading('claude'), codex: reading('codex') } }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES, quotaAdvice: false }, true)
  useHostPreferences.of(TEST_HOST).setState(DEFAULT_HOST_PREFERENCES, true)
})

describe('status bar usage visibility', () => {
  it('shows remaining quota in both the status text and meter when selected', () => {
    usePreferences.setState({ usageDisplay: 'remaining' })
    const html = render()
    expect(html).toContain('剩 90%')
    expect(html).toContain('width:90%')
    expect(html).not.toContain('10%')
  })

  it('leaves out an agent turned off, in the bar and in settings', () => {
    testCore.setState({ connection: 'connected', usage: { claude: reading('claude'), codex: reading('codex') } })
    usePreferences.setState({ ...DEFAULT_PREFERENCES })
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: ['codex'] })
    expect(render().match(/class="usage-segment"/g)).toHaveLength(1)
    const settings = renderToStaticMarkup(createElement(UsageSettings))
    expect(settings).toContain('Claude Code')
    expect(settings).not.toContain('Codex')
    usePreferences.setState({ ...DEFAULT_PREFERENCES })
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: ['claude', 'codex'] })
    expect(render()).toBe('')
  })

  it('shows every reported Agent by default and hides only the selected one', () => {
    expect(render()).toContain('aria-label="Claude Code"')
    expect(render()).toContain('aria-label="Codex"')
    const usage = testCore.getState().usage
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude'] })
    expect(render()).not.toContain('Claude Code')
    expect(render()).toContain('aria-label="Codex"')
    expect(testCore.getState().usage).toBe(usage)
  })

  it('renders nothing when every reported Agent is hidden, without a sign-in warning', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    expect(render()).toBe('')
  })

  it('keeps individual choices when the main switch is turned off and back on', () => {
    usePreferences.setState({ showUsage: false })
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude'] })
    expect(render()).toBe('')
    usePreferences.setState({ showUsage: true })
    expect(render()).not.toContain('Claude Code')
    expect(render()).toContain('aria-label="Codex"')
  })

  it('only names visible Agents in a sign-in hint', () => {
    testCore.setState({ usage: { claude: reading('claude', 'signed-out'), codex: reading('codex', 'signed-out') } })
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude'] })
    expect(render()).toContain('未检测到 Codex 的登录')
    expect(render()).not.toContain('Claude Code')
  })

  it('shows a reading that is only a wallet, and hides one with nothing to show', () => {
    testCore.setState({ usage: { claude: walletOnly('claude') } })
    expect(render()).toContain('12.5')
    // An older CLI that answered nothing is no sign-in failure, and draws no segment.
    testCore.setState({ usage: { claude: { ...reading('claude'), windows: [] } } })
    expect(render()).toBe('')
  })

  it('shows a zero balance for Raccoon without a subscription or quota windows', () => {
    testCore.setState({ usage: { raccoon: { ...reading('raccoon'), windows: [], wallet: { balance: '0', hasCredits: false, unlimited: false } } } })
    const html = render()
    expect(html).toContain('小浣熊')
    expect(html).toContain('>0<')
    expect(html).not.toContain('usage-meter')
  })

  it('keeps a failed read with nothing read yet, so its warning still shows', () => {
    testCore.setState({ usage: { claude: { ...reading('claude', 'error'), error: 'auth-expired' } } })
    expect(render()).toContain('usage-stale')
  })

  it('shows a provider plan beside the agents, hidden by its own choice and the main switch', () => {
    testCore.setState({ modelProviders: [provider(plan()), { ...provider(), id: 'other', name: '无读数' }] })
    expect(render()).toContain('aria-label="MiniMax 套餐"')
    expect(render()).toContain('35%')
    expect(render()).not.toContain('无读数')
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageProviders: ['minimax-cn-1'] })
    expect(render()).not.toContain('MiniMax 套餐')
    usePreferences.setState({ showUsage: false })
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageProviders: [] })
    expect(render()).toBe('')
  })

  it('shows a provider balance without a percentage, including zero and stale amounts', () => {
    const wallet = { balance: '$0.00', toppedUp: '$0.00', granted: '$0.00', hasCredits: false, unlimited: false }
    const usage = plan({ windows: [], plan: null, wallet })
    const deepseek = { ...provider(usage), id: 'ds', name: 'DeepSeek', preset: 'deepseek' } as const
    testCore.setState({ modelProviders: [deepseek] })
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    expect(render()).toContain('$0.00')
    expect(render()).not.toContain('usage-meter')
    testCore.setState({ modelProviders: [{ ...deepseek, planUsage: { ...usage, status: 'error', error: 'request-failed' } }] })
    expect(render()).toContain('usage-stale')
    expect(render()).toContain('$0.00')
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageProviders: ['ds'] })
    expect(render()).toBe('')
  })

  it('shows the quotas plugins read, with their own mark or the plugin\'s, while the plugin is on', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    const odd = { ...session, kindFromLength: true as const }
    usePluginQuotas.of(TEST_HOST).setState({ quotas: [
      { plugin: 'demo.gateway', id: 'extra', usage: plan({ windows: [], plan: null, wallet: { balance: '$4.50', hasCredits: true, unlimited: false } }) },
      { plugin: 'demo.gateway', id: 'plan', usage: plan({ windows: [{ ...odd, usedPercent: 35 }, { ...odd, windowMinutes: 90, usedPercent: 60 }] }) }
    ] })
    expect(render()).toBe('')
    testCore.setState({ plugins: [plugin] })
    const html = render()
    expect(html.indexOf('网关套餐')).toBeLessThan(html.indexOf('加油包'))
    // No agent signed in: the quotas there are take the hint's place.
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude'] })
    testCore.setState({ usage: { codex: reading('codex', 'signed-out') } })
    expect(render()).toContain('网关套餐')
    expect(render()).not.toContain('未检测到')
    testCore.setState({ usage: { claude: reading('claude'), codex: reading('codex') } })
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    for (const text of ['M1 1h8', 'M2 2h9', '5h 35%', '1 小时 30 分 60%', '$4.50']) expect(html.replaceAll('<!-- -->', '')).toContain(text)
    const settings = renderToStaticMarkup(createElement(UsageSettings))
    expect(settings).toContain('来自插件 Gateway')
    expect(settings.match(/quota-agent-row/g)).toHaveLength(4)
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsagePluginQuotas: ['demo.gateway/plan'] })
    expect(render()).not.toContain('网关套餐')
    expect(render()).toContain('加油包')
    testCore.setState({ plugins: [{ ...plugin, enabled: false }] })
    expect(render()).toBe('')
  })

  it('shows a plan alone when every agent is hidden, and its refused key as one to update', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ modelProviders: [provider(plan({ status: 'error', error: 'auth-expired', windows: [] }))] })
    const html = render()
    expect(html).toContain('usage-stale')
    expect(html).toContain('Key 无效或已过期')
    expect(html).not.toContain('Claude Code')
  })

  it('shows a plan without a subscription as one to subscribe to, apart from a refused key', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ modelProviders: [provider(plan({ status: 'error', error: 'no-subscription', windows: [] }))] })
    const html = render()
    expect(html).toContain('usage-stale')
    expect(html).toContain('没有生效的套餐订阅')
    expect(html).not.toContain('Key 无效或已过期')
    expect(html).not.toContain('Claude Code')
  })
})

describe('status bar model-specific windows', () => {
  const goWindows = [
    { kind: 'session' as const, model: 'opencode-go/', usedPercent: 0, windowMinutes: 300, resetsAt: null },
    { kind: 'weekly' as const, model: 'opencode-go/', usedPercent: 3, windowMinutes: 10_080, resetsAt: null },
    { kind: 'monthly' as const, model: 'opencode-go/', usedPercent: 2, windowMinutes: 43_200, resetsAt: null }
  ]

  it('shows every window at normal levels when all windows are model-specific, without repeating the model', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ usage: { opencode: { ...reading('opencode'), plan: 'Go', windows: goWindows } } })
    const html = render()
    expect(html).toContain('5h')
    expect(html).toContain('0%')
    expect(html).toContain('本周')
    expect(html).toContain('3%')
    expect(html).toContain('本月')
    expect(html).toContain('2%')
    expect(html).not.toContain('opencode-go')
  })

  it('still hides a normal model-specific window when a general window is present', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ usage: { opencode: { ...reading('opencode'), windows: [session, ...goWindows.slice(1)] } } })
    const html = render()
    expect(html).toContain('5h')
    expect(html).not.toContain('本周')
    expect(html).not.toContain('本月')
  })

  it('keeps the windows Gemini has one of per model off the bar until one is running low', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ usage: { gemini: { ...reading('gemini'), windows: [
      { kind: 'daily', model: 'gemini-2.5-pro', usedPercent: 25, windowMinutes: 1440, resetsAt: null },
      { kind: 'daily', model: 'gemini-3.8-flash', usedPercent: 8.8, windowMinutes: 1440, resetsAt: null }
    ] } } })
    const html = render()
    expect(html).toContain('Gemini')
    expect(html).not.toContain('gemini-2.5-pro 今天')
    expect(html).not.toContain('gemini-3.8-flash 今天')
  })

  it('shows Antigravity general windows beside a normal model-specific session window without the model cap', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ usage: { antigravity: { ...reading('antigravity'), windows: [
      { kind: 'session', model: null, usedPercent: 30, windowMinutes: 300, resetsAt: null },
      { kind: 'weekly', model: null, usedPercent: 10, windowMinutes: 10_080, resetsAt: null },
      { kind: 'session', model: 'Claude and GPT Models', usedPercent: 40, windowMinutes: 300, resetsAt: null }
    ] } } })
    const html = render()
    expect(html).toContain('5h')
    expect(html).toContain('30%')
    expect(html).toContain('本周')
    expect(html).toContain('10%')
    expect(html).not.toContain('Claude and GPT Models')
    expect(html).not.toContain('40%')
  })

  it('names an Antigravity model-specific session window beside the general one once it is tight', () => {
    useHostPreferences.of(TEST_HOST).setState({ hiddenUsageAgents: ['claude', 'codex'] })
    testCore.setState({ usage: { antigravity: { ...reading('antigravity'), windows: [
      { kind: 'session', model: null, usedPercent: 30, windowMinutes: 300, resetsAt: null },
      { kind: 'weekly', model: null, usedPercent: 10, windowMinutes: 10_080, resetsAt: null },
      { kind: 'session', model: 'Claude and GPT Models', usedPercent: 85, windowMinutes: 300, resetsAt: null }
    ] } } })
    const html = render()
    expect(html).toContain('Claude and GPT Models 5h')
    expect(html).toContain('85%')
    expect(html).toContain('30%')
  })
})
