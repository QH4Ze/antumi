import { describe, expect, it } from 'vitest'
import { AgentProfile, AgentWork, Conversation } from '@antumi/protocol'
import type { AgentWaiting } from './agent-status'
import { asksKey, openThreadsKey, workCallText, workListed, workRunText } from './agent-work'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

const handed = (waits: string) => ({ kind: 'task', id: id(3), name: 'Codex', title: '修登录', state: waits, waits, parentId: id(4), parentTitle: '主会话', taskId: 'task-1', conversationId: null, updatedAt: 1 })

describe('workListed', () => {
  const task = (n: number, status: string, awaitingInput = false) => ({ id: id(n), title: 't', status, awaitingInput, via: 'assigned', updatedAt: n })
  const call = (n: number, state: string) => ({ id: id(n), parentId: id(6), parentTitle: '主会话', conversationId: id(9), instruction: '查一下', state, updatedAt: 1 })
  const run = (n: number, fields: object) => ({ id: id(n), routineId: id(8), title: '晨报', status: 'started', outcome: null, conversationId: null, at: n, ...fields })
  const chat = (n: number, fields: Partial<Conversation> = {}) => Conversation.parse({
    id: id(n), title: 't', titleLocked: false, agent: 'claude', workspacePath: '/p', projectPaths: [], managedWorkspace: true, sessionId: 's', chat: { turn: 'running' }, createdAt: 0, updatedAt: 0, ...fields
  })
  const waits = (key: string, kind: AgentWaiting['kind']): AgentWaiting => ({ key, kind, asks: 'confirm', count: 1, label: '', title: null, target: { kind: 'conversation', id: key }, updatedAt: 1 })
  const listed = (fields: object, waiting: AgentWaiting[] = [], working: Conversation[] = []) => workListed(AgentWork.parse({ tasks: [], calls: [], runs: [], ...fields }), waiting, working)

  it('lists what waits on the user there, and nowhere else', () => {
    const { waiting, tasks, calls } = listed({ tasks: [task(1, 'running', true), task(2, 'running'), task(3, 'review')], calls: [call(5, 'awaiting')] }, [waits(`task:${id(1)}`, 'task'), waits(id(9), 'conversation')])
    expect(waiting.map((each) => each.key)).toEqual([`task:${id(1)}`, id(9)])
    expect(tasks.map((each) => each.id)).toEqual([id(2), id(3)])
    expect(calls).toEqual([])
    // Asking its caller, it waits on nobody here.
    expect(listed({ calls: [call(5, 'awaiting')] }).calls).toHaveLength(1)
  })

  it('has what it handed out by its own name in place of its conversation\'s', () => {
    const kept = listed({ handedOut: [handed('owner'), handed('running'), handed('caller')] }, [waits(`handed:${id(4)}`, 'handedOut'), waits(`review:${id(5)}`, 'review')])
    expect(kept.heldOut.map((each) => each.waits)).toEqual(['owner'])
    expect(kept.handedOut.map((each) => each.waits)).toEqual(['running', 'caller'])
    expect(kept.waiting.map((each) => each.key)).toEqual([`review:${id(5)}`])
  })

  it('names its conversations at work where nothing else listed is that work', () => {
    const only = (fields: object, conversation: Conversation) => listed(fields, [], [conversation]).conversations.length
    expect(only({}, chat(4))).toBe(1)
    expect(only({ calls: [call(5, 'running')] }, chat(9))).toBe(0)
    expect(only({ tasks: [task(1, 'running')] }, chat(4, { taskId: id(1) }))).toBe(0)
    const delegating = { delegation: { open: 1, awaiting: 0, writing: false } }
    expect(only({ handedOut: [handed('running')] }, chat(4, { chat: { turn: 'idle' }, ...delegating }))).toBe(0)
    expect(only({ handedOut: [handed('running')] }, chat(4, delegating))).toBe(1)
  })

  it('puts finished tasks and the runs that ended together, the latest first', () => {
    const { finished } = listed({ tasks: [task(3, 'done')], runs: [run(1, { outcome: 'completed' }), run(2, {}), run(4, { outcome: 'awaiting' }), run(5, { status: 'failed' }), run(6, { status: 'cancelled' })] })
    expect(finished.map((each) => [each.kind, each.at])).toEqual([['run', 5], ['task', 3], ['run', 1]])
  })
})

describe('openThreadsKey', () => {
  const conversation = (n: number, fields: Partial<Conversation> = {}) => Conversation.parse({
    id: id(n), title: 't', titleLocked: false, agent: 'claude', workspacePath: '/p', projectPaths: [], managedWorkspace: true, sessionId: 's', createdAt: 0, updatedAt: 0,
    channel: { channelId: id(9), platform: 'slack', asker: 'U1', place: 'C1', open: true }, ...fields
  })
  it('changes as an open thread starts or stops working, and not for any other conversation', () => {
    const idle = { [id(1)]: conversation(1), [id(2)]: conversation(2, { channel: null }) }
    const before = openThreadsKey(idle)
    expect(openThreadsKey({ ...idle, [id(2)]: conversation(2, { channel: null, chat: { turn: 'running' } }) })).toBe(before)
    expect(openThreadsKey({ ...idle, [id(1)]: conversation(1, { chat: { turn: 'running' } }) })).not.toBe(before)
    expect(openThreadsKey({ ...idle, [id(1)]: conversation(1, { updatedAt: 5 }) })).toBe(before)
  })
})

it('asks again as a question of its is left or answered, and not for another agent\'s', () => {
  const profile = AgentProfile.parse({ id: id(7), name: '值班', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
  const asking = (requestId: string | null, open = 1) => ({ [id(1)]: Conversation.parse({
    id: id(1), title: 't', titleLocked: false, agent: 'claude', profile, workspacePath: '/p', projectPaths: [], managedWorkspace: true, sessionId: null, createdAt: 0, updatedAt: 0,
    userQuestion: requestId && { requestId, kind: 'question', tool: null, title: '?', decisions: [], open, async: true }
  }) })
  expect(asksKey(asking('a'), profile.id)).not.toBe(asksKey(asking(null), profile.id))
  expect(asksKey(asking('a', 2), profile.id)).not.toBe(asksKey(asking('a'), profile.id))
  expect(asksKey(asking('a'), id(8))).toBe('')
})

describe('workRunText', () => {
  it('tells a run that never started from one that ended badly', () => {
    const said = [
      workRunText({ status: 'waiting', outcome: null }),
      workRunText({ status: 'failed', outcome: null }),
      workRunText({ status: 'cancelled', outcome: null }),
      workRunText({ status: 'started', outcome: null }),
      workRunText({ status: 'started', outcome: 'awaiting' }),
      workRunText({ status: 'started', outcome: 'completed' }),
      workRunText({ status: 'started', outcome: 'failed' }),
      workRunText({ status: 'started', outcome: 'interrupted' })
    ]
    expect(new Set(said).size).toBe(said.length)
    expect(workRunText({ status: 'starting', outcome: null })).toBe(said[0])
  })
})

describe('workCallText', () => {
  it('reads every state before a start as under way, but for the queue and a question', () => {
    expect(workCallText('starting')).toBe(workCallText('running'))
    expect(workCallText('queued')).not.toBe(workCallText('running'))
    expect(workCallText('awaiting')).not.toBe(workCallText('running'))
  })
})
