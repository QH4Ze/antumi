import { describe, expect, it } from 'vitest'
import { matchesTodoKey, refusedTodo, sameTodoMatter, TODO_HANDLED_MS, TODO_REMOVED_MS, todoMatterKey } from './todo-matter'
import { TodoItem, TodoLink } from './todos'

const linked = (link: string, text = 'x') => ({ text, link })

describe('sameTodoMatter', () => {
  const pr = 'https://github.com/acme/web/pull/12'
  it.each([
    [pr, 'https://github.com/acme/web/pull/12/files'],
    [pr, 'https://github.com/acme/web/pull/12/commits/abc123'],
    [pr, 'https://github.com/acme/web/pull/12/'],
    [pr, 'https://github.com/acme/web/pull/12.diff'],
    [pr, 'http://www.github.com/Acme/Web/pull/12?w=1#discussion_r99'],
    [pr, 'https://github.com/acme/web/issues/12#issuecomment-1'],
    ['https://gitlab.com/g/sub/app/-/merge_requests/3', 'https://gitlab.com/g/sub/app/-/merge_requests/3/diffs?tab=1'],
    ['https://gitlab.com/g/app/-/issues/3', 'https://gitlab.com/g/app/issues/3'],
    ['https://bitbucket.org/acme/web/pull-requests/8', 'https://bitbucket.org/acme/web/pull-requests/8/overview'],
    ['https://acme.atlassian.net/browse/OPS-12', 'https://acme.atlassian.net/browse/OPS-12?focusedCommentId=4'],
    ['https://linear.app/acme/issue/ENG-7/old-title', 'https://linear.app/acme/issue/ENG-7/new-title'],
    ['https://example.com/a?id=1&utm_source=mail', 'https://EXAMPLE.com/a/?id=1#part'],
    ['https://example.com/a?b=2&a=1', 'https://example.com/a?a=1&b=2']
  ])('takes %s and %s for one', (a, b) => {
    expect(sameTodoMatter(linked(a, '检查挂了'), linked(b, '等你评审'))).toBe(true)
    expect(todoMatterKey(linked(a))).toBe(todoMatterKey(linked(b)))
  })

  it.each([
    [pr, 'https://github.com/acme/web/pull/120'],
    [pr, 'https://github.com/acme/api/pull/12'],
    ['https://gitlab.com/g/app/-/merge_requests/3', 'https://gitlab.com/g/app/-/issues/3'],
    ['https://example.com/a?id=1', 'https://example.com/a?id=2'],
    ['https://acme.slack.com/archives/C1/p1?thread_ts=1.1', 'https://acme.slack.com/archives/C1/p1?thread_ts=2.2'],
    ['https://mail.example.com/#inbox/1', 'https://mail.example.com/#inbox/2']
  ])('keeps %s and %s apart, whatever they say', (a, b) => {
    expect(sameTodoMatter(linked(a), linked(b))).toBe(false)
  })

  it.each([
    ['  登录页  等你验收 ', '登录页 等你验收', true],
    ['「登录页」检查挂了，看看！', '"登录页"检查挂了, 看看!', true],
    ['CI 挂了（web）。', 'ci 挂了(web)', true],
    ['Review the Login page.', 'review the  login page', true],
    ['ＰＲ １２ 等评审', 'pr 12 等评审', true],
    ['登录页等你验收', '注册页等你验收', false],
    ['Review PR 12', 'Review PR 13', false]
  ])('compares %s with %s by their words', (a, b, same) => {
    expect(sameTodoMatter({ text: a }, { text: b })).toBe(same)
  })

  it('goes by the words where only one has a link', () => {
    expect(sameTodoMatter(linked(pr, 'PR 等你评审'), { text: 'PR 等你评审' })).toBe(true)
    expect(sameTodoMatter(linked(pr, 'PR 等你评审'), { text: '别的事' })).toBe(false)
    expect(matchesTodoKey(linked(pr, 'PR 等你评审'), todoMatterKey({ text: 'PR 等你评审。' }))).toBe(true)
    expect(matchesTodoKey({ text: 'x' }, todoMatterKey(linked(pr)))).toBe(false)
  })
})

describe('refusedTodo', () => {
  const now = 100 * 86_400_000
  const item = (patch: Partial<TodoItem>): TodoItem => TodoItem.parse({ id: 'i', text: 'PR 等你评审', owner: 'user', done: false, createdAt: 0, doneAt: null, ...patch })
  const matter = { text: 'PR 等你评审' }
  const refused = (patch: Partial<TodoItem>) => refusedTodo(matter, [item(patch)], [], now)

  it('refuses what is open, and what the user ticked or handed over within 14 days', () => {
    expect(refused({})).toBe('open')
    expect(refused({ done: true, doneAt: now - TODO_HANDLED_MS })).toBe('handled')
    expect(refused({ done: true, doneAt: now - TODO_HANDLED_MS - 1 })).toBeNull()
    expect(refused({ handedAt: now - TODO_HANDLED_MS })).toBe('handled')
    expect(refused({ handedAt: now - TODO_HANDLED_MS - 1 })).toBe('open')
  })

  it('takes again what the agent ticked itself, unless the user had handed it over', () => {
    expect(refused({ done: true, doneAt: now, doneBy: 'agent' })).toBeNull()
    expect(refused({ done: true, doneAt: now, doneBy: 'agent', handedAt: now })).toBe('handled')
  })

  it('refuses what the user deleted within 30 days', () => {
    const removed = (at: number) => refusedTodo(matter, [], [{ key: todoMatterKey(matter), at }], now)
    expect(removed(now - TODO_REMOVED_MS)).toBe('removed')
    expect(removed(now - TODO_REMOVED_MS - 1)).toBeNull()
  })
})

describe('TodoLink', () => {
  it('takes web pages only', () => {
    expect(TodoLink.safeParse('https://example.com/a').success).toBe(true)
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'example.com', `https://example.com/${'a'.repeat(1000)}`]) expect(TodoLink.safeParse(bad).success).toBe(false)
  })
})
