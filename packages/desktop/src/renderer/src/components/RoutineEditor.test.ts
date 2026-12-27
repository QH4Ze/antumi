import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AGENT_KINDS, agentDescriptor, createRpcClient, Routine, rpcSchemas, AgentProfile, Squad, type ChatCatalog, type RpcConnection } from '@antumi/protocol'
import { routineCopySeed } from '../configuration-copy'
import { useWindow } from '../window-store'
import { routineDraft } from '../routine-draft'
import { ROUTINE_TEMPLATES } from '../routine-templates'
import { filterPickerOptions } from './ChatPicker'
import { RoutineEditor } from './RoutineEditor'
import { testCore, renderToStaticMarkup, TEST_HOST } from '../test-host'
import { useHostPreferences } from '../host-preferences'

const captured = vi.hoisted(() => ({ nodes: [] as { type: unknown; props: Record<string, unknown> }[] }))
const catalogs = vi.hoisted(() => ({ value: undefined as ChatCatalog | null | undefined }))

// The editor asks the agent for its models; a test hands back the catalog it wants, or none yet.
vi.mock('../agent-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent-models')>()
  return { ...actual, useProviderCatalog: () => catalogs.value }
})

vi.mock('react/jsx-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-runtime')>()
  const capture = (...args: Parameters<typeof runtime.jsx>) => {
    const [type, props] = args
    if (props && typeof props === 'object') captured.nodes.push({ type, props: Object.fromEntries(Object.entries(props)) })
    return runtime.jsx(...args)
  }
  return { ...runtime, jsx: capture, jsxs: capture }
})

vi.mock('react/jsx-dev-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('react/jsx-dev-runtime')>()
  return { ...runtime, jsxDEV: (...args: Parameters<typeof runtime.jsxDEV>) => {
    const [type, props] = args
    if (props && typeof props === 'object') captured.nodes.push({ type, props: Object.fromEntries(Object.entries(props)) })
    return runtime.jsxDEV(...args)
  } }
})

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  return { ...zustand, create: <T>() => (initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const now = new Date(2026, 10, 20, 12).getTime()

const cronRoutine = Routine.parse({
  id: id(1),
  title: '夜间巡检',
  enabled: false,
  schedule: { kind: 'cron', expression: '0 2 * * *' },
  target: { kind: 'new', agent: 'codex', projectPaths: ['/work/app'], text: '检查构建' },
  conversationMode: 'reuse',
  nextRunAt: null,
  lastFiredAt: null,
  unread: 0,
  lastRun: null,
  createdAt: 1,
  updatedAt: 2
})

let sent: Array<{ id: number; method: string; params: unknown }> = []

function connect(extra: readonly string[] = []) {
  sent = []
  const client = createRpcClient((frame) => sent.push(JSON.parse(frame)))
  const rpc: RpcConnection = { ...client, features: ['routines', 'routine-cron', 'routine-conversation-mode', 'provider-selection-v2', 'chat-options', ...extra], close: () => {}, closed: new Promise(() => {}) }
  testCore.setState({ rpc, connection: 'connected' })
}

function render(seed = routineCopySeed(cronRoutine, [cronRoutine])) {
  captured.nodes = []
  return renderToStaticMarkup(createElement(RoutineEditor, { routine: null, seed, onClose: vi.fn() }))
}

function node(predicate: (props: Record<string, unknown>) => boolean) {
  const found = captured.nodes.find((entry) => predicate(entry.props))
  if (!found) throw new Error('missing node')
  return found.props
}

const field = (label: string) => node((props) => props['aria-label'] === label)

function createdParams() {
  const button = node((props) => props.className === 'button primary modal-submit')
  if (typeof button.onClick !== 'function') throw new Error('create button has no click handler')
  button.onClick()
  const request = sent.find((entry) => entry.method === 'routines.create')
  if (!request) throw new Error('no create request')
  return rpcSchemas['routines.create'].params.parse(request.params)
}

const copyWith = (fields: Record<string, unknown>) => {
  const source = Routine.parse({ ...cronRoutine, schedule: { kind: 'daily', time: '08:30' }, target: { ...cronRoutine.target, ...fields } })
  return routineCopySeed(source, [source])
}
const catalogWith = (...models: { id: string; efforts: string[] }[]): ChatCatalog => ({
  models: models.map((model, index) => ({ ...model, label: model.id, description: null, isDefault: index === 0 }))
})
const firstInstalled = AGENT_KINDS.find((kind) => agentDescriptor(kind).capabilities.unattended) ?? 'claude'

// A saved developer and a team, the kinds of entry the handoff picker lists (feature routine-handoff).
const developer = AgentProfile.parse({
  id: id(3), name: '后端开发', agent: 'codex', capability: 'develop', archivedAt: null, createdAt: 0, updatedAt: 0
})
const team = Squad.parse({
  id: id(4), name: '修复小队', archivedAt: null, createdAt: 0, updatedAt: 0,
  members: [
    { id: id(5), name: '队长', agent: 'claude', capability: 'readOnly' },
    { id: id(6), name: '开发', agent: 'codex', capability: 'develop' }
  ],
  leaderId: id(5)
})
const handoffRoutine = Routine.parse({
  id: id(7), title: '每日代码审查', enabled: false,
  schedule: { kind: 'daily', time: '16:00' },
  target: { kind: 'new', agent: 'codex', projectPaths: ['/work/app'], text: '审查最近提交' },
  handoff: { kind: 'agent', agent: 'codex', instruction: '修复审查发现的问题' },
  nextRunAt: null, lastFiredAt: null, unread: 0, lastRun: null, createdAt: 1, updatedAt: 2
})

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  useHostPreferences.of(TEST_HOST).setState({ defaultProviders: {} })
  catalogs.value = undefined
  captured.nodes = []
  vi.spyOn(Date, 'now').mockReturnValue(now)
  connect()
})

it('opens a copied Cron routine in the new-routine form with its source filled in', () => {
  const markup = render()
  expect(markup).toContain('新建定时')
  expect(markup).toContain('创建')
  expect(node((props) => props.className === 'input modal-input').value).toBe('夜间巡检（副本）')
  expect(node((props) => props.className === 'chat-input routine-editor-prompt').value).toBe('检查构建')
  expect(field('Cron 表达式').value).toBe('0 2 * * *')
  expect(markup).toContain('/work/app')
  expect(sent).toEqual([])
})

it('creates the edited copy instead of updating the routine it came from', () => {
  const seed = { ...routineCopySeed(cronRoutine, [cronRoutine]), title: '巡检修订', schedule: { kind: 'daily' as const, time: '08:30' } }
  render(seed)
  const submit = node((props) => props.className === 'button primary modal-submit')
  if (typeof submit.onClick !== 'function') throw new Error('create button has no click handler')
  submit.onClick()

  expect(sent).toHaveLength(1)
  expect(sent[0]).toEqual(expect.objectContaining({
    method: 'routines.create',
    params: expect.objectContaining({
      title: '巡检修订',
      schedule: { kind: 'daily', time: '08:30' },
      conversationMode: 'reuse',
      target: { kind: 'new', agent: 'codex', projectPaths: ['/work/app'], text: '检查构建' }
    })
  }))
  expect(sent.some((request) => request.method === 'routines.update')).toBe(false)
})

it('closes a copy without creating it', () => {
  const onClose = vi.fn()
  captured.nodes = []
  renderToStaticMarkup(createElement(RoutineEditor, { routine: null, seed: routineCopySeed(cronRoutine, [cronRoutine]), onClose }))
  const cancel = node((props) => props.className === 'button' && props.children === '取消')
  if (typeof cancel.onClick !== 'function') throw new Error('cancel button has no click handler')
  cancel.onClick()

  expect(onClose).toHaveBeenCalledOnce()
  expect(sent).toEqual([])
})

it('keeps a copied routine on the local provider when the device default changed', () => {
  useHostPreferences.of(TEST_HOST).setState({ defaultProviders: { codex: id(2) } })
  render(copyWith({}))
  expect(createdParams().target).not.toHaveProperty('modelProvider')
})

it('still starts a new routine from a template on the device default provider', () => {
  useHostPreferences.of(TEST_HOST).setState({ defaultProviders: { [firstInstalled]: id(2) } })
  captured.nodes = []
  renderToStaticMarkup(createElement(RoutineEditor, { routine: null, seed: null, template: ROUTINE_TEMPLATES[0], onClose: vi.fn() }))
  expect(createdParams().target).toMatchObject({ agent: firstInstalled, modelProvider: id(2) })
})

it('keeps the provider the copied rule was saved with', () => {
  useHostPreferences.of(TEST_HOST).setState({ defaultProviders: { codex: id(2) } })
  render(copyWith({ modelProvider: id(3) }))
  expect(createdParams().target).toMatchObject({ modelProvider: id(3) })
})

it('keeps a copied routine effort while the model catalog has yet to arrive', () => {
  render(copyWith({ model: 'gpt-5', effort: 'high' }))
  expect(createdParams().target).toMatchObject({ model: 'gpt-5', effort: 'high' })
})

it('keeps a copied routine effort when the model catalog could not be read', () => {
  catalogs.value = null
  render(copyWith({ model: 'gpt-5', effort: 'high' }))
  expect(createdParams().target).toMatchObject({ model: 'gpt-5', effort: 'high' })
})

it('keeps a copied routine effort the catalog lists for its model', () => {
  catalogs.value = catalogWith({ id: 'gpt-5', efforts: ['low', 'high'] })
  render(copyWith({ model: 'gpt-5', effort: 'high' }))
  expect(createdParams().target).toMatchObject({ model: 'gpt-5', effort: 'high' })
})

it('drops a copied routine effort its model no longer takes', () => {
  catalogs.value = catalogWith({ id: 'gpt-5', efforts: ['low'] })
  render(copyWith({ model: 'gpt-5', effort: 'high' }))
  expect(createdParams().target).not.toHaveProperty('effort')
})

it('searches the handoff target over saved agents, bare agents and teams', () => {
  connect(['routine-handoff', 'routine-profiles'])
  testCore.setState({ agentProfiles: { [developer.id]: developer }, squads: { [team.id]: team } })
  captured.nodes = []
  renderToStaticMarkup(createElement(RoutineEditor, { routine: handoffRoutine, seed: null, onClose: vi.fn() }))

  const picker = node((props) => props.placeholder === '选择智能体或团队')
  expect(picker.search).toEqual({ label: '搜索智能体或团队', empty: '没有匹配的智能体或团队' })
  const options = picker.options as readonly { value: string; label: string }[]
  const labels = options.map((option) => option.label)
  expect(labels).toContain('后端开发')
  expect(labels).toContain('修复小队')
  expect(filterPickerOptions(options, '修复').map((option) => option.value)).toEqual([`squad:${team.id}`])
  expect(filterPickerOptions(options, '后端').map((option) => option.label)).toContain('后端开发')
  expect(filterPickerOptions(options, '找不到的名字')).toEqual([])
})

it('searches the runner picker over saved agents and bare agents', () => {
  connect(['routine-profiles'])
  testCore.setState({ agentProfiles: { [developer.id]: developer } })
  render()
  const picker = node((props) => props.placeholder === '由谁执行')
  expect(picker.search).toEqual({ label: '搜索智能体', empty: '没有匹配的智能体' })
  const options = picker.options as readonly { value: string; label: string }[]
  expect(filterPickerOptions(options, '后端').map((option) => option.label)).toContain('后端开发')
})

const precheckedCopy = (precheck: Routine['precheck'], fields: Record<string, unknown> = {}) => {
  const source = Routine.parse({ ...cronRoutine, schedule: { kind: 'daily', time: '08:30' }, target: { ...cronRoutine.target, ...fields }, precheck })
  return routineCopySeed(source, [source])
}
const submitButton = () => node((props) => props.className === 'button primary modal-submit')

it('shows the precheck a routine has, unfolded, and saves it as it was', () => {
  connect(['routine-precheck'])
  render(precheckedCopy({ command: 'gh run list', timeoutSeconds: 120 }))
  expect(node((props) => props.className === 'routine-editor-precheck').open).toBe(true)
  expect(field('命令').value).toBe('gh run list')
  expect(node((props) => props.className === 'input routine-editor-precheck-time').value).toBe(120)
  expect(createdParams().precheck).toEqual({ command: 'gh run list', timeoutSeconds: 120 })
})

it('leaves the usual timeout to core, and says null for no precheck, so that one cleared goes', () => {
  connect(['routine-precheck'])
  render(precheckedCopy({ command: 'gh run list' }))
  expect(createdParams().precheck).toEqual({ command: 'gh run list' })
  connect(['routine-precheck'])
  const markup = render(precheckedCopy(null))
  expect(node((props) => props.className === 'routine-editor-precheck').open).toBeUndefined()
  expect(markup).toContain('未设置，每次到点都运行')
  expect(createdParams().precheck).toBeNull()
})

it('does not save a precheck with no project to run in', () => {
  connect(['routine-precheck'])
  expect(render(precheckedCopy({ command: 'gh run list' }, { projectPaths: [] }))).toContain('选一个项目，或清空命令')
  expect(submitButton().disabled).toBe(true)
})

it('offers no precheck, and sends none, to a core from before it', () => {
  expect(render(precheckedCopy({ command: 'gh run list' }))).not.toContain('预检')
  expect(createdParams()).not.toHaveProperty('precheck')
})

describe('noting its results in the agent\'s home', () => {
  const home = { id: id(8), title: developer.name, titleLocked: true, agent: 'codex' as const, workspacePath: '/w', projectPaths: [], managedWorkspace: true, sessionId: null, createdAt: 0, updatedAt: 0 }
  const target = { kind: 'profile' as const, profileId: developer.id, into: 'new' as const, projectPaths: [], text: '看一圈' }
  const open = (routine: Routine | null, draft: Partial<ReturnType<typeof routineDraft>> = {}, features = ['routine-profiles', 'agent-home', 'routine-home-notes']) => {
    connect(features)
    captured.nodes = []
    const moved = routine ? null : { draft: { ...routineDraft(TEST_HOST, null, null, 'codex'), profileId: developer.id, text: '看一圈', ...draft }, projects: null, runner: { was: '', changed: false }, handoff: null, mode: null }
    return renderToStaticMarkup(createElement(RoutineEditor, { routine, seed: null, moved, onClose: vi.fn() }))
  }
  const has = (homeConversationId: string | null) => testCore.setState({ agentProfiles: { [developer.id]: { ...developer, homeConversationId } }, conversations: homeConversationId ? { [homeConversationId]: home } : {} })
  const saves = () => {
    const { onClick } = submitButton()
    if (typeof onClick !== 'function') throw new Error('no click handler')
    onClick()
    return Reflect.get(Object(sent.at(-1)?.params), 'target')
  }

  it('is on for a new routine where the agent has a home, and off where it has none', () => {
    has(home.id)
    expect(open(null)).toContain('把结果抄送到它的常驻会话')
    expect(saves()).toMatchObject({ noteHome: true })
    has(null)
    open(null)
    expect(saves()).toMatchObject({ noteHome: false })
  })

  it('shows a saved routine as it is', () => {
    has(home.id)
    const saved = (noteHome?: boolean) => Routine.parse({ ...cronRoutine, schedule: { kind: 'daily', time: '08:30' }, target: { ...target, ...(noteHome ? { noteHome } : {}) } })
    open(saved())
    expect(saves()).toMatchObject({ noteHome: false })
    open(saved(true))
    expect(saves()).toMatchObject({ noteHome: true })
  })

  it('is not offered for runs that go into the home, nor by a core from before it', () => {
    has(home.id)
    expect(open(null, { into: 'home' })).not.toContain('抄送')
    expect(saves()).not.toHaveProperty('noteHome')
    expect(open(null, {}, ['routine-profiles', 'agent-home'])).not.toContain('抄送')
    expect(saves()).not.toHaveProperty('noteHome')
  })
})
