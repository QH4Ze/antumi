import { createElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { Conversation, PullRequestLink, Task } from '@antumi/protocol'
import { useWindow } from '../window-store'
import { setLocale } from '../i18n'
import { pullRequestBlockerText, pullRequestProblemText } from '../labels'
import { PullRequestPanel } from './PullRequestPanel'
import { ConversationPullRequests } from './PullRequestStatus'
import { testCore, renderToStaticMarkup } from '../test-host'

vi.mock('zustand', async (original) => {
  const actual = await original<typeof import('zustand')>()
  return { ...actual, create: <T>() => (initializer: StateCreator<T>) => {
    const store = actual.create(initializer)
    return Object.assign((selector: (state: T) => unknown) => selector(store.getState()), store)
  } }
})

const task = Task.parse({ id: '11111111-1111-4111-8111-111111111111', title: 'Add CNB', details: '', agent: 'claude', status: 'review', repos: [], dependsOn: [], createdAt: 1, updatedAt: 1 })
const link = PullRequestLink.parse({
  taskId: task.id, repoPath: '/project', repo: { host: 'cnb', owner: 'team/sub', name: 'app' },
  number: 3, url: 'https://cnb.cool/team/sub/app/-/pulls/3', headBranch: 'antumi/test', base: 'main', problem: null, fetchedAt: null, refreshing: false,
  status: { state: 'open', draft: false, title: 'Add CNB', headSha: 'a'.repeat(40), base: 'main', mergeable: 'mergeable', checks: [], reviews: [], comments: [], mergedAt: null, updatedAt: 0 }
})

beforeEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  setLocale('zh-CN')
})

it('offers a CNB browser action instead of an unsupported merge method', () => {
  const html = renderToStaticMarkup(createElement(PullRequestPanel, { link, unpushed: 0, onClose: () => {} }))
  expect(html).toContain('在 CNB 合并')
  expect(html).not.toContain('aria-label="合并方式')
  expect(html).toContain('https://cnb.cool/team/sub/app/-/pulls/3')
})

it('keeps the in-app merge choices for existing GitHub repositories', () => {
  const html = renderToStaticMarkup(createElement(PullRequestPanel, { link: { ...link, repo: { ...link.repo, host: 'github' } }, unpushed: 0, onClose: () => {} }))
  expect(html).toContain('aria-label="合并方式')
  expect(html).not.toContain('在 CNB 合并')
})

it('offers to push what the pull request does not have yet, and folds the checks that need nothing', () => {
  const checks = [{ id: 'run:1', name: 'unit (macos)', state: 'failure' as const, url: null, completedAt: null }, { id: 'run:2', name: 'lint', state: 'success' as const, url: null, completedAt: null }]
  const html = renderToStaticMarkup(createElement(PullRequestPanel, { link: { ...link, status: link.status && { ...link.status, checks } }, unpushed: 2, onClose: () => {} }))
  expect(html).toContain('2 个提交待推送')
  expect(html).toContain('unit (macos)')
  expect(html).toContain('1 项通过')
  expect(html).not.toContain('lint')
})

it('shows a chat its pull request above the composer, a plain one as a task\'s, and none in a member\'s chat', () => {
  const plain = Conversation.parse({ id: '22222222-2222-4222-8222-222222222222', title: 'c', titleLocked: false, agent: 'claude', workspacePath: '/project', projectPaths: ['/project'], managedWorkspace: false, sessionId: null, createdAt: 1, updatedAt: 1 })
  testCore.setState({ tasks: { [task.id]: task }, pullRequests: { [task.id]: [link], [plain.id]: [{ ...link, taskId: plain.id, of: 'conversation', number: 9 }] } })
  const chip = (conversation: Conversation) => renderToStaticMarkup(createElement(ConversationPullRequests, { conversation }))
  expect(chip(plain)).toContain('#9')
  expect(chip(plain)).toContain('✓ 可以合并')
  expect(chip({ ...plain, taskId: task.id })).toContain('#3')
  expect(chip({ ...plain, parentConversationId: task.id })).toBe('')
})

it('explains the CNB plugin and extra permissions, with localized error labels', () => {
  const text = pullRequestBlockerText({ blocker: 'auth', repo: link.repo, base: null, baseFallback: null })
  expect(text).toContain('CNB 插件')
  expect(text).toContain('repo-basic-info:r')
  expect(text).toContain('repo-pr:rw')
  setLocale('en')
  expect(pullRequestProblemText({ code: 'auth-failed', message: 'internal detail' }, 'cnb')).toBe('CNB rejected the credential; sign in again')
  setLocale('zh-CN')
})
