import { beforeEach, describe, expect, it } from 'vitest'
import { Conversation, MAX_TASK_REPOS } from '@antumi/protocol'
import { conversationItem } from './conversation-list-items'
import { DEFAULT_HOST_PREFERENCES, setHostPreference, useHostPreferences } from './host-preferences'
import { setProjectColor } from './project-colors'
import { renameProject } from './project-names'
import { isProjectPinned, markProjectConversationsRead, migrateProjectPreferences, pinProject, projectAdditionalFolders, projectSourceFolders, projectUnseenIds, setProjectAdditionalFolders } from './project-settings'
import { TEST_HOST, testCore } from './test-host'

const chat = (n: number, patch: Partial<Conversation> = {}) => conversationItem(Conversation.parse({
  id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`,
  title: `会话 ${n}`,
  titleLocked: false,
  agent: 'claude',
  workspacePath: '/code/app',
  projectPaths: ['/code/app'],
  managedWorkspace: false,
  sessionId: null,
  createdAt: n,
  updatedAt: n,
  ...patch
}))

beforeEach(() => {
  useHostPreferences.of(TEST_HOST).setState(DEFAULT_HOST_PREFERENCES, true)
  testCore.setState({ unseen: {}, routines: [] })
})

describe('project settings', () => {
  it('pins and unpins projects by normalized path without duplicates', () => {
    expect(isProjectPinned(TEST_HOST, '/code/app')).toBe(false)
    pinProject(TEST_HOST, '/code/app/', true)
    pinProject(TEST_HOST, '/code/app', true)
    pinProject(TEST_HOST, '/code/web', true)
    expect(useHostPreferences.of(TEST_HOST).getState().pinnedProjects).toEqual(['/code/app', '/code/web'])
    expect(isProjectPinned(TEST_HOST, '/code/app')).toBe(true)

    pinProject(TEST_HOST, '/code/app/', false)
    expect(useHostPreferences.of(TEST_HOST).getState().pinnedProjects).toEqual(['/code/web'])
    expect(isProjectPinned(TEST_HOST, '/code/app')).toBe(false)
  })

  it('stores deduplicated additional source folders excluding the primary and enforces the repo cap', () => {
    setProjectAdditionalFolders(TEST_HOST, '/code/app/', ['/code/app', '/code/shared/', '/code/shared', '/code/docs'])
    expect(projectAdditionalFolders(TEST_HOST, '/code/app')).toEqual(['/code/shared/', '/code/docs'])
    expect(projectSourceFolders(TEST_HOST, '/code/app')).toEqual(['/code/app', '/code/shared/', '/code/docs'])

    const tooMany = Array.from({ length: MAX_TASK_REPOS + 4 }, (_, index) => `/code/extra-${index}`)
    setProjectAdditionalFolders(TEST_HOST, '/code/app', tooMany)
    expect(projectAdditionalFolders(TEST_HOST, '/code/app')).toHaveLength(MAX_TASK_REPOS - 1)

    setProjectAdditionalFolders(TEST_HOST, '/code/app', [])
    expect(useHostPreferences.of(TEST_HOST).getState().projectSourceFolders).toEqual({})
  })

  it('migrates pin, colour, name, source folders and manual project order when the primary folder changes', () => {
    pinProject(TEST_HOST, '/code/old', true)
    setProjectColor(TEST_HOST, '/code/old', 'green')
    renameProject(TEST_HOST, '/code/old', 'Old Label')
    setProjectAdditionalFolders(TEST_HOST, '/code/old', ['/code/lib'])
    setHostPreference(TEST_HOST, 'conversationSidebarOrder', { projects: ['project:/code/old', 'project:/code/other'], rows: {}, children: {} })

    migrateProjectPreferences(TEST_HOST, '/code/old', '/code/new')
    const state = useHostPreferences.of(TEST_HOST).getState()
    expect(state.pinnedProjects).toEqual(['/code/new'])
    expect(state.projectColors).toEqual({ '/code/new': 'green' })
    expect(state.projectNames).toEqual({})
    expect(state.projectSourceFolders).toEqual({})
    expect(state.conversationSidebarOrder.projects).toEqual(['project:/code/new', 'project:/code/other'])
  })

  it('keeps source preferences when some items remain in the original project folder', () => {
    pinProject(TEST_HOST, '/code/old', true)
    setProjectColor(TEST_HOST, '/code/old', 'blue')
    renameProject(TEST_HOST, '/code/old', 'Kept')
    setProjectAdditionalFolders(TEST_HOST, '/code/old', ['/code/lib'])
    setHostPreference(TEST_HOST, 'conversationSidebarOrder', { projects: ['project:/code/old'], rows: {}, children: {} })

    migrateProjectPreferences(TEST_HOST, '/code/old', '/code/new', { keepSource: true })
    const state = useHostPreferences.of(TEST_HOST).getState()
    expect(state.pinnedProjects).toEqual(['/code/old', '/code/new'])
    expect(state.projectColors).toEqual({ '/code/old': 'blue', '/code/new': 'blue' })
    expect(state.projectNames).toEqual({ '/code/old': 'Kept' })
    expect(state.projectSourceFolders).toEqual({ '/code/old': ['/code/lib'] })
    expect(state.conversationSidebarOrder.projects).toEqual(['project:/code/old', 'project:/code/new'])
  })

  it('collects unseen active conversations in a project and marks them read without touching other projects', () => {
    const a = chat(1)
    const b = chat(2, { archivedAt: 10 })
    const c = chat(3)
    const other = chat(4, { workspacePath: '/code/other', projectPaths: ['/code/other'] })
    testCore.setState({ unseen: { [a.id]: true, [b.id]: true, [other.id]: true } })

    const ids = projectUnseenIds([a, b, c])
    expect(ids).toEqual([a.id])

    markProjectConversationsRead(ids)
    expect(testCore.getState().unseen).toEqual({ [b.id]: true, [other.id]: true })
  })
})
