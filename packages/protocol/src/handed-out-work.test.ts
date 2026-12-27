import { describe, expect, it } from 'vitest'
import { AgentCall, AgentProfile } from './agent-profile'
import { withoutMessageNotes } from './agent-update'
import { CallerQuestion } from './caller-question'
import { hasWorkNote, handedOutItems, workNote, workNoteMessage, withoutWorkNote, type HandedOutItem } from './handed-out-work'
import { Squad } from './squad'
import { SquadCall } from './squad-call'
import { TaskCall } from './task-call'

const PARENT = '11111111-1111-4111-8111-111111111111'
const uuid = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`
const profile = AgentProfile.parse({ id: uuid(3), name: '审阅', agent: 'codex', capability: 'readOnly', archivedAt: null, createdAt: 1, updatedAt: 1 })
const agentCall = (state: AgentCall['state'], over: Partial<AgentCall> = {}) => AgentCall.parse({
  id: uuid(4), parentId: PARENT, conversationId: uuid(5), profile, instruction: '审一下登录改动\n细节略', permissionMode: 'ask', readOnly: true,
  state, result: null, error: null, delivered: false, createdAt: 1, updatedAt: 1, ...over
})
const taskCall = (state: TaskCall['state'], over: Partial<TaskCall> = {}) => TaskCall.parse({
  id: uuid(6), parentId: PARENT, taskId: 't', ref: 'r', title: '修登录', brief: 'b', profileId: null, name: 'Claude Code', agent: 'claude',
  plan: false, planning: false, permissionMode: 'acceptEdits', allowBypass: false, state, createdAt: 1, updatedAt: 1, ...over
})
const squad = Squad.parse({ id: uuid(7), name: '前端组', leaderId: uuid(1), archivedAt: null, createdAt: 0, updatedAt: 0, members: [
  { id: uuid(1), name: 'Lead', agent: 'claude', capability: 'readOnly' }, { id: uuid(2), name: 'Build', agent: 'codex', capability: 'develop' }
] })
const teamCall = (state: SquadCall['state']) => SquadCall.parse({ id: uuid(7), parentId: PARENT, taskId: 't', ref: 'r', squad, instruction: '做设置页', sources: [],
  permissionMode: 'ask', allowBypass: false, runId: null, state, result: null, error: null, version: 0, deliveredVersion: 0, outcomes: [], createdAt: 1, updatedAt: 1 })
const question = () => CallerQuestion.parse({ id: uuid(8), text: '?', askedAt: 1 })

describe('what a conversation handed out', () => {
  it('reads each by whom it waits on', () => {
    const items = handedOutItems({
      calls: [agentCall('awaiting'), agentCall('awaiting', { id: uuid(9), questions: [question()] }), agentCall('running', { id: uuid(1) }), agentCall('completed', { id: uuid(2) })],
      tasks: [taskCall('awaiting'), taskCall('review', { id: uuid(1) }), taskCall('done', { id: uuid(2) })]
    })
    expect(items.map((item) => [item.kind, item.waits])).toEqual([
      ['agent', 'owner'], ['agent', 'caller'], ['agent', 'running'], ['agent', 'ended'], ['task', 'owner'], ['task', 'review'], ['task', 'ended']
    ])
    expect(items[0]?.title).toBe('审一下登录改动')
  })

  it('carries what the user said sending a task back, on the go it sent it on, until it ends', () => {
    const sentBack = [{ text: '再加一个 sub(a, b)', at: 2, attempt: 1 }]
    const [running, review, older, done] = handedOutItems({ tasks: [
      taskCall('running', { attempt: 1, sentBack }), taskCall('review', { attempt: 1, sentBack }), taskCall('running', { attempt: 2, sentBack }), taskCall('done', { attempt: 1, sentBack })
    ] })
    expect([running?.sentBack, review?.sentBack, older?.sentBack, done?.sentBack]).toEqual(['再加一个 sub(a, b)', '再加一个 sub(a, b)', undefined, undefined])
  })

  it('shows an accepted team as completed with nothing left to review', () => {
    const teams = [{ ...teamCall('review'), completed: true }]
    expect(handedOutItems({ teams })).toMatchObject([{ state: 'completed', waits: 'ended' }])
  })

  it('reads a team that waits or is paused as waiting on the user', () => {
    const [awaiting, paused, review] = handedOutItems({ teams: [teamCall('awaiting'), teamCall('paused'), teamCall('review')] })
    expect([awaiting?.waits, paused?.waits, review?.waits]).toEqual(['owner', 'owner', 'review'])
  })
})

describe('a team lately accepted', () => {
  it('is named once as one to ask for more, under its own tool', () => {
    const done = { ...teamCall('review'), completed: true, version: 1 }
    const items = handedOutItems({ teams: [done], recent: [done] })
    const first = workNote(items, null)
    expect(first?.text).toContain('antumi_team_message')
    expect(first?.text).toContain(done.id)
    expect(first?.text).not.toContain('antumi_agent_steer')
    expect(workNote(items, first!.signature)).toBeNull()
    const again = { ...done, version: 2 }
    expect(workNote(handedOutItems({ teams: [again], recent: [again] }), first!.signature)?.text).toContain(done.id)
  })
})

const item = (over: Partial<HandedOutItem>): HandedOutItem => ({ kind: 'task', id: 'a', name: 'Claude Code', title: '修登录', state: 'running', waits: 'running', updatedAt: 1, ...over })

describe('the note a caller\'s message carries', () => {
  it.each<[string, HandedOutItem[], string | null, boolean]>([
    ['nothing ever handed out', [], null, false],
    ['the same as last told', [item({})], '[["task","a","running"]]', false],
    ['something new', [item({})], null, true],
    ['one coming to wait on the user', [item({ waits: 'owner' })], '[["task","a","running"]]', true],
    ['the last ending', [item({ waits: 'ended' })], '[["task","a","running"]]', true],
    ['only ended ones, never told', [item({ waits: 'ended' })], null, false]
  ])('is there for %s: %s', (_case, items, told, there) => {
    expect(workNote(items, told) !== null).toBe(there)
  })

  it('puts what waits on the user first, then the caller, what runs and what came back', () => {
    const note = workNote([item({ id: 'r', waits: 'review', title: '交回的' }), item({ id: 'g', waits: 'running', title: '在跑的' }),
      item({ id: 'c', kind: 'agent', name: '审阅', waits: 'caller', title: '问了的' }), item({ id: 'o', waits: 'owner', title: '等确认的' })], null)
    const text = note?.text ?? ''
    const order = ['在等用户处理', '等确认的', '在等你回答', '问了的', '在进行', '在跑的', '交回了、等用户验收', '交回的'].map((word) => text.indexOf(word))
    expect(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1]!))).toBe(true)
    expect(text).toContain('antumi_agent_reply')
    // Its signature does not depend on the order things are listed in.
    expect(workNote([item({ id: 'o', waits: 'owner' }), item({ id: 'g' })], null)?.signature).toBe(workNote([item({ id: 'g' }), item({ id: 'o', waits: 'owner' })], null)?.signature)
  })

  it('tells the caller what the user said sending a task back, as the user\'s and not its own', () => {
    const text = workNote([item({ waits: 'running', sentBack: '再加一个 sub(a, b) 减法函数' })], '[["task","a","review"]]')?.text ?? ''
    expect(text).toContain('用户验收时打回了它（不是你提的）')
    expect(text).toContain('再加一个 sub(a, b) 减法函数')
  })

  it('tells the caller once that the user accepted a task it was told of', () => {
    const accepted = [item({ id: 'a', state: 'done', waits: 'ended' }), item({ id: 'b', title: '在跑的' })]
    const note = workNote(accepted, '[["task","a","review"],["task","b","running"]]')
    expect(note?.text).toContain('用户已经验收')
    expect(note?.text).toContain('修登录')
    expect(note?.text).toContain('在跑的')
    expect(workNote(accepted, note?.signature ?? null)).toBeNull()
    // One it was never told of, or one that failed, is not told as accepted.
    expect(workNote([item({ id: 'c', state: 'done', waits: 'ended' }), item({ id: 'b' })], '[]')?.text).not.toContain('验收')
    expect(workNote([item({ id: 'a', state: 'failed', waits: 'ended' })], '[["task","a","running"]]')?.text).not.toContain('验收')
    expect(workNote([item({ id: 'a', state: 'done', waits: 'ended' })], '[["task","a","review"]]')?.text).toMatch(/用户已经验收[\s\S]*都已经结束/)
  })

  it('says so once everything has ended', () => {
    expect(workNote([], '[["task","a","running"]]')?.text).toContain('都已经结束')
  })

  it('goes ahead of the message and comes off again, with the other notes', () => {
    const sent = workNoteMessage('在进行：\n- 任务「修登录」', '接着做')
    expect(hasWorkNote(sent)).toBe(true)
    expect(withoutWorkNote(sent)).toBe('接着做')
    expect(withoutMessageNotes(sent)).toBe('接着做')
    expect(withoutWorkNote(`引用：${sent}`)).toBe(`引用：${sent}`)
  })
})

describe('a member lately done, in that note', () => {
  const done = (over: Partial<HandedOutItem> = {}) => item({ kind: 'agent', id: 'd', name: '审阅', title: '审登录', state: 'completed', waits: 'ended', doneGo: 0, ...over })

  it('is read off the calls named recent alone', () => {
    const calls = [agentCall('completed', { attempt: 2 }), agentCall('completed', { id: uuid(9) })]
    expect(handedOutItems({ calls, recent: [calls[0]!] }).map((each) => each.doneGo)).toEqual([2, undefined])
  })

  it('is named once, with how to ask it for more, and again only once done anew', () => {
    const first = workNote([done()], '[["agent","d","running"]]')
    expect(first?.text).toContain('用 antumi_agent_steer 带 callId 发给它')
    expect(first?.text).toContain('- 审阅：审登录（callId d）')
    expect(workNote([done()], first!.signature)).toBeNull()
    // Something else changing does not say it again.
    const other = workNote([done(), item({ id: 'b' })], first!.signature)
    expect(other?.text).toContain('在进行')
    expect(other?.text).not.toContain('callId d')
    expect(workNote([done(), item({ id: 'b' })], other!.signature)).toBeNull()
    // At work on a follow-up it runs; done again, it is named again.
    const running = workNote([done({ waits: 'running', doneGo: undefined })], first!.signature)
    expect(running?.text).toContain('在进行')
    expect(workNote([done({ doneGo: 1 })], running!.signature)?.text).toContain('最近完成')
  })

  it('goes unsaid once no longer recent', () => {
    expect(workNote([done({ doneGo: undefined })], '[["agent","d","done#0"]]')).toBeNull()
  })

  it('names the latest few', () => {
    const text = workNote(Array.from({ length: 7 }, (_each, index) => done({ id: `d${index}`, updatedAt: index })), null)?.text ?? ''
    expect([...text.matchAll(/callId (d\d)/g)].map((match) => match[1])).toEqual(['d6', 'd5', 'd4', 'd3', 'd2'])
  })
})
