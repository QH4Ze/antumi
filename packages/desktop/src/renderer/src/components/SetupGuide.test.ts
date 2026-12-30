import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { ModelProvider, type Environment } from '@antumi/protocol'
import { setSettingsOpen, useWindow } from '../window-store'
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { updateSetup } from '../setup-controller'
import { SetupProgress } from '../setup-progress'
import { SetupGuide } from './SetupGuide'
import { ProviderPicker } from './ProviderPicker'
import { testCore, renderToStaticMarkup } from '../test-host'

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

const env = (signedIn: boolean | null, status: 'ok' | 'unknown' = 'ok'): Environment => ({ checks: [{ tool: 'codex', status, signedIn, version: '1.0.0', path: '/bin/codex' }], checkedAt: 0, searchPath: [] })
const codexProvider = ModelProvider.parse({ id: 'example', name: 'Example', preset: 'custom', anthropic: null, openai: { responsesUrl: 'https://api.example.com/v1', chatUrl: null }, models: [{ id: 'model', label: null, contextWindow: null, maxOutput: null, efforts: [] }], defaultModel: 'model', smallModel: 'model', agents: ['codex'], hasKey: true, revision: 2, createdAt: 0, updatedAt: 0 })
const render = () => renderToStaticMarkup(createElement(SetupGuide))

beforeEach(() => {
  testCore.setState({ ...testCore.getInitialState(), connection: 'connected', environment: env(false), sources: [] }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ ...DEFAULT_PREFERENCES, petLevel: 'off', setup: SetupProgress.parse({ status: 'active' }) }, true)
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
  beforeEach(() => setSettingsOpen(true, 'agents'))

  it('says in settings how the agent stands and leads back to the first-run page', () => {
    const html = render()
    expect(html).toContain('Codex · 需要登录账号')
    expect(html).toContain('回到引导')
    expect(html).toContain('重新检测')
    testCore.setState({ environment: env(true) })
    expect(render()).toContain('环境已就绪')
  })

  it('is only there in settings, and only while the first run goes on', () => {
    setSettingsOpen(false)
    expect(render()).toBe('')
    setSettingsOpen(true, 'agents')
    updateSetup({ status: 'paused' })
    expect(render()).toBe('')
  })

  it('waits while there is no connection rather than judging by stale data', () => {
    testCore.setState({ connection: 'connecting' })
    expect(render()).toContain('连接工作台后继续检查')
    expect(render()).not.toContain('需要登录账号')
  })
})
