import { Children, isValidElement, type ReactElement, type ReactNode } from 'react'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { Conversation, createRpcClient, RpcRequest, type ProjectChoice, type RpcConnection } from '@antumi/protocol'
import { useConfirmDialog } from '../confirm-dialog'
import { pickFolder } from '../desktop-bridge'
import { t } from '../i18n'
import { ChatProjects } from './ChatProjects'
import { MenuSubmenu } from './ContextMenu'

const hooks = vi.hoisted(() => {
  const effects = new Map<number, { deps?: readonly unknown[]; cleanup?: () => void }>()
  const pending: (() => void)[] = []
  const values = new Map<number, unknown>()
  const descriptions = new Map<string, ProjectChoice>()
  const state: { rpc: RpcConnection | null } = { rpc: null }
  return { effects, pending, values, descriptions, state, cursor: 0 }
})

vi.hoisted(() => {
  vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('react', async (load) => {
  const react = await load<typeof import('react')>()
  return { ...react,
    useState: (initial: unknown) => {
      const index = hooks.cursor++
      if (!hooks.values.has(index)) hooks.values.set(index, typeof initial === 'function' ? initial() : initial)
      return [hooks.values.get(index), (next: unknown) => hooks.values.set(index, typeof next === 'function' ? next(hooks.values.get(index)) : next)]
    },
    useRef: (initial: unknown) => {
      const index = hooks.cursor++
      if (!hooks.values.has(index)) hooks.values.set(index, { current: initial })
      return hooks.values.get(index)
    },
    useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => {
      const index = hooks.cursor++
      const previous = hooks.effects.get(index)
      if (previous && deps && previous.deps?.length === deps.length && deps.every((value, at) => Object.is(value, previous.deps?.[at]))) return
      hooks.pending.push(() => {
        previous?.cleanup?.()
        const cleanup = effect()
        hooks.effects.set(index, { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined })
      })
    }
  }
})
vi.mock('../core-store', () => ({
  useHostKey: () => 'local',
  useCore: (selector: (state: typeof hooks.state) => unknown) => selector(hooks.state),
  usePerform: () => async (action: (rpc: RpcConnection) => Promise<unknown>) => {
    if (!hooks.state.rpc) throw new Error('missing connection')
    return action(hooks.state.rpc)
  }
}))
vi.mock('../host-scope', () => ({ useHostKey: () => 'local' }))
vi.mock('../desktop-bridge', () => ({ canPickFolder: () => true, pickFolder: vi.fn() }))
vi.mock('../project-choices', async (load) => {
  const actual = await load<typeof import('../project-choices')>()
  return { ...actual, useProjectDescriptions: (paths: readonly string[]) => paths.map((path) => hooks.descriptions.get(path) ?? actual.plainProject(path)) }
})

type Row = { children?: ReactNode; className?: string; role?: string; choice?: ProjectChoice; ref?: { current: unknown }; onClick?: () => void; onClose?: () => void; 'aria-checked'?: boolean }
function nodes(tree: ReactNode): Row[] {
  const found: Row[] = []
  Children.forEach(tree, (child) => {
    if (isValidElement<Row>(child)) found.push(child.props, ...nodes(child.props.children))
  })
  return found
}
function collect(tree: ReactNode): ReactElement<Row>[] {
  const found: ReactElement<Row>[] = []
  Children.forEach(tree, (child) => {
    if (isValidElement<Row>(child)) found.push(child, ...collect(child.props.children))
  })
  return found
}
const conversation = Conversation.parse({ id: '11111111-1111-4111-8111-111111111111', title: 'Chat', titleLocked: false, agent: 'codex', workspacePath: '/code/current', projectPaths: ['/code/current'], managedWorkspace: false, sessionId: null, createdAt: 0, updatedAt: 0 })
function renderRaw(target = conversation) {
  hooks.cursor = 0
  const element = ChatProjects({ conversation: target })
  for (const effect of hooks.pending.splice(0)) effect()
  return element
}
function render(target = conversation) {
  return nodes(renderRaw(target))
}
function find(tree: Row[], check: (row: Row) => boolean): Row {
  const row = tree.find(check)
  if (!row) throw new Error('missing menu row')
  return row
}
beforeEach(() => {
  for (const effect of hooks.effects.values()) effect.cleanup?.()
  hooks.effects.clear()
  hooks.values.clear()
  hooks.descriptions.clear()
  hooks.pending.length = 0
  useConfirmDialog.setState({ asking: null })
  vi.mocked(pickFolder).mockReset()
})

it('shows recent sources while copies are still loading, never a copy, and keeps picks through the refresh', async () => {
  const sent: ReturnType<typeof RpcRequest.parse>[] = []
  const client = createRpcClient((wire) => sent.push(RpcRequest.parse(JSON.parse(wire))))
  hooks.state.rpc = { ...client, features: ['conversation-projects', 'project-choices', 'project-suggestions'], close() {}, closed: new Promise(() => {}) }
  const button = find(render(), (row) => row.className === 'chat-projects')
  if (!button.ref) throw new Error('missing trigger ref')
  button.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 100 }) }
  button.onClick?.()
  render()
  const source = { path: '/code/recent', worktree: false, source: null, branch: null }
  const copy = { path: '/worktrees/recent', worktree: true, source: source.path, branch: 'old' }
  for (const request of sent.filter((request) => request.method === 'projects.suggestions')) {
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { paths: [source.path, copy.path], choices: [source, copy] } }))
  }
  await vi.waitFor(() => expect(sent.some((request) => request.method === 'projects.describe')).toBe(true))
  const recent = find(render(), (row) => row.role === 'menuitemcheckbox' && nodes(row.children).some((child) => child.choice?.path === source.path))
  expect(recent['aria-checked']).toBe(false)
  recent.onClick?.()
  for (const request of sent.filter((request) => request.method === 'projects.describe')) {
    client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: [{ ...copy, branch: 'new' }] }))
  }
  await new Promise((resolve) => setTimeout(resolve, 0))
  const updated = render()
  expect(updated.some((row) => row.choice?.path === copy.path)).toBe(false)
  expect(find(updated, (row) => row.role === 'menuitemcheckbox' && nodes(row.children).some((child) => child.choice?.path === source.path))['aria-checked']).toBe(true)
  find(updated, (row) => typeof row.onClose === 'function').onClose?.()
  expect(sent.find((request) => request.method === 'conversations.setAdditionalProjects')).toMatchObject({ params: { id: conversation.id, projectPaths: [source.path] } })
})

const wrong = '/code/wrong'
const right = '/code/right'
const extra = '/code/extra'
const chat: Conversation = { ...conversation, workspacePath: wrong, projectPaths: [wrong] }
const MOVE_FEATURES = ['conversation-projects', 'conversation-move-project', 'project-choices', 'project-suggestions']

// A core that knows `right` and `extra`, and moves and edits the conversation as the real one does.
function fakeCore(features = MOVE_FEATURES) {
  const changes: { method: string; params: unknown }[] = []
  let projectPaths = chat.projectPaths
  const client = createRpcClient((wire) => {
    const request = RpcRequest.parse(JSON.parse(wire))
    const answer = (result: unknown) => queueMicrotask(() => client.receive(JSON.stringify({ jsonrpc: '2.0', id: request.id, result })))
    if (request.method === 'projects.suggestions') {
      answer({ paths: [right, extra], choices: [right, extra].map((path) => ({ path, worktree: false, source: null, branch: null })) })
    } else if (request.method === 'conversations.moveToProject') {
      changes.push({ method: request.method, params: request.params })
      projectPaths = [right, ...projectPaths.slice(1).filter((path) => path !== right)]
      answer({ ...chat, workspacePath: right, projectPaths })
    } else if (request.method === 'conversations.setAdditionalProjects') {
      changes.push({ method: request.method, params: request.params })
      answer(chat)
    }
  })
  hooks.state.rpc = { ...client, features, close() {}, closed: new Promise(() => {}) }
  return changes
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
const submenuOf = (target: Conversation) => collect(renderRaw(target)).find((element) => element.type === MenuSubmenu)
async function openMenu(target: Conversation) {
  const trigger = find(render(target), (row) => row.className === 'chat-projects')
  if (!trigger.ref) throw new Error('missing trigger ref')
  trigger.ref.current = { getBoundingClientRect: () => ({ left: 0, top: 100 }) }
  trigger.onClick?.()
  render(target)
  await settle()
}
function tick(path: string) {
  find(render(chat), (row) => row.role === 'menuitemcheckbox' && nodes(row.children).some((child) => child.choice?.path === path)).onClick?.()
}
function replaceWith(path: string) {
  find(nodes(submenuOf(chat)), (row) => row.role === 'menuitem' && nodes(row.children).some((child) => child.choice?.path === path)).onClick?.()
}
function answerConfirm(answer: boolean) {
  onTestFinished(useConfirmDialog.subscribe(({ asking }) => asking?.answer(answer)))
}

it('replaces the primary project with a recent one', async () => {
  const changes = fakeCore()
  answerConfirm(true)
  await openMenu(chat)
  replaceWith(right)
  await settle()
  expect(changes).toEqual([{ method: 'conversations.moveToProject', params: { id: chat.id, projectPath: right } }])
})

it('replaces the primary project with a picked folder, and keeps what was ticked', async () => {
  const changes = fakeCore()
  vi.mocked(pickFolder).mockResolvedValue(right)
  answerConfirm(true)
  await openMenu(chat)
  tick(extra)
  tick(right)
  const menu = find(render(chat), (row) => typeof row.onClose === 'function' && row.role === undefined)
  find(nodes(submenuOf(chat)), (row) => row.children === t('ChatProjects.chooseFolder')).onClick?.()
  // The dialog takes the focus, which closes the menu once more.
  menu.onClose?.()
  await settle()
  expect(changes).toEqual([
    { method: 'conversations.moveToProject', params: { id: chat.id, projectPath: right } },
    { method: 'conversations.setAdditionalProjects', params: { id: chat.id, projectPaths: [extra] } }
  ])
})

it('moves nothing when declined, and applies what was ticked as closing the menu does', async () => {
  const changes = fakeCore()
  answerConfirm(false)
  await openMenu(chat)
  replaceWith(right)
  await settle()
  expect(changes).toEqual([])
  await openMenu(chat)
  tick(extra)
  replaceWith(right)
  await settle()
  expect(changes).toEqual([{ method: 'conversations.setAdditionalProjects', params: { id: chat.id, projectPaths: [extra] } }])
})

it.each<[string, Partial<Conversation>, readonly string[]]>([
  ['on an older core', {}, ['conversation-projects', 'project-choices']],
  ['while its agent works', { sessionId: 's', chat: { turn: 'running' } }, MOVE_FEATURES],
  ['in a task', { taskId: '22222222-2222-4222-8222-222222222222' }, MOVE_FEATURES],
  ['with a delegation open', { delegation: { open: 1, awaiting: 0, writing: false } }, MOVE_FEATURES]
])('offers no replacement %s', async (_when, fields, features) => {
  fakeCore([...features])
  const target = { ...chat, ...fields }
  await openMenu(target)
  expect(find(render(target), (row) => row.className?.includes('chat-projects-primary') ?? false)).toBeDefined()
  expect(submenuOf(target)).toBeUndefined()
})

it('offers no replacement in a worktree copy', async () => {
  fakeCore()
  hooks.descriptions.set(wrong, { path: wrong, worktree: true, source: '/code/main', branch: 'feat' })
  await openMenu(chat)
  expect(submenuOf(chat)).toBeUndefined()
})
