import { beforeAll, describe, expect, it } from 'vitest'
import { AgentMemory, memoryGroups, memoryProjectNames, memoryReplaced } from '@antumi/protocol'
import { memoryMeta, memorySections, parseMemoryList, parsePendingCounts, projectNames, replacesText } from '../entry/src/main/ets/model/memories'
import { useResourceWords } from './words'

beforeAll(() => useResourceWords())

const memory = (id: string, changes: Partial<AgentMemory> = {}) => AgentMemory.parse({ id, profileId: 'p', project: null, text: `内容 ${id}`, origin: 'agent', status: 'active', source: null, createdAt: 1, updatedAt: 1, ...changes })
const all = [
  memory('used'), memory('own', { project: '/work/app', origin: 'user' }), memory('twin', { project: '/other/app' }), memory('win', { project: 'C:\\code\\site', origin: 'caller' }),
  memory('waits', { status: 'pending', project: '/work/app', replaces: 'own', origin: 'review', quote: '都用中文' }), memory('stray', { status: 'pending', replaces: 'gone' })
]
const read = (memories: readonly AgentMemory[], enabled = true) => parseMemoryList(JSON.parse(JSON.stringify({ memories, enabled })))!

describe('an agent\'s memory on the phone', () => {
  it('groups, names and measures it as protocol does, what waits first', () => {
    const { memories } = read(all)
    const sections = memorySections(memories)
    expect(sections[0]).toMatchObject({ title: '待确认', note: '接受前不会被使用。' })
    expect(sections[0]?.memories.map((each) => each.id)).toEqual(['waits', 'stray'])
    const named = memoryProjectNames(all)
    expect(sections.slice(1).map(({ title, note, memories: own }) => [title, note, own.map((each) => each.id)])).toEqual(
      memoryGroups(all).map((group) => [group.project === null ? '通用' : named(group.project), `已用 ${group.used} / ${group.capacity} 字`, group.memories.map((each) => each.id)]))
    for (const { project } of all) if (project !== null) expect(projectNames(memories).get(project)).toBe(named(project))
    expect(memorySections([])).toEqual([])
  })

  it('says where a waiting entry applies, who wrote each, and what accepting it does away with', () => {
    const { memories } = read(all)
    expect(memories.map((each) => memoryMeta(memories, each, 1))).toEqual(['智能体 · 刚刚', '你 · 刚刚', '智能体 · 刚刚', '主会话 · 刚刚', 'work/app · 自动整理 · 刚刚', '通用 · 智能体 · 刚刚'])
    expect(memories.map((each) => replacesText(memories, each))).toEqual(all.map((each) => { const replaced = memoryReplaced(all, each); return replaced ? `接受后替换：${replaced.text}` : '' }))
  })

  it('drops alone what it cannot read, and takes a state it does not know as not in use', () => {
    const list = parseMemoryList({ memories: [{ id: 'a', text: 'x', status: 'someday' }, { id: 'b' }, 'junk'], enabled: false })!
    expect(list.enabled).toBe(false)
    expect(list.memories.map((each) => [each.id, each.pending])).toEqual([['a', true]])
    expect(parseMemoryList({ enabled: true })).toBeNull()
    expect(parsePendingCounts({ counts: { a: 2, b: 0, c: 'x' } })).toEqual(new Map([['a', 2]]))
    expect(parsePendingCounts(null)).toBeNull()
  })
})
