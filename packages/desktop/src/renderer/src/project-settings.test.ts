import { beforeEach, describe, expect, it } from 'vitest'
import { Conversation, MAX_TASK_REPOS, Task } from '@antumi/protocol'
import { conversationItem, itemConversation, taskItem } from './conversation-list-items'
import { DEFAULT_HOST_PREFERENCES, useHostPreferences } from './host-preferences'
import { activeProjectPlace, canonicalFolderKey, isProjectPinned, pinProject, projectAdditionalFolders, projectPlacesUnseenIds, projectUnseenIds, setProjectAdditionalFolders } from './project-settings'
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

  it('collects the unread of all of a project\'s rows, by the project each is listed under', () => {
    const normal = chat(1)
    const pinned = chat(2, { pinnedAt: 1 })
    const read = chat(3)
    const other = chat(4, { workspacePath: '/code/other', projectPaths: ['/code/other'] })
    // A running task's chat is in the task's worktree, not in the project's folder.
    const worktree = { workspacePath: '/worktrees/1/app', projectPaths: ['/worktrees/1/app'] }
    const taskRow = (n: number, status: Task['status']) => {
      const item = chat(n, worktree)
      if (item.kind !== 'conversation') throw new Error('not a conversation')
      return taskItem(Task.parse({ id: `task-${n}`, title: 'Task', details: '', status, repos: [{ path: '/code/app', worktreePath: '/worktrees/1/app', branch: 'main' }], dependsOn: [], agent: 'claude', createdAt: 0, updatedAt: 0 }), item.conversation)
    }
    const running = taskRow(5, 'running')
    const accepted = taskRow(6, 'done')
    const items = [normal, pinned, read, other, running, accepted]
    const chats = items.flatMap((item) => itemConversation(item) ?? [])
    testCore.setState({
      conversations: Object.fromEntries(chats.map((each) => [each.id, each])),
      unseen: Object.fromEntries(chats.filter((each) => each.id !== read.id).map((each) => [each.id, true as const]))
    })

    expect(projectPlacesUnseenIds([{ host: TEST_HOST, project: '/code/app' }], [{ host: TEST_HOST, value: { items } }]))
      .toEqual([normal.id, pinned.id, itemConversation(running)?.id])
    expect(projectPlacesUnseenIds([{ host: 'ssh:box', project: '/code/app' }], [{ host: TEST_HOST, value: { items } }])).toEqual([])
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
