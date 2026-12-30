import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { createRpcClient, type ChatCatalog, type RpcConnection, type SourceDescriptor } from '@antumi/protocol'
import { useHostPreferences } from '../host-preferences'
import { useWindow } from '../window-store'
import { setLocale } from '../i18n'
import { AntumiMobileSettings, PushRow } from './MobileSettings'
import { QuickModelPicker, SettingsPage } from './SettingsPage'
import { SkillsSettingsSection } from './SkillsSettingsSection'
import { testCore, TEST_HOST, renderToStaticMarkup } from '../test-host'

const mockedCatalog = vi.hoisted(() => ({ current: undefined as ChatCatalog | null | undefined }))
vi.mock('../agent-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent-models')>()
  return { ...actual, useProviderCatalog: () => mockedCatalog.current }
})
const lastRouteProps = vi.hoisted(() => ({ current: null as { defaultChoice?: unknown; onDefault?: unknown; placeholder?: unknown } | null }))
vi.mock('./ModelRoutePicker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ModelRoutePicker')>()
  return {
    ...actual,
    ModelRoutePicker: (props: Parameters<typeof actual.ModelRoutePicker>[0]) => {
      lastRouteProps.current = props
      return actual.ModelRoutePicker(props)
    }
  }
})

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

const source = (provider: string, name: string): SourceDescriptor => ({
  provider, name, settings: [{ key: 'site', type: 'url', label: `${name} site`, required: false }],
  instances: [{ instance: 'default', enabled: true, settings: {}, credential: { configured: false, source: null, account: null } }]
})
const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['plugins'], close() {}, closed: Promise.resolve() }
const render = () => renderToStaticMarkup(createElement(SettingsPage))

beforeEach(() => {
  mockedCatalog.current = undefined
  lastRouteProps.current = null
  useHostPreferences.of(TEST_HOST).setState({ quickModels: {} })
  testCore.setState({ ...testCore.getInitialState(), connection: 'connected', rpc, sources: [source('github', 'GitHub'), source('jira', 'Jira')] }, true)
  useWindow.setState(useWindow.getInitialState(), true)
  setLocale('zh-CN')
})

describe('SettingsPage task sources', () => {
  it('gives every source one sidebar entry, 任务来源, after 插件', () => {
    useWindow.setState({ settingsSection: 'plugins' })
    const nav = render().split('<main')[0] ?? ''
    expect(nav.match(/任务来源/g)).toHaveLength(1)
    expect(nav).not.toContain('>GitHub<')
    expect(nav.indexOf('插件')).toBeLessThan(nav.indexOf('任务来源'))
  })

  it('opens a source link on the sources page with that row expanded', () => {
    useWindow.setState({ settingsSection: 'source-jira' })
    const main = render().split('<main')[1] ?? ''
    expect(main).toMatch(/<h2[^>]*>任务来源<\/h2>/)
    expect(main.match(/data-open="true"/g)).toHaveLength(1)
    expect(main).toContain('Jira site')
    expect(main).not.toContain('GitHub site')
  })

  it('leaves the sources out while there are none', () => {
    testCore.setState({ sources: [] })
    useWindow.setState({ settingsSection: 'plugins' })
    expect(render().split('<main')[0]).not.toContain('任务来源')
  })
})

it('shows delegation Fast consent only on a supporting core and warns about quota', () => {
  const chatSettings = { promptSuggestions: true, userTodos: true }
  testCore.setState({ chatSettings })
  useWindow.setState({ settingsSection: 'antumi-tools' })
  expect(render()).not.toContain('允许智能体在委派时使用 Fast')
  testCore.setState({ chatSettings: { ...chatSettings, allowAgentFast: false } })
  expect(render()).toContain('允许智能体在委派时使用 Fast')
  expect(render()).toContain('Fast 可能消耗更多额度')
})

describe('settings sections', () => {
  it('opens both team rows for a link about teams, the folded one included', () => {
    testCore.setState({ chatSettings: { promptSuggestions: true, antumiTools: { squadCalls: true, squads: false } } })
    useWindow.setState({ settingsSection: 'antumi-tools' })
    expect(render()).not.toContain('data-revealed')
    useWindow.setState({ settingsSection: 'team-tools' })
    const main = render().split('<main')[1] ?? ''
    expect(main.match(/data-revealed/g)).toHaveLength(2)
    expect(main).toContain('查看、新建和修改团队')
  })

  it('opens the skills page for the WorkBuddy plugins tab', () => {
    testCore.setState({ rpc: { ...rpc, features: [...rpc.features, 'skills-library'] } })
    useWindow.setState({ settingsSection: 'workbuddy-plugins' })
    expect(render()).toContain('data-section="skills"')
  })
})

describe('Git installation hints', () => {
  const git = { tool: 'git', status: 'missing', version: null, path: null, signedIn: null } as const
  const environment = { checkedAt: 1, searchPath: [], checks: [git] }

  for (const [name, page] of [['updates', SettingsPage], ['skills', SkillsSettingsSection]] as const) {
    it(`offers only known backend commands in ${name}`, () => {
      const markup = () => renderToStaticMarkup(createElement(page))
      testCore.setState({ environment })
      useWindow.setState({ settingsSection: 'about' })
      expect(markup()).toContain('用系统的包管理器安装 git')
      expect(markup()).not.toContain('复制命令')
      setLocale('en')
      for (const [manager, sudo, command] of [
        ['apt-get', true, 'sudo apt-get update &amp;&amp; sudo apt-get install git'],
        ['apk', false, 'apk add git'],
        ['winget', false, 'winget install --id Git.Git -e'],
        ['xcode-select', false, 'xcode-select --install']
      ] as const) {
        testCore.setState({ environment: { ...environment, checks: [{ ...git, gitInstaller: { manager, sudo } }] } })
        expect(markup()).toContain(`<code>${command}</code>`)
        expect(markup()).toContain('Copy command')
      }
      testCore.setState({ environment: { ...environment, checks: [{ ...git, gitInstaller: { manager: 'unknown', sudo: false } }] } })
      expect(markup()).toContain('Install git with your system package manager')
      expect(markup()).not.toContain('Copy command')
    })
  }
})

it('offers the Webhook tab only on a supporting core, including on a direct settings link', () => {
  useWindow.setState({ settingsSection: 'webhooks' })
  expect(render()).not.toContain('添加 Webhook')
  testCore.setState({ rpc: { ...rpc, features: ['mobile', 'webhook-notices'] } })
  expect(render()).toContain('添加 Webhook')
  expect(render()).toContain('平台管理员')
})

it('links the phone page to notifications only when the push URL editor is available there', () => {
  const props = {
    status: { enabled: false, port: 3939, state: 'off' as const, error: null, addresses: [], pairing: null, devices: [], pushUrl: 'https://ntfy.sh/demo' },
    onStatus() {}
  }
  const phone = () => renderToStaticMarkup(createElement(AntumiMobileSettings, props))
  testCore.setState({ rpc: { ...rpc, features: ['mobile'] } })
  expect(phone()).toContain('https://ntfy.sh/demo')
  testCore.setState({ rpc: { ...rpc, features: ['mobile', 'webhook-notices'] } })
  expect(phone()).toContain('前往「通知 → Webhook」')
  expect(phone()).not.toContain('https://ntfy.sh/demo')
  expect(renderToStaticMarkup(createElement(PushRow, props))).toContain('https://ntfy.sh/demo')
})

describe('Support and feedback', () => {
  beforeEach(() => useWindow.setState({ settingsSection: 'support' }))

  it('keeps the issue report, issue list available without offering the Star link on an unsupported backend', () => {
    const main = render().split('<main')[1] ?? ''
    expect(main).toContain('https://github.com/flyhero/antumi/issues/new')
    expect(main).toContain('environment=')
    expect(main).toContain('href="https://github.com/flyhero/antumi/issues"')
    expect(main).not.toMatch(/<a class="support-option support-star"[^>]*href="https:\/\/github.com\/flyhero\/antumi"/)
    expect(main).toContain('作者微信二维码')
    expect(main).toContain('预览并复制分享文案')
    expect(main).toContain('赞助 Antumi')
    expect(main).not.toContain('<dialog')
  })

  it('waits for the GitHub status before enabling the star action', () => {
    testCore.setState({ rpc: { ...rpc, features: ['project-star'] } })
    expect(render()).toMatch(/<button[^>]*class="support-option support-star" disabled=""/)
  })
})

describe('QuickModelPicker', () => {
  const model = (id: string, label: string) => ({ id, label, description: null, efforts: [], isDefault: false })

  it('matches Antigravity Helium or Flash automatically when present, and prompts to choose a model when none matches', () => {
    const picker = (agent: 'antigravity' | 'codex') => renderToStaticMarkup(createElement(QuickModelPicker, { agent }))

    // While loading, shows the ellipsis placeholder instead of prompting before models arrive.
    mockedCatalog.current = undefined
    expect(picker('antigravity')).toContain('自动（…）')
    expect(lastRouteProps.current?.defaultChoice).toMatchObject({ label: '自动（…）' })

    // Prefers Gemini Helium when present alongside other Antigravity models or Flash.
    mockedCatalog.current = { models: [model('gemini-4-neon', 'Gemini Neon'), model('gemini-4-carbon', 'Gemini Carbon'), model('gemini-helium', 'Gemini Helium'), model('gemini-3.8-flash', 'Gemini 3.8 Flash')] }
    expect(picker('antigravity')).toContain('自动（Gemini Helium）')
    expect(picker('antigravity')).not.toContain('默认模型')
    expect(lastRouteProps.current?.defaultChoice).toMatchObject({ label: '自动（Gemini Helium）' })
    expect(lastRouteProps.current?.onDefault).toBeTypeOf('function')

    // Falls back to Flash when Helium is absent.
    mockedCatalog.current = { models: [model('gemini-4-neon', 'Gemini 4 Neon'), model('gemini-3.8-flash', 'Gemini 3.8 Flash')] }
    expect(picker('antigravity')).toContain('自动（Gemini 3.8 Flash）')
    expect(picker('antigravity')).not.toContain('默认模型')

    // With no lightweight model in the catalog, prompts to choose and omits the broken Automatic option.
    mockedCatalog.current = { models: [model('gemini-4-neon', 'Gemini 4 Neon'), model('gemini-4-carbon', 'Gemini 4 Carbon')] }
    expect(picker('antigravity')).toContain('请选择模型')
    expect(picker('antigravity')).not.toContain('自动（默认模型）')
    expect(lastRouteProps.current?.defaultChoice).toBeNull()
    expect(lastRouteProps.current?.onDefault).toBeUndefined()

    setLocale('en')
    expect(picker('antigravity')).toContain('Choose a model')
    expect(picker('antigravity')).not.toContain('Default model')
    expect(lastRouteProps.current?.defaultChoice).toBeNull()

    // Null or empty catalog also avoids falsely claiming Automatic (Default model).
    setLocale('zh-CN')
    const emptyCatalogs: Array<ChatCatalog | null> = [null, { models: [] }]
    for (const empty of emptyCatalogs) {
      mockedCatalog.current = empty
      expect(picker('antigravity')).toContain('请选择模型')
      expect(picker('antigravity')).not.toContain('默认模型')
      expect(lastRouteProps.current?.defaultChoice).toBeNull()
    }

    // A previously picked model that disappeared from the catalog asks for another pick and offers Unset.
    mockedCatalog.current = { models: [model('gemini-4-neon', 'Gemini 4 Neon'), model('gemini-4-carbon', 'Gemini 4 Carbon')] }
    useHostPreferences.of(TEST_HOST).setState({ quickModels: { antigravity: 'old-model' } })
    expect(picker('antigravity')).toContain('old-model（已下线，请另选模型）')
    expect(picker('antigravity')).not.toContain('默认模型')
    expect(lastRouteProps.current?.defaultChoice).toEqual({ label: '不指定' })
    expect(lastRouteProps.current?.onDefault).toBeTypeOf('function')

    // An explicit valid pick displays normally and still lets the user clear back to Unset.
    useHostPreferences.of(TEST_HOST).setState({ quickModels: { antigravity: 'gemini-4-carbon' } })
    expect(picker('antigravity')).toContain('Gemini 4 Carbon')
    expect(lastRouteProps.current?.defaultChoice).toEqual({ label: '不指定' })
    expect(lastRouteProps.current?.onDefault).toBeTypeOf('function')

    // Agents that can fall back to their default model still show Automatic (Default model) when no quick model matches.
    useHostPreferences.of(TEST_HOST).setState({ quickModels: {} })
    mockedCatalog.current = { models: [model('gpt-7', 'GPT-7')] }
    expect(picker('codex')).toContain('自动（默认模型）')
    expect(lastRouteProps.current?.defaultChoice).toMatchObject({ label: '自动（默认模型）' })
  })
})
