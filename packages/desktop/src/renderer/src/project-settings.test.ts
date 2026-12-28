import { beforeEach, describe, expect, it } from 'vitest'
import { Conversation, MAX_TASK_REPOS } from '@antumi/protocol'
import { conversationItem } from './conversation-list-items'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from './host-preferences'
import { canonicalFolderKey, isProjectPinned, pinProject, projectAdditionalFolders, projectUnseenIds, setProjectAdditionalFolders } from './project-settings'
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

  it('gives one key to the ways of writing a folder, and keeps folders that may differ apart', () => {
    expect(canonicalFolderKey(' /code/x/.././app/ ')).toBe('/code/app')
    expect(canonicalFolderKey('/../code//app')).toBe('/code/app')
    expect(canonicalFolderKey('C:\\Code\\.\\App\\')).toBe(canonicalFolderKey('c:/code/sub/../app'))
    expect(canonicalFolderKey('C:\\..\\app')).toBe('c:/app')
    expect(canonicalFolderKey('\\\\server\\share\\app\\')).toBe(canonicalFolderKey('//server/share/app'))

    // Case tells folders apart on Linux, also where Windows reaches them through \\wsl.localhost.
    expect(canonicalFolderKey('/code/App')).not.toBe(canonicalFolderKey('/code/app'))
    expect(canonicalFolderKey('//code/App')).not.toBe(canonicalFolderKey('//code/app'))
    expect(canonicalFolderKey('\\\\wsl.localhost\\Ubuntu\\App')).not.toBe(canonicalFolderKey('\\\\wsl.localhost\\Ubuntu\\app'))
    expect(canonicalFolderKey('/')).toBe('')
  })

  it('stores deduplicated additional source folders excluding the primary and enforces the repo cap', () => {
    setProjectAdditionalFolders(TEST_HOST, '/code/app/', ['/code/app', '/code/./app', '/code/shared/', '/code/x/../shared', '/code/docs'])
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

  it('collects all non-archived unread conversations for project places, including pinned or filtered ones', () => {
    const normal = chat(1)
    const pinned = chat(2, { pinnedAt: 1 })
    const archived = chat(3, { archivedAt: 10 })
    const read = chat(4)
    const other = chat(5, { workspacePath: '/code/other', projectPaths: ['/code/other'] })
    const conversations = Object.fromEntries([normal, pinned, archived, read, other].flatMap((item) => item.kind === 'conversation' ? [[item.id, item.conversation]] : []))
    testCore.setState({ conversations, unseen: { [normal.id]: true, [pinned.id]: true, [archived.id]: true, [other.id]: true } })

    expect(projectPlacesUnseenIds([{ host: TEST_HOST, project: '/code/app/' }])).toEqual([normal.id, pinned.id])
  })
})
