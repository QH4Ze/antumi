import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, Conversation, createRpcClient, type AgentMemory, type RpcConnection } from '@antumi/protocol'
import { saveProfileDraft } from '../agent-profile-drafts'
import { useWindow } from '../window-store'
import { AgentsView, createAgentProfile, editAgentProfile, openAgentProfile } from './AgentProfiles'
import { TEST_HOST, testCore, renderToStaticMarkup } from '../test-host'

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (original) => {
  const zustand = await original<typeof import('zustand')>()
  // A store read outside a browser, in either way of making one, with a selector or whole.
  const make = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => (selector ? selector(store.getState()) : store.getState()), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => (initializer ? make(initializer) : make) }
})

const HOME = '22222222-2222-4222-8222-222222222222'
const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: '值班', agent: 'claude', capability: 'develop', archivedAt: null, createdAt: 1, updatedAt: 1 })
const home = Conversation.parse({ id: HOME, title: '值班', titleLocked: false, agent: 'claude', workspacePath: '/work/shop', projectPaths: ['/work/shop'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
const features = ['agent-profiles', 'agent-memory', 'agent-permissions', 'agent-home', 'agent-work', 'routine-profiles', 'agent-patrol', 'channels']
const rpc: RpcConnection = { ...createRpcClient(() => {}), features, close() {}, closed: new Promise(() => {}) }
const page = () => renderToStaticMarkup(createElement(AgentsView))
const listed = (markup: string) => [...markup.matchAll(/<nav class="profile-editor-nav"[\s\S]*?<\/nav>/g)].flatMap(([nav]) => [...nav.matchAll(/<strong>([^<]+)<\/strong>/g)].map(([, title]) => title))
const current = (markup: string) => /<button type="button" aria-current="page"[^>]*>.*?<strong>([^<]+)<\/strong>/.exec(markup)?.[1]
const EVERY = ['工作', '常驻会话', '定时任务', '记忆', '配置', '平台接入']

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  testCore.setState({ rpc, agentProfiles: { [profile.id]: profile } })
})

it('shows an agent being made as one form with its other settings folded, and a saved one with every section', () => {
  editAgentProfile(TEST_HOST, { name: '新的', agent: 'claude' })
  const made = page()
  expect(listed(made)).toEqual([])
  expect(made).toContain('更多设置')
  expect(made).toContain('用 Claude Code · 默认模型')
  expect(made).toContain('接到聊天平台、定时任务、记忆，保存后再设置。')
  expect(made.split('class="profile-editor-more"')[0]).toContain('Agent 与模型')
  expect(made).toContain('class="button primary">创建并查看详情')
  expect(made).toContain('保存并试一下')
  expect(made).not.toContain('这个智能体给谁用')
  openAgentProfile(TEST_HOST, profile.id)
  const saved = page()
  expect(listed(saved)).toEqual(EVERY)
  expect(current(saved)).toBe('工作')
  expect(saved).toContain('还没有')
  expect(saved).not.toContain('保存并试一下')
  expect(saved).not.toContain('用 Claude Code · 默认模型')
})

it('opens the requested section and keeps the other configuration panels mounted but hidden', () => {
  openAgentProfile(TEST_HOST, profile.id, 'config')
  const markup = page()
  expect(current(markup)).toBe('配置')
  expect(markup).toContain('class="profile-editor-badge"')
  const tabs = markup.split('class="profile-config-tabs">')[1]?.split('</div>')[0] ?? ''
  expect(tabs.match(/<button[^>]*><svg/g)).toHaveLength(4)
  expect(tabs.replace(/<svg.*?<\/svg>/g, '')).toContain('aria-pressed="true">基本信息')
  for (const label of ['模型与权限', '技能与工具', '协作']) expect(tabs).toContain(`</svg>${label}`)
  expect(markup).toContain('展开编辑')
  expect(markup).not.toContain('profile-editor-more-body')
  const panels = markup.split('<div class="profile-editor-group" hidden="">')
  expect(panels[0]).toContain('什么时候找它')
  expect(panels[1]).toContain('执行时要不要问我')
  expect(panels[2]).toContain('技能')
  expect(panels[3]).toContain('找别人帮忙')
  openAgentProfile(TEST_HOST, profile.id, 'work')
  expect(current(page())).toBe('工作')
})

it('heads a saved agent’s page with its face, its name and what it runs on', () => {
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, permissions: { mode: 'bypass' } } } })
  openAgentProfile(TEST_HOST, profile.id)
  const header = /<header class="worktrees-header agents-page-header">.*?<\/header>/.exec(page())?.[0] ?? ''
  expect(header).toContain('agents-page-mark')
  expect(header).toContain('aria-label="打开常驻会话"')
  expect(header).toContain('aria-label="聊天选项"')
  expect(header).toContain('class="profile-inline-name"')
  expect(header).toContain('value="值班"')
  expect(page()).not.toContain('class="profile-editor-identity"')
  expect(header).toContain('Claude Code · 全部放行')
  expect(page().match(/agents-page-header/g)).toHaveLength(1)
})

it('offers the avatar picker on the badge and compact header only on supported hosts', () => {
  openAgentProfile(TEST_HOST, profile.id)
  expect(page()).not.toContain('class="profile-shuffle"')
  testCore.setState({ rpc: { ...rpc, features: [...features, 'agent-avatar'] } })
  const markup = page()
  expect(markup.match(/aria-label="选择头像"[^>]*aria-haspopup="dialog"/g)).toHaveLength(2)
  expect(markup.match(/class="profile-shuffle"/g)).toHaveLength(2)
  expect(markup.match(/class="profile-shuffle-icon"><svg/g)).toHaveLength(2)
})

it('warns an agent that only dispatches that it has no one to dispatch to', () => {
  testCore.setState({ rpc: { ...rpc, features: [...features, 'agent-coordinator'] }, agentProfiles: { [profile.id]: { ...profile, coordinator: true } } })
  openAgentProfile(TEST_HOST, profile.id)
  expect(page()).toContain('下面还没选智能体或团队')
  expect(page()).toContain('只分派给别人 · 还没选人')
  const helper = AgentProfile.parse({ ...profile, id: '33333333-3333-4333-8333-333333333333', name: '帮手', coordinator: false })
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, coordinator: true, callableProfiles: [helper.id] }, [helper.id]: helper } })
  openAgentProfile(TEST_HOST, profile.id)
  expect(page()).not.toContain('下面还没选智能体或团队')
})

it('keeps each permission with what it governs: the mode by the agent and model, delegating unattended by the agents it may call, saving to memory in memory', () => {
  openAgentProfile(TEST_HOST, profile.id)
  const markup = page()
  const at = (text: string) => markup.indexOf(text)
  expect(at('执行时要不要问我')).toBeGreaterThan(at('它做什么'))
  expect(at('我不在时也可以找')).toBeGreaterThan(at('执行时要不要问我'))
  expect(markup).not.toContain('恢复默认')
  // Saving to memory sits among its memory's switches, shown once they are read; an agent being
  // made sets it after its first save, with its memory.
  editAgentProfile(TEST_HOST, { name: '新的', agent: 'claude' })
  const made = page()
  expect(made).toContain('我不在时也可以找')
  expect(made).not.toContain('记下的直接生效')
})

it('keeps the bar with the save for changes not yet saved, whichever section is open, and the rest in the header\'s menu', () => {
  const bar = () => /<footer class="profile-editor-save">[\s\S]*?<\/footer>/.exec(page())?.[0]
  openAgentProfile(TEST_HOST, profile.id)
  expect(bar()).toBeUndefined()
  expect(page()).toMatch(/<header class="worktrees-header agents-page-header">.*?aria-label="更多操作".*?<\/header>/)
  saveProfileDraft(TEST_HOST, profile.id, { ...profile, name: '夜班' })
  openAgentProfile(TEST_HOST, profile.id, 'memory')
  expect(bar()).toContain('有未保存的更改')
  expect(bar()).toContain('放弃更改')
  expect(bar()).toMatch(/type="submit"[^>]*>保存</)
  saveProfileDraft(TEST_HOST, profile.id, null)
})

it('opens on its work while something there waits on the user, saying of it what its card does', () => {
  const asking = { ...home, profile, userQuestion: { requestId: 'ask-user:1', kind: 'question' as const, tool: null, title: '先回滚吗？', decisions: [], open: 1, async: true } }
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, homeConversationId: HOME } }, conversations: { [HOME]: asking } })
  openAgentProfile(TEST_HOST, profile.id)
  expect(current(page())).toBe('工作')
  expect(page()).toContain('title="等你回答 · 先回滚吗？"')
})

it('keeps pending memory counts visible when opening work', () => {
  const memory: AgentMemory = { id: 'm', profileId: profile.id, project: null, text: '周五不发版', status: 'pending', origin: 'agent', source: null, createdAt: 1, updatedAt: 1 }
  testCore.setState({
    agentProfiles: { [profile.id]: { ...profile, homeConversationId: HOME } }, conversations: { [HOME]: home },
    agentMemories: { [profile.id]: { memories: [memory], enabled: true } }, agentMemoryPending: { [profile.id]: 1 }
  })
  openAgentProfile(TEST_HOST, profile.id)
  expect(current(page())).toBe('工作')
  expect(page()).toContain('aria-label="1 条记忆待确认"')
})

it('opens work even with an existing home and keeps home actions available', () => {
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, homeConversationId: HOME } }, conversations: { [HOME]: home } })
  openAgentProfile(TEST_HOST, profile.id)
  const markup = page()
  expect(listed(markup)).toEqual(EVERY)
  expect(current(markup)).toBe('工作')
  expect(markup).toContain('重开常驻会话')
})

it('keeps every section for an agent that only answers on chat platforms, pointing at where it is used', () => {
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, audience: 'channels' } } })
  openAgentProfile(TEST_HOST, profile.id, 'home')
  const markup = page()
  expect(listed(markup)).toEqual(['工作', '常驻会话', '定时任务', '配置', '平台接入'])
  expect(current(markup)).toBe('常驻会话')
  expect(markup).toContain('只在聊天平台上回答的智能体没有常驻会话。')
  expect(markup).toContain('去「平台接入」')
  // Who it is for is set among its chat platforms, not at the top of its configuration.
  expect(markup).toContain('只在聊天平台上用')
  expect(markup).not.toContain('class="agent-chat-actions"')
  expect(markup).not.toContain('aria-pressed="false">技能与工具')
})

it('says an agent cannot take library skills rather than offer a picker that does nothing, and marks a picked skill that is gone', () => {
  const repo = { id: 'tools', url: 'https://example.com/tools', commit: 'a'.repeat(40), previousCommit: null, installedAt: 1, updatedAt: 1, plugin: null, skills: [{ name: 'kept', description: '', dir: 'kept', problem: null }] }
  const gemini = AgentProfile.parse({ ...profile, agent: 'gemini', skills: [{ repo: 'tools', skill: 'kept' }] })
  testCore.setState({ agentProfiles: { [gemini.id]: gemini }, skillRepos: [repo] })
  openAgentProfile(TEST_HOST, gemini.id)
  const unsupported = page()
  expect(unsupported).toContain('Gemini CLI 暂不支持技能库里的技能')
  expect(unsupported).not.toContain('和 Gemini CLI 里的一样</label><div class="grouped-checklist"')

  const claude = AgentProfile.parse({ ...profile, skills: [{ repo: 'tools', skill: 'kept' }, { repo: 'tools', skill: 'gone' }] })
  testCore.setState({ agentProfiles: { [claude.id]: claude } })
  openAgentProfile(TEST_HOST, claude.id)
  const markup = page()
  expect(markup).toContain('tools/gone（已不可用）')
  expect(markup).not.toContain('kept（已不可用）')
})

it('offers the agent, model and creation action together in the initial dialog', () => {
  createAgentProfile(TEST_HOST)
  const dialog = page().match(/<dialog[^>]*agent-template-dialog[\s\S]*?<\/dialog>/)?.[0] ?? ''
  expect(dialog).toContain('agent-create-identity')
  expect(dialog).toContain('Agent 与模型')
  expect(dialog).toContain('agent-create-instructions')
  expect(dialog).toContain('agent-create-footer')
  expect(dialog).not.toContain('保存并试一下')
})
