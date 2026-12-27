import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { branchSwitchMessage, composeMessage } from '@antumi/protocol'
import { annualReview, annualWords } from './annual-review'
import { kindOfWork, YearWords } from './annual-words'
import { MilestoneStore } from './milestone-store'
import { TaskStore } from './task-store'
import { UsageAnalytics } from './usage-analytics'
import { usageEvent } from './usage-events'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { for (const close of cleanups.splice(0)) await close() })

const at = (day: string, time = '12:00') => Date.parse(`${day}T${time}:00+08:00`)
const event = (id: string, when: number, model: string | null, input = 10, cwd: string | null = null) =>
  usageEvent('claude', id, when, { session: id.split('-')[0] ?? id, model, cwd, turn: null }, { input, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 })

async function setup() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'antumi-annual-')), file = path.join(root, 'antumi.db')
  const tasks = new TaskStore(file)
  new MilestoneStore(file, null, () => at('2026-10-01')).close()
  const ledger = new UsageAnalytics(file, { roots: () => [], opencode: () => [], accounts: () => ({ accounts: [], active: {}, autoSwitch: false }), stages: () => [], changed: () => {} })
  const db = new DatabaseSync(file)
  cleanups.push(async () => { db.close(); await ledger.close(); tasks.close(); await rm(root, { recursive: true, force: true }) })
  const asked = { year: 2026, timeZone: 'Asia/Shanghai' }
  const read = () => annualReview(db, asked,
    { routed: new Set(), prices: [], lookup: { sessionsDir: null, sessions: new Map(), known: [] }, folders: new Map() }).then(({ review }) => review)
  return { root, ledger, db, read, words: (prompts: string[]) => annualWords(db, asked, prompts) }
}

describe('annual review', () => {
  it('adds up the year by the user\'s own days, each event once at the edges of months and years', async () => {
    const { ledger, read } = await setup()
    ledger.put('log', [
      event('a-0', at('2025-12-31', '23:59'), 'claude-opus-5'), event('a-1', at('2026-01-01', '00:01'), 'claude-opus-5'),
      event('b-1', at('2026-01-31', '23:59'), 'claude-opus-5-20260101'), event('b-2', at('2026-02-01', '00:01'), 'claude-opus-5-5', 30),
      event('c-1', at('2026-12-31', '23:59'), 'anthropic/claude-opus-5-5'), event('c-2', at('2027-01-01', '00:01'), 'claude-opus-5-5')
    ])
    const review = await read()
    expect(review).toMatchObject({ first: '2026-01-01', last: '2026-12-31', tokens: 60, sessions: 3, insideTokens: 0 })
    expect(review.days).toEqual([{ day: '2026-01-01', tokens: 10 }, { day: '2026-01-31', tokens: 10 }, { day: '2026-02-01', tokens: 30 }, { day: '2026-12-31', tokens: 10 }])
    expect(review.months.map(({ month, model, modelTokens }) => [month, model, modelTokens])).toEqual([['2026-01', 'claude-opus-5', 20], ['2026-02', 'claude-opus-5-5', 30], ['2026-12', 'claude-opus-5-5', 10]])
  })

  it('tells the hours, the nights and the busiest day in the user\'s own time', async () => {
    const { ledger, read } = await setup()
    ledger.put('log', [
      event('a-1', at('2026-03-01', '23:59'), 'm'), event('b-1', at('2026-03-02', '01:20'), 'm'), event('b-2', at('2026-03-05', '04:59'), 'm'),
      event('c-1', at('2026-03-05', '05:00'), 'm', 50), event('d-1', at('2026-03-05', '05:30'), 'n', 5)
    ])
    const { hours, nights, busiest, firstAgent, months } = await read()
    expect(hours.flatMap((days, hour) => days ? [[hour, days]] : [])).toEqual([[1, 1], [4, 1], [5, 1], [23, 1]])
    expect(nights).toEqual({ count: 2, latest: { day: '2026-03-05', minute: 299 } })
    expect(busiest).toMatchObject({ day: '2026-03-05', tokens: 65, sessions: 3, projects: 0 })
    expect(busiest?.hours[5]).toBe(55)
    expect(firstAgent).toBe('claude')
    expect(months[0]?.models).toEqual([{ model: 'm', tokens: 80 }, { model: 'n', tokens: 5 }])
  })

  it('answers for a year without use, and marks an amount some use has no price for', async () => {
    const { ledger, read } = await setup()
    expect(await read()).toMatchObject({ first: null, last: null, tokens: 0, costUsd: null, days: [], months: [] })
    ledger.put('log', [event('a-1', at('2026-03-01'), 'claude-opus-5', 1_000_000), event('a-2', at('2026-03-01'), 'unheard-of')])
    expect(await read()).toMatchObject({ costUsd: 5, partCost: true })
  })

  it('reads words from the user\'s own messages and terminal prompts of the year', async () => {
    const { root, db, words } = await setup()
    const say = (conversation: string, text: string, when: number, columns = '', values = '') => {
      db.exec(`INSERT OR IGNORE INTO conversations (id, title, title_locked, agent, workspace_path, managed_workspace, created_at, updated_at${columns}) VALUES ('${conversation}', '', 0, 'claude', '/', 0, 0, 0${values})`)
      db.exec(`INSERT OR IGNORE INTO conversation_stages (id, conversation_id, agent, started_at) VALUES ('${conversation}', '${conversation}', 'claude', 0)`)
      db.prepare("INSERT INTO conversation_messages (conversation_id, stage_id, role, agent, text, event_key, complete, created_at) VALUES (?, ?, 'user', 'claude', ?, ?, 1, ?)").run(conversation, conversation, text, String(when), when)
    }
    say('mine', '修复登录报错', at('2026-10-01')); say('mine', '登录页加个按钮', at('2026-10-02'))
    say('routine', '登录 登录巡检', at('2026-10-03'), ', routine_id', ", 'r'")
    db.prepare("INSERT INTO conversation_messages (conversation_id, stage_id, role, agent, text, event_key, complete, created_at) VALUES ('mine', 'mine', 'user', 'claude', '登录 委派结果', 'chat:agent-result:x:user', 1, ?)").run(at('2026-10-04'))
    const prompts = path.join(root, 'history.jsonl')
    await writeFile(prompts, [JSON.stringify({ display: '登录怎么测试？', timestamp: at('2026-04-01') }), 'broken', JSON.stringify({ text: '登录', ts: at('2025-04-01') / 1000 })].join('\n'))
    expect(await words([prompts, path.join(root, 'missing.jsonl')])).toEqual({ messages: 3, top: [{ word: '登录', count: 3 }], kinds: [{ kind: 'fix', count: 1 }, { kind: 'build', count: 1 }, { kind: 'test', count: 1 }] })
  })
})

describe('year words', () => {
  it('leaves out paths, addresses, code, secrets and what came up on few days', () => {
    const words = new YearWords()
    for (const day of ['1', '2', '3']) words.add(day, '看 /Users/someone/secret 和 https://example.test/token `password` someone@example.test sk-abc123def 按钮')
    words.add('1', '客户 客户'); words.add('1', '客户'); words.add('1', '客户')
    expect(words.result().top.map(({ word }) => word)).toEqual(['按钮'])
  })

  it('counts what the user said, not what Antumi put around it or they quoted', () => {
    const words = new YearWords()
    for (const day of ['1', '2', '3']) words.add(day, branchSwitchMessage(['app 现在在分支 main'], composeMessage([{ source: null, text: '引用的回复', note: '智能体的按钮' }], '颜色中的\n\n（附了 1 张图片）')))
    expect(words.result().top.map(({ word }) => word).sort()).toEqual(['智能体', '按钮', '颜色'].sort())
  })

  it('tells the work asked for by its plainest sign', () => {
    expect(['修复测试失败', '怎么实现的？', 'please review this PR', '随便聊聊'].map(kindOfWork)).toEqual(['fix', 'build', 'review', null])
  })
})
