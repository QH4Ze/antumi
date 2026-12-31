import { container, elements, handler } from './test-dom'
import { act, createElement, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ChangedFile, GitCommit, GitComparison, GitDetail, GitStatus } from '@antumi/protocol'
import { GitRepository } from './components/GitRepository'
import { HostScope } from './host-scope'
import { removeHost } from './hosts'
import { setLocale } from './i18n'
import { connected, fakeCore, HERE } from './test-two-hosts'

const lists = vi.hoisted(() => ({ drawn: 0 }))
vi.mock('./components/Inspector', async (original) => {
  const mod = await original<typeof import('./components/Inspector')>()
  return { ...mod, FileList: (props: Parameters<typeof mod.FileList>[0]) => { lists.drawn++; return mod.FileList(props) } }
})
// Neither draws in the test DOM: the branch tree looks elements up by id, a menu lays itself out.
vi.mock('./components/GitBranchTree', () => ({ GitBranchTree: () => null }))
vi.mock('./components/ContextMenu', async (original) => ({
  ...await original<typeof import('./components/ContextMenu')>(),
  ContextMenu: ({ children }: { children: ReactNode }) => children
}))

const changed = (path: string): ChangedFile => ({ path, oldPath: null, kind: 'modified', additions: null, deletions: null })
const FILES = [changed('src/b.ts'), changed('docs/guide.md'), changed('src/a.ts')]
const commit = (sha: string, subject: string): GitCommit => ({ sha, parents: [], subject, author: 'Someone', date: '2026-12-01T00:00:00Z', refs: [] })
const HEAD = commit('a'.repeat(40), 'the head')
const OLDER = commit('b'.repeat(40), 'an older one')
const status: GitStatus = {
  git: true, directory: '/code/app', branch: 'main', head: HEAD.sha, upstream: null, ahead: 0, behind: 0, changes: 0,
  branches: [], remotes: [], blocker: null, operation: null, conflicts: []
}
const detail: GitDetail = { commit: HEAD, message: 'the head', parent: null, files: FILES }
const comparison: GitComparison = { base: HEAD.sha, target: OLDER.sha, ancestor: null, ahead: 1, behind: 1, commits: [], files: FILES }

let root: Root
let page: ReturnType<typeof container>
const of = (name: string) => elements(page.node, (each) => each.getAttribute('class')?.split(' ').includes(name) ?? false)
const fire = async (element: ReturnType<typeof of>[number] | undefined, name: string, event: unknown = {}) => {
  if (!element) throw new Error('nothing there to act on')
  await act(async () => { handler(element, name)(event) })
}
const names = () => of('changed-file-name').map((each) => each.textContent)
const open = (path: string) => fire(of('changed-file').find((each) => each.getAttribute('title') === path), 'onClick')

beforeEach(async () => {
  lists.drawn = 0
  setLocale('en')
  connected(HERE, { rpc: fakeCore({
    'git.status': () => status,
    'git.history': () => ({ commits: [HEAD, OLDER], tips: [HEAD.sha], next: null }),
    'git.detail': () => detail,
    'git.compare': () => comparison,
    'git.diff': () => new Error('no diff here')
  }, ['git-commit-actions']).rpc })
  page = container()
  root = createRoot(page.element)
  await act(async () => { root.render(createElement(HostScope, { host: HERE }, createElement(GitRepository, { target: { kind: 'project', project: '/code/app' } }))) })
})
afterEach(() => {
  act(() => root.unmount())
  removeHost(HERE)
  setLocale('zh-CN')
})

const row = (subject: string) => of('git-commit-row').find((each) => each.textContent.includes(subject))
const button = (label: string) => elements(page.node, (each) => each.nodeName === 'BUTTON' && (each.getAttribute('aria-label') ?? each.textContent).startsWith(label))[0]
const showCommit = () => fire(row('the head'), 'onClick')
const showComparison = async () => {
  await fire(row('an older one'), 'onContextMenu', { preventDefault() {}, currentTarget: page.node })
  await fire(button('Compare with current branch'), 'onClick')
}

it.each([['a commit', showCommit], ['a comparison', showComparison]])('walks the files of %s in the order they are listed, without drawing the list again', async (_name, show) => {
  await show()
  expect(names()).toEqual(['b.ts src', 'a.ts src', 'guide.md docs'])
  expect(lists.drawn).toBe(2)
  lists.drawn = 0
  await open('src/b.ts')
  expect(of('file-diff')).toHaveLength(1)
  await fire(button('Next file'), 'onClick')
  await fire(button('Next file'), 'onClick')
  expect(of('file-diff')[0]?.textContent).toContain('guide.md')
  expect(lists.drawn).toBe(0)
})

it('shows the file list in a new language', async () => {
  await showCommit()
  const counts = () => of('changed-file-counts').map((each) => each.textContent)
  const english = counts()
  act(() => setLocale('zh-CN'))
  expect(counts()).toHaveLength(3)
  expect(counts()).not.toEqual(english)
})
