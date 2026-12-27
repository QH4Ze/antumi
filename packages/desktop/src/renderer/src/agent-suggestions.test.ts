import { expect, it } from 'vitest'
import { Conversation, Routine, type TodoGroup } from '@antumi/protocol'
import { patrolSuggestions, suggestionCount } from './agent-suggestions'

const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const chat = (n: number, routineId: string | null) => Conversation.parse({
  id: id(n), title: `会话 ${n}`, titleLocked: true, agent: 'claude', workspacePath: '/p', projectPaths: ['/p'], managedWorkspace: false, sessionId: null, routineId, createdAt: n, updatedAt: n
})
const routine = (n: number, profileId: string, patrol: boolean) => Routine.parse({
  id: id(n), title: `定时 ${n}`, enabled: true, schedule: { kind: 'manual' }, target: { kind: 'profile', profileId, into: 'new', projectPaths: [], text: '看' },
  nextRunAt: null, lastFiredAt: null, unread: 0, lastRun: null, patrol, createdAt: 1, updatedAt: 1
})
const byRun = (text: string, routineId: string) => ({ ...noted([text])[0]!.items[0]!, id: text, run: { id: 'r', routineId } })
const noted = (...items: [text: string, done?: boolean][]): TodoGroup[] => [{
  id: 'g', title: '巡视', note: null, updatedAt: 5, items: items.map(([text, done = false], index) => ({ id: `i${index}`, text, owner: 'agent', done, createdAt: index }))
} as TodoGroup]

it('gives each agent what its own patrols noted and nobody has done', () => {
  const [a, b] = [id(90), id(91)]
  const conversations = Object.fromEntries([chat(1, id(50)), chat(2, id(51)), chat(3, id(52)), chat(4, null)].map((each) => [each.id, each]))
  const todos = { [id(1)]: noted(['补测试'], ['勾掉了', true]), [id(2)]: noted(['改文档'], ['清分支']), [id(3)]: noted(['日报里的']), [id(4)]: noted(['会话里的']) }
  const found = patrolSuggestions(todos, conversations, {}, [routine(50, a, true), routine(51, b, true), routine(52, a, false)], 10)
  expect([...found].map(([profile, entries]) => [profile, suggestionCount(entries), entries[0]?.title]).sort()).toEqual([[a, 1, '定时 50'], [b, 2, '定时 51']])
  expect(suggestionCount(found.get(id(92)))).toBe(0)
  // A patrol sent to the agent's home notes them beside what was said there.
  const home = { [id(4)]: [{ ...noted(['会话里的'])[0]!, items: [...noted(['会话里的'])[0]!.items, byRun('巡视的', id(50)), byRun('日报的', id(52))] }] }
  const there = patrolSuggestions(home, conversations, {}, [routine(50, a, true), routine(52, a, false)], 10)
  expect(there.get(a)?.flatMap((entry) => entry.lines.map((line) => line.item.text))).toEqual(['巡视的'])
})
