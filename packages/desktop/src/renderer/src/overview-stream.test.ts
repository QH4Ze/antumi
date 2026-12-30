import { describe, expect, it } from 'vitest'
import { ChatItem } from '@antumi/protocol'
import type { ActionableItem } from './attention'
import type { HostRow } from './overview'
import { itemOffer, lastSaid, nextWaiting, rowMark, rowOffer, streamRows, takesReply, type AnsweredRow, type AnsweredRows } from './overview-stream'
import { chat, HERE } from './test-two-hosts'

const request = (patch: Partial<NonNullable<ActionableItem['request']>> = {}): NonNullable<ActionableItem['request']> =>
  ({ requestId: 'r', kind: 'approval', tool: 'Bash', title: 'pnpm test', decisions: ['allow', 'deny'], open: 1, ...patch })
const item = (id: string | null, patch: Partial<ActionableItem> = {}): ActionableItem => ({
  target: { kind: 'conversation', id: id ?? 'none' }, title: 'T', agent: 'claude', projectPaths: [], conversationId: id,
  primaryReason: 'awaiting', reasons: ['awaiting'], request: request(), updatedAt: 0, ...patch
})
const row = (key: string, patch: Partial<HostRow> = {}): HostRow => ({
  key, host: HERE, kind: 'conversation', title: key, agent: 'claude', projectPaths: [], reason: '', detail: '', at: 0, waits: 1, conversationId: key, attention: item(key), ...patch
})

describe('what a row offers', () => {
  it.each([
    ['an approval with a plain allow', item('a'), 'approve'],
    ['one without', item('a', { request: request({ decisions: ['deny'] }) }), 'look'],
    ['a plan', item('a', { request: request({ tool: 'ExitPlanMode' }) }), 'plan'],
    ['a question', item('a', { request: request({ kind: 'question', tool: null }) }), 'question'],
    ['a question left in passing', item('a', { primaryReason: 'reply', request: request({ kind: 'question', tool: null, async: true }) }), 'question'],
    ['a turn that ended for the user to go on', item('a', { primaryReason: 'reply', request: null }), 'reply'],
    ['a request the core does not name', item('a', { request: null }), 'look'],
    ['a crash', item('a', { primaryReason: 'crashed', request: null }), 'retry'],
    ['a task to accept', item('a', { primaryReason: 'review', request: null }), 'review'],
    ['a task whose chat is not known', item(null, { primaryReason: 'reply', request: null }), 'look']
  ] as const)('%s', (_name, waiting, offer) => expect(itemOffer(waiting)).toBe(offer))

  it('reads the run that failed before what its chat asks, and an unread reply by its section', () => {
    expect(rowOffer(row('a', { failed: true }), 'mine')).toBe('page')
    expect(rowOffer(row('a'), 'unread')).toBe('read')
  })
})

describe('the excerpt', () => {
  const said = (id: string, text: string, patch: object = {}) => ChatItem.parse({ kind: 'assistant', id, stageId: 's', revision: 0, at: 0, text, streaming: false, ...patch })

  it('is the last the agent said with words in it, as plain text', () => {
    expect(lastSaid([said('1', 'First'), said('2', '## Done\n\n- **returnTo** wins\n- see [docs](https://x.y)'), said('3', '  ')])).toBe('Done returnTo wins see docs')
    expect(lastSaid([])).toBe('')
  })

  it('passes over a turn with nothing to say', () => {
    expect(lastSaid([said('1', 'Kept'), said('2', 'HEARTBEAT', { quiet: true })])).toBe('Kept')
  })
})

describe('the next one waiting', () => {
  const rows = [
    row('a'), row('review', { attention: item('review', { primaryReason: 'review' }) }), row('failed', { failed: true, attention: undefined }),
    row('b'), row('team', { kind: 'squad', attention: item('m1'), members: [item('m1'), item('m2')] })
  ]

  it('goes down the list and round again, past what is not answered in a chat', () => {
    expect(nextWaiting(rows, 'a')).toEqual({ id: 'b', count: 3 })
    expect(nextWaiting(rows, 'b')).toEqual({ id: 'm1', count: 3 })
    expect(nextWaiting(rows, 'm1')).toEqual({ id: 'm2', count: 3 })
    expect(nextWaiting(rows, 'm2')).toEqual({ id: 'a', count: 3 })
  })

  it('starts at the top from a chat that does not wait, and ends with the last', () => {
    expect(nextWaiting(rows, 'elsewhere')).toEqual({ id: 'a', count: 4 })
    expect(nextWaiting([row('a')], 'a')).toEqual({ id: null, count: 0 })
  })
})

describe('a reply written outside the chat', () => {
  const FEATURES = ['deferred-conversation-start']

  it('needs a core that keeps the message until the agent is up', () => {
    expect(takesReply(chat(1, 'A'), FEATURES)).toBe(true)
    expect(takesReply(chat(1, 'A'), [])).toBe(false)
  })

  it('is not for a chat only another agent speaks in', () => {
    expect(takesReply(chat(1, 'A', { parentConversationId: chat(2, 'B').id }), FEATURES)).toBe(false)
    expect(takesReply(chat(1, 'A', { squadRunId: chat(2, 'B').id }), FEATURES)).toBe(false)
  })
})

describe('rows answered here', () => {
  const [a, b, c] = [row('a'), row('b'), row('c')]
  const answered = (of: HostRow, index: number, phase: AnsweredRow['phase'], patch: Partial<AnsweredRow> = {}): AnsweredRows =>
    new Map([[`${of.host} ${of.key}`, { row: of, section: 'mine', index, mark: rowMark(of), phase, text: 'Allowed', ...patch }]])
  const shown = (rows: readonly HostRow[], of: AnsweredRows, section: 'mine' | 'unread' = 'mine') => streamRows(rows, of, section).map((each) => `${each.row.key}:${each.answered?.phase ?? '-'}`)

  it('stay where they stood whether or not the data has moved them on', () => {
    for (const phase of ['sending', 'done', 'leaving'] as const) {
      expect(shown([a, b, c], answered(b, 1, phase))).toEqual(['a:-', `b:${phase}`, 'c:-'])
      expect(shown([a, c], answered(b, 1, phase))).toEqual(['a:-', `b:${phase}`, 'c:-'])
    }
    expect(shown([], answered(b, 1, 'done'))).toEqual(['b:done'])
  })

  it('do not stand in the other group too before they have left', () => {
    expect(shown([b], answered(b, 1, 'done'), 'unread')).toEqual([])
    expect(shown([b], answered(b, 1, 'gone'), 'unread')).toEqual(['b:-'])
  })

  it('stay away once folded until the chat asks something else', () => {
    expect(shown([a, b], answered(b, 1, 'gone'))).toEqual(['a:-'])
    expect(shown([a, row('b', { attention: item('b', { request: request({ requestId: 'r2' }) }) })], answered(b, 1, 'gone'))).toEqual(['a:-', 'b:-'])
  })
})
