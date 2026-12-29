import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExternalSession } from '@antumi/protocol'
import { importSessions, sessionImportGroups, SessionImportGroup, SessionImportSettings } from './components/SessionImportSettings'
import { ResumableSessionList } from './components/ResumableSessions'
import { setLocale } from './i18n'
import { sessionsToResume } from './resumable-sessions'
import { renderToStaticMarkup, testCore, TEST_HOST } from './test-host'
import { chat, fakeCore } from './test-two-hosts'

vi.mock('./core-store', async (original) => {
  const actual = await original<typeof import('./core-store')>()
  return { ...actual, useCore: (select: (state: import('./core-store').CoreState) => unknown) => select(testCore.getState()) }
})

const session: ExternalSession = { agent: 'cursor', sessionId: 'desktop:composer', cwd: '/project/app', title: 'Fix the app', firstPrompt: 'Investigate', startedAt: 100, updatedAt: 200, status: 'new', conversationId: null, problem: null, source: 'desktop', continuation: 'handoff' }
const renderGroup = (members: ExternalSession[]) => renderToStaticMarkup(createElement(SessionImportGroup, { project: session.cwd, members, chosen: new Set<string>(), busy: false, expanded: true, toggle: () => {}, onExpand: () => {} }))
afterEach(() => {
  testCore.setState({ connection: 'connecting', rpc: null })
  setLocale('zh-CN')
})
describe('imported session presentation', () => {
  it('offers the last 30 days by default and keeps the original controls on older cores', () => {
    const render = (features: string[]) => {
      testCore.setState({ connection: 'connected', rpc: fakeCore({}, features).rpc })
      return renderToStaticMarkup(createElement(SessionImportSettings))
    }
    const legacy = render(['session-import'])
    expect(legacy).toContain('列出近 30 天活跃的会话')
    expect(legacy).not.toContain('最后活动时间')
    const paged = render(['session-import', 'session-import-pages'])
    expect(paged).toContain('最后活动时间')
    expect(paged).toContain('近 30 天')
  })

  it('only clears completed batches when importing a large selection', async () => {
    const picked = Array.from({ length: 101 }, (_, i) => ({ ...session, sessionId: String(i) }))
    let batch = 0
    const core = fakeCore({ 'sessionImports.import': () => ++batch === 1
      ? { conversations: picked.slice(0, 100).map((s, i) => chat(i, s.title)) } : new Error('unavailable') })
    testCore.setState({ connection: 'connected', rpc: core.rpc })
    const { completed } = await importSessions(TEST_HOST, picked)
    expect(completed.size).toBe(100)
    expect(completed.has('cursor:100')).toBe(false)
    expect(core.params('sessionImports.import')[1]).toEqual({ sessions: [{ agent: 'cursor', sessionId: '100' }] })
  })

  it('distinguishes desktop handoffs and disables sessions whose folder is gone', () => {
    setLocale('en')
    const html = renderGroup([session, { ...session, sessionId: 'missing', title: 'Missing folder', problem: 'missing-cwd' }])
    expect(html).toContain('Desktop')
    expect(html).toContain('History handoff')
    expect(html).toContain('disabled=""')
    expect(html).toContain('Missing folder')
  })
  it('keeps old core responses displayable without source or continuation metadata', () => {
    const html = renderGroup([{ ...session, source: undefined, continuation: undefined }])
    expect(html).toContain('Fix the app')
    expect(html).not.toContain('历史移交')
  })
  it('shows handoff behavior among the sessions to go on with', () => {
    const html = renderToStaticMarkup(createElement(ResumableSessionList, { sessions: [session], onResume: () => {} }))
    expect(html).toContain('桌面')
    expect(html).toContain('历史移交')
    expect(html).toContain('接着聊')
    expect(html).toContain('resumable-session-meta"><span>Cursor</span>')
  })

  it('lists worktrees under the source project and offers only its most recent session to resume', () => {
    const first = { ...session, sessionId: 'first', cwd: '/worktrees/ww-one', projectGroupPath: session.cwd, updatedAt: 400 }
    const second = { ...first, sessionId: 'second', cwd: '/worktrees/ww-two', updatedAt: 350 }
    const elsewhere = { ...session, sessionId: 'elsewhere', cwd: '/other/app', updatedAt: 300 }
    const sessions = [first, second, elsewhere, session]
    expect([...sessionImportGroups(sessions)]).toEqual([[session.cwd, [first, second, session]], [elsewhere.cwd, [elsewhere]]])
    expect(renderGroup([first])).toContain(first.cwd)
    expect(sessionsToResume(sessions)).toEqual([first, elsewhere])
  })
})
