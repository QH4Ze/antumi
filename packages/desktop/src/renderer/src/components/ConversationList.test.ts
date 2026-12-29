import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Conversation, Discussion, Task } from '@antumi/protocol'
import { setLocale } from '../i18n'
import { usePreferences } from '../preferences'
import { PROJECT_COLORS } from '../project-colors'
import { conversationItem, discussionItem, taskItem } from '../conversation-list-items'
import { MenuCheckboxItem, MenuItem, MenuRadioItem, MenuSubmenu } from './ContextMenu'
import { RowQuickActions } from './ConversationActions'
import { ArchiveMenu, ProjectContextMenu } from './ConversationList'
import { itemQuickActions, metaProjects } from './ConversationListRow'
import { insideTestHost, TEST_HOST, testCore } from '../test-host'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from '../host-preferences'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return { ...actual, useState: <T>(initial: T) => [initial, vi.fn()] }
})

vi.mock('../preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../preferences')>()
  return {
    ...actual,
    usePreferences: Object.assign(
      <T>(selector: (state: ReturnType<typeof actual.usePreferences.getState>) => T) => selector(actual.usePreferences.getState()),
      actual.usePreferences
    )
  }
})

vi.mock('../host-preferences', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../host-preferences')>()
  const of = actual.useHostPreferences.of
  return { ...actual, useHostPreferences: Object.assign(<T>(selector: (state: ReturnType<ReturnType<typeof of>['getState']>) => T) => selector(of('local').getState()), { of }) }
})

function collect(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, out)
  } else if (isValidElement<{ children?: ReactNode }>(node)) {
    out.push(node)
    collect(node.props.children, out)
  }
  return out
}

beforeEach(() => {
  setLocale('zh-CN')
  usePreferences.setState(usePreferences.getInitialState(), true)
  useHostPreferences.of(TEST_HOST).setState(DEFAULT_HOST_PREFERENCES, true)
  testCore.setState({ conversations: {}, unseen: {} })
  delete (globalThis as { window?: unknown }).window
})

describe('metaProjects', () => {
  it('leaves the primary project to its heading, naming only the others it reaches', () => {
    expect(metaProjects(TEST_HOST, ['/code/antumi', '/code/orca', '/code/multica'], true)).toBe('+orca、multica')
    expect(metaProjects(TEST_HOST, ['/code/antumi'], true)).toBeNull()
    expect(metaProjects(TEST_HOST, [], true)).toBeNull()
    expect(metaProjects(TEST_HOST, ['/code/antumi', '/code/orca'], false)).toBe('antumi、orca')
    expect(metaProjects(TEST_HOST, [], false)).toBe('无项目')
  })
})

describe('ArchiveMenu', () => {
  it('offers only automatic sorts directly, leaving the main order alone', () => {
    usePreferences.setState({ conversationSort: 'manual' })
    const onClose = vi.fn()
    const items = collect(ArchiveMenu({ at: { x: 10, y: 20 }, trigger: null, sortBy: 'recent', onClose }))
    const radios = items.filter((node): node is ReactElement<ComponentProps<typeof MenuRadioItem>> => node.type === MenuRadioItem)
    expect(items.some((node) => node.type === MenuSubmenu || node.type === MenuCheckboxItem)).toBe(false)
    expect(radios.map((node) => node.props.label)).toEqual(['最近活动', '创建时间', '标题'])
    expect(radios.map((node) => node.props.checked)).toEqual([true, false, false])
    radios[2]?.props.onSelect()
    expect(usePreferences.getState()).toMatchObject({ conversationSort: 'manual', archivedConversationSort: 'title' })
    expect(onClose).toHaveBeenCalledOnce()
  })
})

describe('ProjectContextMenu', () => {
  const sampleChat = Conversation.parse({
    id: '00000001-0000-4000-8000-000000000000',
    title: '会话 1',
    titleLocked: false,
    agent: 'claude',
    workspacePath: '/code/antumi',
    projectPaths: ['/code/antumi'],
    managedWorkspace: false,
    sessionId: null,
    createdAt: 1,
    updatedAt: 1
  })

  it('offers project pin, edit, configuration, open folder, mark read, color and chat actions', () => {
    const openFile = vi.fn().mockResolvedValue('')
    Object.assign(globalThis, { window: { antumi: { platform: 'win32', openFile } } })
    testCore.setState({ conversations: { [sampleChat.id]: sampleChat }, unseen: { [sampleChat.id]: true } })
    const onEdit = vi.fn()
    const onSettings = vi.fn()
    const onClose = vi.fn()
    const render = () => insideTestHost(() => ProjectContextMenu({
      path: '/code/antumi/',
      name: 'antumi',
      at: { x: 10, y: 20 },
      conversations: [sampleChat],
      unseenIds: [sampleChat.id],
      onEdit,
      onSettings,
      onClose
    }))

    const items = collect(render())
    const menuItemsList = items.filter((node): node is ReactElement<ComponentProps<typeof MenuItem>> => node.type === MenuItem)
    const submenu = items.find((node): node is ReactElement<ComponentProps<typeof MenuSubmenu>> => node.type === MenuSubmenu)
    const radios = items.filter((node): node is ReactElement<ComponentProps<typeof MenuRadioItem>> => node.type === MenuRadioItem)

    expect(menuItemsList.map((node) => [node.props.label, node.props.shortcut])).toEqual([
      ['置顶项目', 'P'],
      ['编辑项目', undefined],
      ['项目配置', 'E'],
      ['在资源管理器中打开', 'O'],
      ['全部标为已读', undefined],
      ['归档全部会话', 'A'],
      ['删除全部会话', undefined]
    ])
    expect(submenu?.props.label).toBe('项目颜色')
    expect(submenu?.props.value).toBe('默认颜色')
    expect(radios).toHaveLength(PROJECT_COLORS.length + 1)
    expect(radios[0]?.props.label).toBe('默认颜色')
    expect(radios[0]?.props.checked).toBe(true)

    menuItemsList[0]?.props.onSelect()
    expect(useHostPreferences.of(TEST_HOST).getState().pinnedProjects).toEqual(['/code/antumi'])

    menuItemsList[1]?.props.onSelect()
    expect(onEdit).toHaveBeenCalledOnce()

    menuItemsList[2]?.props.onSelect()
    expect(onSettings).toHaveBeenCalledOnce()

    menuItemsList[3]?.props.onSelect()
    expect(openFile).toHaveBeenCalledWith(TEST_HOST, '/code/antumi/')

    menuItemsList[4]?.props.onSelect()
    expect(testCore.getState().unseen).toEqual({})

    const purple = radios.find((node) => node.props.label === '紫色')
    purple?.props.onSelect()
    expect(useHostPreferences.of(TEST_HOST).getState().projectColors).toEqual({ '/code/antumi': 'purple' })

    const updated = collect(render())
    const updatedMenuItems = updated.filter((node): node is ReactElement<ComponentProps<typeof MenuItem>> => node.type === MenuItem)
    const updatedSubmenu = updated.find((node): node is ReactElement<ComponentProps<typeof MenuSubmenu>> => node.type === MenuSubmenu)
    const updatedRadios = updated.filter((node): node is ReactElement<ComponentProps<typeof MenuRadioItem>> => node.type === MenuRadioItem)
    expect(updatedMenuItems[0]?.props.label).toBe('取消置顶项目')
    expect(updatedSubmenu?.props.value).toBe('紫色')
    expect(updatedRadios.find((node) => node.props.label === '紫色')?.props.checked).toBe(true)

    updatedMenuItems[0]?.props.onSelect()
    expect(useHostPreferences.of(TEST_HOST).getState().pinnedProjects).toEqual([])

    updatedRadios[0]?.props.onSelect()
    expect(useHostPreferences.of(TEST_HOST).getState().projectColors).toEqual({})
    expect(onClose).toHaveBeenCalledTimes(8)
  })

  it('disables mark all read when no conversations are unread and hides the configuration when unavailable', () => {
    const items = collect(insideTestHost(() => ProjectContextMenu({
      path: '/code/antumi',
      name: 'antumi',
      at: { x: 10, y: 20 },
      conversations: [],
      unseenIds: [],
      onEdit: vi.fn(),
      onClose: vi.fn()
    })))
    const menuItemsList = items.filter((node): node is ReactElement<ComponentProps<typeof MenuItem>> => node.type === MenuItem)
    expect(menuItemsList.map((node) => node.props.label)).toEqual(['置顶项目', '编辑项目', '全部标为已读'])
    expect(menuItemsList[2]?.props.disabled).toBe(true)
  })
})

const ALL_SUPPORT = { pin: true, archive: true, discussionArchive: true, taskRows: true }

function sampleConversation(patch: Partial<Conversation> = {}): Conversation {
  return Conversation.parse({
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Sample',
    titleLocked: false,
    agent: 'codex',
    workspacePath: '/code/antumi',
    projectPaths: ['/code/antumi'],
    managedWorkspace: false,
    sessionId: null,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  })
}

function sampleDiscussion(patch: Partial<Discussion> = {}): Discussion {
  return Discussion.parse({
    id: '22222222-2222-4222-8222-222222222222',
    title: 'Group',
    topic: 'Topic',
    format: 'roundtable',
    projectPaths: ['/code/antumi'],
    members: [],
    chairId: '00000000-0000-4000-8000-000000000001',
    maxRounds: 3,
    anonymous: false,
    state: 'done',
    step: null,
    round: 1,
    lastRound: 1,
    pinnedAt: null,
    archivedAt: null,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  })
}

function sampleTask(patch: Partial<Task> = {}): Task {
  return Task.parse({
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Task',
    details: '',
    status: 'running',
    agent: 'codex',
    repos: [],
    dependsOn: [],
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  })
}

describe('itemQuickActions & RowQuickActions', () => {
  it('offers pin then archive for an idle conversation and disables archive while busy', () => {
    const idle = itemQuickActions(conversationItem(sampleConversation()), ALL_SUPPORT)
    expect(idle.map((a) => ({ kind: a.kind, label: a.label, active: a.active, disabled: a.disabled }))).toEqual([
      { kind: 'pin', label: '置顶', active: false, disabled: undefined },
      { kind: 'archive', label: '归档', active: undefined, disabled: false },
    ])

    const busy = itemQuickActions(conversationItem(sampleConversation({ pinnedAt: 10, chat: { turn: 'running' } })), ALL_SUPPORT)
    expect(busy.map((a) => ({ kind: a.kind, label: a.label, active: a.active, disabled: a.disabled }))).toEqual([
      { kind: 'pin', label: '取消置顶', active: true, disabled: undefined },
      { kind: 'archive', label: '归档', active: undefined, disabled: true },
    ])
  })

  it('omits pin for archived conversations and archive for delegated members', () => {
    const archived = itemQuickActions(conversationItem(sampleConversation({ archivedAt: 20 })), ALL_SUPPORT)
    expect(archived.map((a) => [a.kind, a.label])).toEqual([['archive', '取消归档']])

    const delegated = itemQuickActions(conversationItem(sampleConversation({ parentConversationId: '44444444-4444-4444-8444-444444444444' })), ALL_SUPPORT)
    expect(delegated.map((a) => a.kind)).toEqual(['pin'])
  })

  it('supports discussions and active tasks consistently with context menus', () => {
    const disc = itemQuickActions(discussionItem(sampleDiscussion({ pinnedAt: 5 })), ALL_SUPPORT)
    expect(disc.map((a) => [a.kind, a.label, a.active])).toEqual([
      ['pin', '取消置顶', true],
      ['archive', '归档', undefined],
    ])

    const activeTask = itemQuickActions(taskItem(sampleTask({ status: 'running' }), sampleConversation({ taskId: '33333333-3333-4333-8333-333333333333' })), ALL_SUPPORT)
    expect(activeTask.map((a) => [a.kind, a.label])).toEqual([['pin', '置顶']])

    const doneTask = itemQuickActions(taskItem(sampleTask({ status: 'done' }), sampleConversation({ taskId: '33333333-3333-4333-8333-333333333333' })), ALL_SUPPORT)
    expect(doneTask).toEqual([])
  })

  it('renders buttons that stop click propagation', () => {
    const onPin = vi.fn()
    const onArchive = vi.fn()
    const tree = RowQuickActions({
      withFold: true,
      actions: [
        { kind: 'pin', label: '置顶', active: false, onClick: onPin },
        { kind: 'archive', label: '归档', onClick: onArchive },
      ],
    })
    const buttons = collect(tree).filter((node): node is ReactElement<{ onClick?: (event: { stopPropagation: () => void }) => void }> => node.type === 'button')
    expect(buttons).toHaveLength(2)
    const stopPropagation = vi.fn()
    buttons[0]?.props.onClick?.({ stopPropagation })
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(onPin).toHaveBeenCalledOnce()
  })

  it('acts once on a double click, and opens the row\'s menu on a right click', () => {
    const onArchive = vi.fn()
    const onContextMenu = vi.fn()
    const tree = RowQuickActions({ onContextMenu, actions: [{ kind: 'archive', label: '归档', onClick: onArchive }] })
    const button = collect(tree).find((node): node is ReactElement<{ onClick: (event: { stopPropagation: () => void; detail: number }) => void }> => node.type === 'button')
    for (const detail of [1, 2]) button?.props.onClick({ stopPropagation: vi.fn(), detail })
    expect(onArchive).toHaveBeenCalledOnce()
    expect(tree?.props.onContextMenu).toBe(onContextMenu)
  })
})
