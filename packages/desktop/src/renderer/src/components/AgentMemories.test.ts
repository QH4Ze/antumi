import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentMemory, AgentProfile, Conversation, MAX_REVIEW_PENDING, MemoryHistoryRecord, createRpcClient, memorySnapshot, type RpcConnection } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { AgentMemories, MemorySwitch } from './AgentMemories'
import { MemoryHistoryList } from './AgentMemoryHistory'
import { AgentsView, openAgentProfile } from './AgentProfiles'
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

const profile = AgentProfile.parse({ id: '11111111-1111-4111-8111-111111111111', name: '代码审查', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const source = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: '审查订单改动', titleLocked: false, agent: 'claude', workspacePath: '/work/shop-web', projectPaths: ['/work/shop-web'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
const GONE = '33333333-3333-4333-8333-333333333333'
const memory = (id: string, fields: Partial<AgentMemory> = {}): AgentMemory =>
  AgentMemory.parse({ id, profileId: profile.id, project: null, text: `条目 ${id}`, origin: 'agent', status: 'active', source: null, createdAt: 1, updatedAt: 1, ...fields })
const rpc: RpcConnection = { ...createRpcClient(() => {}), features: ['agent-memory'], close() {}, closed: new Promise(() => {}) }
const render = () => renderToStaticMarkup(createElement(AgentMemories, { profile }))
const show = (memories: AgentMemory[], enabled = true) => testCore.setState({ agentMemories: { [profile.id]: { memories, enabled } } })

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  testCore.setState({ rpc, conversations: { [source.id]: source } })
})

it('waits for core before offering anything, then says how entries get here', () => {
  const loading = render()
  expect(loading).toContain('正在读取')
  expect(loading).toContain('role="switch"')
  expect(loading).not.toContain('添加记忆')
  show([])
  const empty = render()
  expect(empty).toContain('还没有记忆')
  expect(empty).toContain('添加记忆')
  expect(empty).not.toContain('清空')
  expect(empty).toMatch(/role="switch"[^>]*checked/)
})

it('says why core could not list it and offers to ask again, rather than wait for good', () => {
  testCore.setState({ agentMemoryProblems: { [profile.id]: '数据库被锁住了' } })
  const failed = render()
  expect(failed).toContain('没能读取记忆：数据库被锁住了')
  expect(failed).toMatch(/<button[^>]*>重试<\/button>/)
  expect(failed).not.toContain('正在读取')
  expect(failed).not.toContain('添加记忆')
  // A listing that came back is shown, whatever went wrong before it.
  show([memory('a')])
  const listed = render()
  expect(listed).toContain('条目 a')
  expect(listed).not.toContain('没能读取记忆')
})

it('puts what waits for the user first, each to accept or delete, never to rewrite', () => {
  show([memory('kept'), memory('held', { status: 'pending', project: '/work/shop-web', source: { conversationId: source.id } })])
  const html = render()
  expect(html.indexOf('待确认')).toBeLessThan(html.indexOf('通用</h4>'))
  expect(html).toContain('接受前不会被使用')
  expect(html.match(/>接受</g)).toHaveLength(1)
  // Where a waiting entry would apply is said on it: it is in no group yet.
  expect(html).toContain('<span title="/work/shop-web">shop-web</span>')
  expect(html).toContain('data-memory-remove="held"')
  expect(html).not.toContain('data-memory-edit="held"')
  expect(html).toContain('data-memory-edit="kept"')
})

it('says on a waiting entry which entry in use accepting it replaces, and nothing once that one is gone', () => {
  const kept = memory('kept', { text: '依赖用 npm 安装' })
  const held = memory('held', { status: 'pending', text: '依赖用 pnpm 安装', replaces: 'kept' })
  show([kept, held, memory('new', { status: 'pending' })])
  const html = render()
  // Its words whole on hover: the line itself is cut short to fit.
  expect(html).toContain('<p class="agent-memory-replaces" title="依赖用 npm 安装">接受后替换：依赖用 npm 安装</p>')
  expect(html.match(/接受后替换/g)).toHaveLength(1)
  show([held])
  expect(render()).not.toContain('接受后替换')
  // Only ever beside 接受: an entry in use that still names one says nothing of replacing it.
  show([kept, memory('used', { replaces: 'kept' }), held])
  const rows = render().split('<li ').slice(1)
  expect(rows.filter((row) => row.includes('接受后替换'))).toHaveLength(1)
  expect(rows.filter((row) => row.includes('接受后替换')).every((row) => row.includes('>接受</button>') && !row.includes('data-memory-edit'))).toBe(true)
})

it('gives each entry\'s words a place for focus to land that deletes nothing', () => {
  show([memory('a'), memory('b', { status: 'pending' })])
  const html = render()
  expect(html).toContain('<p class="agent-memory-text" tabindex="-1" data-memory-text="a">条目 a</p>')
  expect(html).toContain('<p class="agent-memory-text" tabindex="-1" data-memory-text="b">条目 b</p>')
})

it('tells two projects whose folders share a name apart, in the groups and on a waiting entry', () => {
  show([
    memory('a', { project: '/work/acme/web' }),
    memory('b', { project: '/clients/globex/web' }),
    memory('c', { project: '/work/shop-web' }),
    memory('d', { status: 'pending', project: '/clients/globex/web' })
  ])
  const html = render()
  expect(html).toContain('<h4 title="/work/acme/web">acme/web</h4>')
  expect(html).toContain('<h4 title="/clients/globex/web">globex/web</h4>')
  expect(html).toContain('<h4 title="/work/shop-web">shop-web</h4>')
  expect(html).toContain('<span title="/clients/globex/web">globex/web</span>')
  expect(html).toContain('aria-label="acme/web"')
})

it('groups what is in use by where it applies, each with how much of its limit is taken', () => {
  show([
    memory('a', { text: 'x'.repeat(40), origin: 'user' }),
    memory('b', { project: '/work/shop-web', text: 'y'.repeat(2_800), origin: 'caller' }),
    memory('c', { status: 'pending', text: 'z'.repeat(300) })
  ])
  const html = render()
  expect(html).toContain('40 / 2,000 字')
  expect(html).toContain('<h4 title="/work/shop-web">shop-web</h4>')
  expect(html).toContain('2,800 / 3,000 字，快满了')
  // Who wrote each.
  expect(html).toContain('<span>你</span>')
  expect(html).toContain('<span>主会话</span>')
  expect(html).toContain('<span>智能体</span>')
  expect(html).toContain('清空')
})

it('opens the conversation an entry came from, and only names one that is gone', () => {
  show([memory('here', { source: { conversationId: source.id } }), memory('gone', { source: { conversationId: GONE } }), memory('typed', { origin: 'user' })])
  const html = render()
  expect(html.match(/来源会话<\/button>/g)).toHaveLength(2)
  expect(html).toContain('title="审查订单改动"')
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*title="来源会话已删除"/)
})

it('keeps the entries of a memory that is off, and says they are not in use', () => {
  show([memory('a')], false)
  const html = render()
  expect(html).toContain('记忆已关闭')
  expect(html).toContain('条目 a')
  expect(html).not.toMatch(/role="switch"[^>]*checked/)
})

it('shows nothing of it on a core that keeps no memory', () => {
  testCore.setState({ rpc: { ...rpc, features: [] } })
  show([memory('a')])
  expect(render()).not.toContain('条目 a')
})

it('opens an agent\'s page on its memory for whatever leads there about it, and falls back to configuration without work', () => {
  testCore.setState({ rpc: { ...rpc, features: ['agent-profiles', 'agent-memory'] }, agentProfiles: { [profile.id]: profile } })
  show([memory('a')])
  const current = () => /<button type="button" aria-current="page"[^>]*>.*?<strong>([^<]+)<\/strong>/.exec(renderToStaticMarkup(createElement(AgentsView)))?.[1]
  openAgentProfile(TEST_HOST, profile.id, 'memory')
  expect(current()).toBe('记忆')
  openAgentProfile(TEST_HOST, profile.id)
  expect(current()).toBe('配置')
  // An agent that only answers on chat platforms has no memory to open on.
  testCore.setState({ agentProfiles: { [profile.id]: { ...profile, audience: 'channels' } } })
  openAgentProfile(TEST_HOST, profile.id, 'memory')
  expect(current()).toBe('配置')
})

it('offers the review\'s switch only where core runs one and the memory is on, and says what a proposal stood on', () => {
  show([memory('a')])
  expect(render()).not.toContain('自动整理')
  testCore.setState({ agentMemories: { [profile.id]: { memories: [memory('a')], enabled: false, review: true } } })
  expect(render()).not.toContain('自动整理')
  const proposal = memory('b', { origin: 'review', status: 'pending', quote: '以后都要连真库跑', text: '测试连真实数据库' })
  testCore.setState({ agentMemories: { [profile.id]: { memories: [proposal], enabled: true, review: false } } })
  const shown = render()
  // One switch in view, the memory's own; the button to the others says how they stand.
  expect(shown).toMatch(/title="记忆设置"[^>]*><svg[\s\S]*?<\/svg>不自动整理<svg/)
  expect(shown.match(/role="switch"/g)).toHaveLength(1)
  const direct = (on: boolean) => renderToStaticMarkup(createElement(AgentMemories, { profile, direct: { on, onChange() {} } }))
  expect(direct(false)).toContain('不自动整理 · 先等你确认')
  expect(direct(true)).toContain('不自动整理 · 直接生效')
  const reviewed = renderToStaticMarkup(createElement(MemorySwitch, { label: '自动整理', tip: '你接受后才生效', checked: true, onChange() {} }))
  expect(reviewed).toContain('aria-label="你接受后才生效"')
  expect(reviewed).toContain('role="switch"')
  expect(shown).toContain('依据：「以后都要连真库跑」')
  // Who wrote it reads as the review.
  expect(shown).toMatch(/<span>自动整理<\/span>/)
})

it('says the review stands still once as many of its proposals wait as may', () => {
  const proposals = (count: number) => Array.from({ length: count }, (_, index) => memory(`p${index}`, { origin: 'review', status: 'pending' }))
  const shown = (count: number, review = true, enabled = true) => {
    testCore.setState({ agentMemories: { [profile.id]: { memories: [...proposals(count), memory('own', { status: 'pending' })], enabled, review } } })
    return render()
  }
  expect(shown(MAX_REVIEW_PENDING)).toContain('自动整理的提议已满 5 条，处理后才会继续整理。')
  expect(shown(MAX_REVIEW_PENDING - 1)).not.toContain('已满')
  expect(shown(MAX_REVIEW_PENDING, false)).not.toContain('已满')
  expect(shown(MAX_REVIEW_PENDING, true, false)).not.toContain('已满')
})

it('offers the history beside the entries only where core keeps one', () => {
  show([memory('a')])
  expect(render()).not.toContain('>历史<')
  testCore.setState({ rpc: { ...rpc, features: ['agent-memory', 'agent-memory-history'] } })
  const html = render()
  expect(html).toContain('>历史<')
  expect(html).toContain('条目 a')
})

describe('the history', () => {
  const now = new Date(2026, 11, 25, 12).getTime()
  const snapshot = (id: string, text: string, fields: Partial<AgentMemory> = {}) => memorySnapshot(memory(id, { text, ...fields }))
  const record = (id: number, fields: Partial<MemoryHistoryRecord>): MemoryHistoryRecord => ({ id, profileId: profile.id, at: now, kind: 'change', origin: 'user', source: null, changes: [{ before: null, after: snapshot('a', '用 pnpm') }], undoes: null, undoneAt: null, ...fields })
  const list = (records: MemoryHistoryRecord[], told: { id: number; text: string } | null = null) =>
    renderToStaticMarkup(createElement(MemoryHistoryList, { records, now, projectName: (project: string) => project, busy: false, told, onUndo() {} }))
  const rows = (html: string) => html.split('<li ').slice(1)

  it('shows each action by its day, with whose it was, the words before and after, and its conversation to open', () => {
    const day = 86_400_000
    const html = list([
      record(4, { origin: 'agent', source: { conversationId: source.id }, changes: [{ before: snapshot('a', '用 npm'), after: snapshot('a', '用 pnpm') }] }),
      record(3, { kind: 'accept', origin: 'review', source: { conversationId: GONE } }),
      record(2, { at: now - day, changes: [{ before: snapshot('b', '过时的'), after: null }] }),
      record(1, { at: now - 5 * day, origin: 'caller' })
    ])
    expect([...html.matchAll(/<h4>([^<]*)<\/h4>/g)].map((match) => match[1])).toEqual(['今天', '昨天', '12月20日 周日'])
    const [rewritten, accepted, dropped, noted] = rows(html)
    expect(rewritten).toContain('改了</span><del>用 npm</del> → 用 pnpm')
    expect(rewritten).toContain('<span>智能体</span>')
    expect(rewritten).toMatch(/<button[^>]*title="审查订单改动"[^>]*>审查订单改动<\/button>/)
    expect(accepted).toContain('<span>自动整理</span><span>来源会话已删除</span><span>你接受的</span>')
    expect(dropped).toContain('删了</span>过时的')
    expect(dropped).toContain('<span>你</span>')
    expect(noted).toContain('加了</span>用 pnpm')
    expect(noted).toContain('<span>主会话</span>')
    expect(html.match(/>撤回<\/button>/g)).toHaveLength(4)
  })

  it('marks what was undone, folds an action on many entries, and says on its row why an undo fell short', () => {
    const cleared = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ before: snapshot(id, `条目 ${id}`), after: null }))
    expect(list([record(3, { kind: 'undo', changes: [{ before: snapshot('a', '用 pnpm'), after: null, waited: true }] })])).toContain('退回待确认</span>用 pnpm')
    const [undo, clear] = rows(list([record(2, { kind: 'undo', undoes: 1 }), record(1, { kind: 'clear', changes: cleared, undoneAt: now })], { id: 2, text: '没有撤回：这条之后又改过' }))
    expect(undo).toContain('<span>撤回</span>')
    expect(undo).toMatch(/role="status">没有撤回：这条之后又改过</)
    expect(clear).toContain('<span>清空</span>')
    expect(clear).toContain('条目 c')
    expect(clear).not.toContain('条目 d')
    expect(clear).toContain('展开其余 2 条')
    expect(clear).toContain('已撤回')
    expect(clear).not.toContain('>撤回</button>')
    expect(list([])).toContain('还没有改动')
  })
})
