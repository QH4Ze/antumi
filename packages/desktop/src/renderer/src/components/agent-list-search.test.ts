import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, DiscussionPreset, Squad, createRpcClient, type RpcConnection } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { setLocale } from '../i18n'
import { DEFAULT_PREFERENCES, usePreferences } from '../preferences'
import { AgentsView } from './AgentProfiles'
import { SquadsView } from './Squads'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('window', { antumi: undefined, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})

// Server rendering reads zustand's initial state; read the live one so each test controls its data.
// Both create(initializer) and create()(initializer) are used across the renderer.
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const create = <T>(initializer?: StateCreator<T>) => {
    const wrap = (init: StateCreator<T>) => {
      const store = zustand.create(init)
      return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
    }
    return initializer ? wrap(initializer) : wrap
  }
  return { ...zustand, create }
})

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const profile = AgentProfile.parse({ id: id(1), name: 'Reviewer', description: 'Checks API changes', agent: 'claude', archivedAt: null, createdAt: 0, updatedAt: 1 })
const squad = Squad.parse({
  id: id(2), name: 'Review team', description: 'Code review and acceptance', archivedAt: null, createdAt: 0, updatedAt: 1, leaderId: id(21),
  members: [
    { id: id(21), name: 'Lead', agent: 'claude', capability: 'readOnly' },
    { id: id(22), name: 'Dev', agent: 'codex', capability: 'develop' }
  ]
})
const preset = DiscussionPreset.parse({
  id: id(3),
  name: '架构评审团',
  description: '多模型联合评审',
  members: [
    { agent: 'claude', name: 'Security', role: 'Check security' },
    { agent: 'codex', model: 'gpt-5', effort: 'high', name: 'Architect', role: 'Check architecture' }
  ],
  chair: 1,
  format: 'review',
  maxRounds: 3,
  anonymous: true,
  requirements: 'Keep feedback actionable',
  createdAt: 0,
  updatedAt: 5
})

const send = vi.fn()
const connection = (features: readonly string[]): RpcConnection => ({ ...createRpcClient(send), features, close() {}, closed: Promise.resolve() })

beforeEach(() => {
  send.mockClear()
  testCore.setState({ ...testCore.getInitialState(), connection: 'connected', rpc: connection(['agent-profiles', 'squads']) }, true)
  useWindow.setState({ ...useWindow.getInitialState(), agentProfilesTab: 'profiles' }, true)
  usePreferences.setState(DEFAULT_PREFERENCES, true)
  setLocale('zh-CN')
})

it('says on an agent\'s card how many of its memory\'s entries wait, and nothing where none do or it has no memory page', () => {
  const other = AgentProfile.parse({ ...profile, id: id(9), name: 'Writer' })
  const waiting = () => renderToStaticMarkup(createElement(AgentsView)).match(/<button type="button" class="agent-profile-mark" aria-label="[^"]*"/g)?.map((button) => /aria-label="([^"]*)"/.exec(button)?.[1])
  testCore.setState({ agentProfiles: { [profile.id]: profile, [other.id]: other }, agentMemoryPending: { [profile.id]: 3 } })
  expect(waiting()).toEqual(['3 条记忆待确认'])
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, audience: 'channels' } } })
  expect(waiting()).toBeUndefined()
})

it('says on a card how the agent stands, leading to what waits, with its tool and what it may do in one line', () => {
  const chat = Conversation.parse({
    id: id(7), title: '排查登录', titleLocked: true, agent: 'claude', profile, workspacePath: '/p', projectPaths: ['/p'], managedWorkspace: false, sessionId: null, createdAt: 0, updatedAt: 0,
    userQuestion: { requestId: 'ask-user:1', kind: 'question', tool: null, title: '先回滚吗？', decisions: [], open: 1, async: true }
  })
  const card = () => /<article class="squad-card agent-profile-card"[\s\S]*?<\/article>/.exec(renderToStaticMarkup(createElement(AgentsView)))?.[0] ?? ''
  testCore.setState({ rpc: connection(['agent-profiles', 'agent-home']), agentProfiles: { [profile.id]: { ...profile, model: 'haiku', capability: 'develop', coordinator: true, permissions: { mode: 'bypass' } } } })
  expect(card()).toContain('class="agent-badge-photo" data-state="idle" aria-label="还没用过"')
  expect(card()).toContain('title="Claude Code · haiku · 可改文件 · 只分派 · 全部放行">haiku · <span class="agent-profile-allowed">全部放行</span>')
  expect(card()).toContain('聊天</button>')
  expect(card()).toContain('aria-label="聊天选项"')
  expect(card()).toContain('配置</button>')
  expect(card()).not.toContain('agent-profile-mark"')
  expect(card()).not.toContain('agent-profile-card-actions')
  expect(card()).toContain('aria-label="打开常驻会话"')
  testCore.setState({ conversations: { [chat.id]: chat } })
  expect(card()).toContain('<button type="button" class="agent-badge-photo" data-state="awaiting" aria-label="等你回答 · 先回滚吗？"')
  expect(card()).toContain('class="agent-badge-count">1</span>')
})

it('offers only a new conversation without homes and no chat for platform-only agents', () => {
  testCore.setState({ agentProfiles: { [profile.id]: profile } })
  const render = () => renderToStaticMarkup(createElement(AgentsView))
  expect(render()).toContain('新建会话</button>')
  expect(render()).not.toContain('聊天选项')
  testCore.setState({ rpc: connection(['agent-profiles', 'agent-home']), agentProfiles: { [profile.id]: { ...profile, audience: 'channels' } } })
  expect(render()).not.toContain('聊天</button>')
  expect(render()).not.toContain('新建会话</button>')
  expect(render()).toContain('配置</button>')
})

describe('agent list search boxes', () => {
  it('names the search above my agents and keeps the original empty state', () => {
    let html = renderToStaticMarkup(createElement(AgentsView))
    expect(html).toContain('aria-label="搜索我的智能体"')
    expect(html).toContain('placeholder="按名称或描述搜索"')
    expect(html).toContain('还没有智能体。从模板或空白新建一个。')
    expect(html).not.toContain('群聊配置')

    testCore.setState({ agentProfiles: { [profile.id]: profile } })
    html = renderToStaticMarkup(createElement(AgentsView))
    expect(html).toContain('Reviewer')
    expect(html).not.toContain('还没有智能体。从模板或空白新建一个。')
  })

  it('names the search above teams and keeps the new-team card', () => {
    let html = renderToStaticMarkup(createElement(SquadsView))
    expect(html).toContain('aria-label="搜索团队"')
    expect(html).toContain('placeholder="搜索团队、用途或成员"')
    expect(html).toContain('新建团队')

    testCore.setState({ squads: { [squad.id]: squad } })
    html = renderToStaticMarkup(createElement(SquadsView))
    expect(html).toContain('Review team')
    expect(html).toContain('共 2 人')
    expect(html).toContain('队长 1 · 可改文件 1 · 只读成员 0')
    expect(html).toContain('团队详情')
    expect(html).toContain('新建任务')
    expect(html).not.toContain('squad-card-new')
    const large = { ...squad, members: [...squad.members, ...[23, 24, 25, 26].map((n) => ({ ...squad.members[1]!, id: id(n), name: 'Dev ' + n }))] }
    testCore.setState({ squads: { [large.id]: large } })
    const many = renderToStaticMarkup(createElement(SquadsView))
    expect(many).toContain('共 6 人')
    expect(many).toContain('squad-org-more">+2')
    expect(many).toContain('Dev 25、Dev 26')
  })

  it('shows group chat configs tab with empty state, search, and ordered preset cards when supported', () => {
    testCore.setState({ rpc: connection(['agent-profiles', 'squads', 'discussion-presets']) })
    useWindow.setState({ agentProfilesTab: 'discussions' })
    let html = renderToStaticMarkup(createElement(AgentsView))
    expect(html).toContain('群聊配置')
    expect(html).toContain('aria-label="搜索群聊配置"')
    expect(html).toContain('还没有保存的群聊配置')
    expect(html).toContain('新建配置')

    testCore.setState({ discussionPresets: [preset] })
    html = renderToStaticMarkup(createElement(AgentsView))
    expect(html).toContain('架构评审团')
    expect(html).toContain('多模型联合评审')
    expect(html).toContain('发起群聊')
    expect(html).toContain('Security')
    expect(html).toContain('data-lead="true"')
    expect(html).not.toContain('还没有保存的群聊配置')
  })
})
