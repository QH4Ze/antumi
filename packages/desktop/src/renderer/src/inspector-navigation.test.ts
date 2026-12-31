import { container, elements, handler } from './test-dom'
import { act, createElement, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChangedFile, FolderChanges, RepoChanges } from '@antumi/protocol'
import { orderedChangedFiles } from './changed-file-tree'
import { ConversationInspector } from './components/ConversationInspector'
import { TaskInspector } from './components/TaskInspector'
import { HostScope } from './host-scope'
import { removeHost } from './hosts'
import { setLocale } from './i18n'
import { setPreference } from './preferences'
import { chat, connected, fakeCore, HERE, task, uuid } from './test-two-hosts'
import { showInspectorFile, useWindow } from './window-store'

vi.mock('./changed-file-tree', { spy: true })

const changed = (path: string): ChangedFile => ({ path, oldPath: null, kind: 'modified', additions: 1, deletions: 0 })
const APP = { path: '/code/app', branch: 'main', commits: [] }
const WEB = { path: '/code/web', branch: 'main', commits: [] }
let files: ChangedFile[]
const folders = (): FolderChanges[] => [{ ...APP, head: 'abc', files }, { ...WEB, head: 'def', files: [changed('site.ts')] }]
const repos = (): RepoChanges[] => [{ ...APP, base: 'abc', files }, { ...WEB, base: 'def', files: [changed('site.ts')] }]

const conversation = chat(1, 'A chat', { projectPaths: ['/code/app', '/code/web'] })
const running = task(1, 'A task', { repos: [
  { path: '/code/app', startRef: null, start: null, branch: 'work', worktreePath: '/worktrees/app' },
  { path: '/code/web', startRef: null, start: null, branch: 'work', worktreePath: '/worktrees/web' }
] })
const size = { widthRatio: 0.4, onWidthRatioChange: () => {} }

let root: Root
let page: ReturnType<typeof container>
const button = (label: string) => elements(page.node, (each) => each.nodeName === 'BUTTON' && each.getAttribute('aria-label') === label)[0]
const press = async (label: string) => {
  const found = button(label)
  if (!found) throw new Error(`no button ${label}`)
  await act(async () => { handler(found, 'onClick')({}) })
}
const place = () => elements(page.node, (each) => each.getAttribute('class') === 'file-diff-count')[0]?.textContent
const shown = () => useWindow.getState().inspectorFile?.file

beforeEach(() => {
  files = [changed('b.ts'), changed('src/a.ts')]
  setLocale('en')
  setPreference('changedFilesView', 'list')
  useWindow.setState({ inspectorFile: null, taskInspectorTab: 'changes', conversationInspectorTab: 'changes' })
  connected(HERE, { rpc: fakeCore({
    'conversations.changes': folders,
    'tasks.changes': repos,
    'conversations.diff': () => new Error('no diff here'),
    'tasks.diff': () => new Error('no diff here')
  }).rpc })
  page = container()
  root = createRoot(page.element)
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  setPreference('changedFilesView', 'list')
  setLocale('zh-CN')
})

const cases: [string, 'conversation' | 'task', (updatedAt: number) => ReactElement][] = [
  ['a conversation', 'conversation', (updatedAt) => createElement(ConversationInspector, { ...size, conversation: { ...conversation, updatedAt } })],
  ['a task', 'task', (updatedAt) => createElement(TaskInspector, { ...size, task: { ...running, updatedAt } })]
]

it.each(cases)('walks the changed files of %s, sorting them again only for new files or another view', async (_name, kind, inspector) => {
  const draw = (updatedAt: number) => act(async () => { root.render(createElement(HostScope, { host: HERE }, inspector(updatedAt))) })
  await draw(1)
  vi.mocked(orderedChangedFiles).mockClear()
  await draw(1)
  expect(orderedChangedFiles).not.toHaveBeenCalled()

  await act(async () => { showInspectorFile(kind, uuid(1), '/code/app', 'b.ts') })
  expect(place()).toBe('1 / 3')
  await press('Next file')
  expect([shown(), place()]).toEqual(['src/a.ts', '2 / 3'])
  await press('Next file')
  expect([shown(), place()]).toEqual(['site.ts', '3 / 3'])
  expect(orderedChangedFiles).toHaveBeenCalledTimes(2)

  // Folders come first in the tree
  await act(async () => { setPreference('changedFilesView', 'tree') })
  await press('Previous file')
  expect([shown(), place()]).toEqual(['b.ts', '2 / 3'])

  files = [changed('a.ts'), ...files]
  await draw(2)
  expect(place()).toBe('3 / 4')
  await press('Previous file')
  expect([shown(), place()]).toEqual(['a.ts', '2 / 4'])
})
