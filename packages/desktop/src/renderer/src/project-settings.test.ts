import { beforeEach, describe, expect, it } from 'vitest'
import { Conversation, MAX_TASK_REPOS } from '@antumi/protocol'
import { conversationItem } from './conversation-list-items'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from './host-preferences'
import { activeProjectPlace, isProjectPinned, pinProject, projectAdditionalFolders, projectUnseenIds, setProjectAdditionalFolders } from './project-settings'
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
  testCore.setState({ conversations: {}, unseen: {}, routines: [] })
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

    const tooMany = Array.from({ length: MAX_TASK_REPOS + 4 }, (_, index) => `/code/extra-${index}`)
    setProjectAdditionalFolders(TEST_HOST, '/code/app', tooMany)
    expect(projectAdditionalFolders(TEST_HOST, '/code/app')).toHaveLength(MAX_TASK_REPOS - 1)

    setProjectAdditionalFolders(TEST_HOST, '/code/app', [])
    expect(useHostPreferences.of(TEST_HOST).getState().projectSourceFolders).toEqual({})
  })

  it('collects the unread conversations of a project, leaving out archived ones', () => {
    const a = chat(1)
    const b = chat(2, { archivedAt: 10 })
    const c = chat(3)
    const other = chat(4, { workspacePath: '/code/other', projectPaths: ['/code/other'] })
    const conversations = Object.fromEntries([a, b, c, other].flatMap((item) => item.kind === 'conversation' ? [[item.id, item.conversation]] : []))
    testCore.setState({ conversations, unseen: { [a.id]: true, [b.id]: true, [other.id]: true } })

    expect(projectUnseenIds([a, b, c])).toEqual([a.id])
  })

  it('chooses the first online host place for merged project actions and falls back to lead when all are offline', () => {
    const places = [
      { host: 'ssh:box-a' as const, project: '/a/app' },
      { host: 'local' as const, project: '/local/app' }
    ]
    expect(activeProjectPlace(places, (host) => host === 'ssh:box-a')).toEqual(places[1])
    expect(activeProjectPlace(places, () => false)).toEqual(places[0])
    expect(activeProjectPlace(places, () => true)).toEqual(places[0])
    expect(activeProjectPlace([], () => false)).toBeUndefined()
  })
})
