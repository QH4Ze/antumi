import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TodoGroup } from '@antumi/protocol'
import { TaskStore } from './task-store'
import { TodoStore } from './todo-store'

describe('TodoStore', () => {
  let root: string
  let tasks: TaskStore
  let todos: TodoStore
  let told: Array<{ conversationId: string; groups: TodoGroup[] }>
  let clock: number

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-todos-'))
    const file = path.join(root, 'antumi.db')
    tasks = new TaskStore(file)
    told = []
    clock = 100
    todos = new TodoStore(file, (conversationId, groups) => told.push({ conversationId, groups }), () => clock)
  })

  afterEach(() => {
    todos.close()
    tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  // The conversation a routine's run opened.
  const opened = (id: string, routineId: string) => {
    const db = new DatabaseSync(path.join(root, 'antumi.db'))
    db.prepare("INSERT INTO conversations (id, title, title_locked, agent, workspace_path, managed_workspace, routine_id, created_at, updated_at) VALUES (?, '巡视', 1, 'claude', '/w', 0, ?, 0, 0)").run(id, routineId)
    db.close()
  }
  const texts = (groups: TodoGroup[]) => groups.map((group) => [group.title, group.items.map((item) => item.text)])

  it('groups items under a heading, adding a later list to the open group of that title without doubling', () => {
    todos.add('c1', { title: '真机验证', note: '上线前', items: [{ text: '加载已解压', owner: 'user' }, { text: '加载已解压', owner: 'user' }] })
    const groups = todos.add('c1', { title: ' 真机验证 ', items: [{ text: '加载已解压', owner: 'user' }, { text: '重载后自动恢复', owner: 'agent' }] })
    expect(texts(groups)).toEqual([['真机验证', ['加载已解压', '重载后自动恢复']]])
    expect(groups[0]).toMatchObject({ note: '上线前', items: [{ owner: 'user', done: false }, { owner: 'agent', done: false }] })
    expect(todos.list('c2')).toEqual([])
    // Restarted, it still holds them.
    todos.close()
    todos = new TodoStore(path.join(root, 'antumi.db'))
    expect(texts(todos.list('c1'))).toEqual([['真机验证', ['加载已解压', '重载后自动恢复']]])
  })

  it('checks an item or a whole group, and a finished group takes no more under its title', () => {
    const [group] = todos.add('c1', { title: '发布顺序', items: [{ text: 'CS 插件', owner: 'user' }, { text: 'menu-service', owner: 'user' }] })
    clock = 200
    let groups = todos.check('c1', group!.id, group!.items[0]!.id, true)
    expect(groups[0]?.items.map((item) => [item.done, item.doneAt])).toEqual([[true, 200], [false, null]])
    clock = 300
    groups = todos.check('c1', group!.id, undefined, true)
    // The one done before keeps when it was done.
    expect(groups[0]?.items.map((item) => item.doneAt)).toEqual([200, 300])
    groups = todos.add('c1', { title: '发布顺序', items: [{ text: 'magi', owner: 'user' }] })
    expect(texts(groups)).toEqual([['发布顺序', ['CS 插件', 'menu-service']], ['发布顺序', ['magi']]])
    expect(todos.check('c1', group!.id, undefined, false)[0]?.items.every((item) => !item.done && item.doneAt === null)).toBe(true)
  })

  it('edits and removes, a group going with its last item, and refuses what is not there', () => {
    const [group] = todos.add('c1', { title: '配置', items: [{ text: 'GUIDE_URL', owner: 'user' }, { text: 'DEV 开关', owner: 'agent' }] })
    const [first, second] = group!.items
    expect(texts(todos.edit('c1', group!.id, first!.id, 'VITE_GUIDE_URL'))).toEqual([['配置', ['VITE_GUIDE_URL', 'DEV 开关']]])
    expect(todos.edit('c1', group!.id, undefined, '可选配置')[0]?.title).toBe('可选配置')
    expect(texts(todos.remove('c1', group!.id, first!.id))).toEqual([['可选配置', ['DEV 开关']]])
    expect(todos.remove('c1', group!.id, second!.id)).toEqual([])
    expect(() => todos.check('c1', group!.id, undefined, true)).toThrow(expect.objectContaining({ reason: 'todo-not-found' }))
    expect(() => todos.add('c1', { title: 'x', groupId: 'nope', items: [{ text: 'y', owner: 'user' }] })).toThrow(expect.objectContaining({ reason: 'todo-not-found' }))
  })

  it('tells of every change, and forgets a conversation that is gone', () => {
    todos.add('c1', { title: '对齐', items: [{ text: 'GAP-09', owner: 'user' }] })
    expect(told.map((each) => [each.conversationId, texts(each.groups)])).toEqual([['c1', [['对齐', ['GAP-09']]]]])
    todos.drop('c1')
    expect(todos.list('c1')).toEqual([])
  })

  it('gathers what the other runs of a routine left undone, only the undone items', () => {
    for (const id of ['run1', 'run2', 'run3']) opened(id, 'r')
    opened('other', 'x')
    const [group] = todos.add('run1', { title: '等验收', items: [{ text: '任务 A', owner: 'user' }, { text: '任务 B', owner: 'user' }] })
    todos.check('run1', group!.id, group!.items[0]!.id, true)
    const [done] = todos.add('run2', { title: '已处理', items: [{ text: '任务 C', owner: 'user' }] })
    todos.check('run2', done!.id, undefined, true)
    todos.add('run3', { title: '本次', items: [{ text: '任务 D', owner: 'user' }] })
    todos.add('other', { title: '别处', items: [{ text: '任务 E', owner: 'user' }] })
    todos.add('loose', { title: '会话', items: [{ text: '任务 F', owner: 'user' }] })
    const earlier = todos.openInRoutine('run3', 'r')
    expect(earlier.map((entry) => [entry.conversationId, texts(entry.groups)])).toEqual([['run1', [['等验收', ['任务 B']]]]])
  })

  describe("in a routine's runs", () => {
    const DAY = 86_400_000
    const run = (id: string, patrol = false) => ({ id, routineId: 'r', patrol })
    const draft = (text: string, link?: string) => ({ text, owner: 'user' as const, ...(link ? { link } : {}) })
    const write = (conversationId: string, items: ReturnType<typeof draft>[], patrol = false) => todos.addInRun(conversationId, { title: '巡视', items }, run(conversationId, patrol))
    const pr = 'https://github.com/acme/web/pull/12'
    const kept = () => {
      const db = new DatabaseSync(path.join(root, 'antumi.db'))
      try { return db.prepare('SELECT routine_id AS routine, matter, at FROM todo_dismissals').all().map((row) => ({ ...row })) } finally { db.close() }
    }

    beforeEach(() => {
      clock = 100 * DAY
      for (const id of ['run1', 'run2', 'run3']) opened(id, 'r')
      opened('other', 'x')
    })

    it('refuses what an earlier run has open, writing the rest, and leaves no empty group', () => {
      write('run1', [draft('检查挂了', pr)])
      const second = write('run2', [draft('PR 等你评审', `${pr}/files`), draft('登录页等你验收'), draft('登录页等你验收。')])
      expect(second.refused).toEqual([{ text: 'PR 等你评审', reason: 'open' }, { text: '登录页等你验收。', reason: 'open' }])
      expect(texts(second.groups)).toEqual([['巡视', ['登录页等你验收']]])
      expect(write('run3', [draft('PR 等你评审', pr)])).toEqual({ groups: [], refused: [{ text: 'PR 等你评审', reason: 'open' }] })
      // Another routine's runs, and any other conversation, go by nothing of it.
      expect(todos.addInRun('other', { title: '巡视', items: [draft('检查挂了', pr)] }, { id: 'other', routineId: 'x', patrol: false }).refused).toEqual([])
      expect(texts(todos.add('loose', { title: '巡视', items: [draft('检查挂了', pr)] }))).toEqual([['巡视', ['检查挂了']]])
    })

    it('refuses what the user ticked or handed over for 14 days', () => {
      const [group] = write('run1', [draft('检查挂了', pr), draft('登录页等你验收')]).groups
      todos.check('run1', group!.id, group!.items[0]!.id, true)
      expect(todos.handOver('run1', group!.id, group!.items[1]!.id)[0]?.items[1]).toMatchObject({ done: false, handedAt: clock })
      clock += 14 * DAY
      expect(write('run2', [draft('还没修好', pr), draft('登录页等你验收')]).refused.map(({ reason }) => reason)).toEqual(['handled', 'handled'])
      clock += 1
      expect(write('run2', [draft('还没修好', pr), draft('登录页等你验收')]).refused).toEqual([{ text: '登录页等你验收', reason: 'open' }])
    })

    it('refuses what the user deleted for 30 days, keeping only what it was about and dropping the old', () => {
      const [group] = write('run1', [draft('检查挂了', pr), draft('登录页等你验收')]).groups
      todos.remove('run1', group!.id, group!.items[0]!.id)
      expect(kept()).toEqual([{ routine: 'r', matter: 'link:github.com/acme/web/issue/12', at: clock }])
      const [loose] = todos.add('loose', { title: '自己的', items: [draft('买菜')] })
      todos.remove('loose', loose!.id)
      expect(kept()).toHaveLength(1)
      clock += 30 * DAY
      expect(write('run2', [draft('换个说法', pr)]).refused).toEqual([{ text: '换个说法', reason: 'removed' }])
      clock += 1
      expect(write('run2', [draft('换个说法', pr)]).refused).toEqual([])
      todos.remove('run1', group!.id)
      expect(kept()).toEqual([{ routine: 'r', matter: 'text:登录页等你验收', at: clock }])
    })

    it('lets a patrol write five a run, counting what the run wrote before', () => {
      const four = ['一', '二', '三', '四'].map((text) => draft(text))
      expect(write('run1', four, true).refused).toEqual([])
      expect(write('run1', [draft('一'), draft('五'), draft('六')], true).refused).toEqual([{ text: '一', reason: 'open' }, { text: '六', reason: 'limit' }])
      expect(write('run2', [draft('六')], true).refused).toEqual([])
      expect(write('run3', ['a', 'b', 'c', 'd', 'e', 'f'].map((text) => draft(text))).refused).toEqual([])
      // In an agent's home every run counts for itself, and the user's own there for none.
      todos.add('home', { title: '自己的', items: [draft('七')] })
      const home = (id: string, texts: string[]) => todos.addInRun('home', { title: '巡视', items: texts.map((text) => draft(text)) }, run(id, true)).refused.length
      expect(home('h1', ['七', '八', '九', '十', '十一'])).toBe(0)
      expect(home('h2', ['十二', '八'])).toBe(1)
    })

    it('ticks what the other runs of the routine left, and nothing of any other conversation', () => {
      const [first] = write('run1', [draft('检查挂了', pr), draft('登录页等你验收')]).groups
      const ticked = todos.checkByAgent('run2', first!.id, first!.items[0]!.id, true, 'r', true)
      expect(ticked.conversationId).toBe('run1')
      expect(todos.list('run1')[0]?.items.map((item) => [item.done, item.doneBy])).toEqual([[true, 'agent'], [false, undefined]])
      expect(() => todos.checkByAgent('run2', first!.id, first!.items[0]!.id, false, 'r', true)).toThrow(expect.objectContaining({ reason: 'todo-not-yours' }))
      // True again: written once more, in the same group too.
      expect(write('run1', [draft('又挂了', pr)]).refused).toEqual([])
      expect(write('run2', [draft('又挂了', pr)]).refused).toEqual([{ text: '又挂了', reason: 'open' }])

      const [loose] = todos.add('loose', { title: '会话', items: [draft('别人的')] })
      const [other] = todos.add('other', { title: '别处', items: [draft('别处的')] })
      for (const group of [loose!, other!]) {
        expect(() => todos.checkByAgent('run2', group.id, undefined, true, 'r', true)).toThrow(expect.objectContaining({ reason: 'todo-not-found' }))
        expect(() => todos.checkByAgent('loose2', group.id, undefined, true, null, false)).toThrow(expect.objectContaining({ reason: 'todo-not-found' }))
      }
    })

    it("reaches only the routine's own items in a home, and forgets who ticked one once it is open again", () => {
      const [group] = todos.add('home', { title: '巡视', items: [draft('用户自己的')] })
      todos.addInRun('home', { title: '巡视', items: [draft('巡视记的')] }, run('h1'))
      expect(todos.openInRoutine('run1', 'r').map(({ conversationId, groups }) => [conversationId, texts(groups)])).toEqual([['home', [['巡视', ['巡视记的']]]]])
      todos.checkByAgent('run1', group!.id, undefined, true, 'r', true)
      const items = todos.list('home')[0]!.items
      expect(items.map((item) => item.done)).toEqual([false, true])
      expect(todos.check('home', group!.id, items[1]!.id, false)[0]?.items[1]?.doneBy).toBeUndefined()
      expect(todos.check('home', group!.id, items[1]!.id, true)[0]?.items[1]?.doneBy).toBeUndefined()
    })

    it('does not take clearing away what the agent ticked for a no', () => {
      const [group] = write('run1', [draft('检查挂了', pr)]).groups
      todos.checkByAgent('run2', group!.id, undefined, true, 'r', true)
      todos.remove('run1', group!.id)
      expect(write('run2', [draft('检查挂了', pr)]).refused).toEqual([])
    })
  })

  it('gathers the lists of conversations with something left to do, whole', () => {
    const first = todos.add('a', { title: '上线前', note: null, items: [{ text: '通知运营', owner: 'user' }, { text: '补测试', owner: 'agent' }] })
    const done = todos.add('a', { title: '已完成', note: null, items: [{ text: '改版本号', owner: 'agent' }] })
    todos.check('a', done[1]!.id, undefined, true)
    todos.check('a', first[0]!.id, first[0]!.items[0]!.id, true)
    const finished = todos.add('b', { title: '全做完了', note: null, items: [{ text: '删文件', owner: 'user' }] })
    todos.check('b', finished[0]!.id, undefined, true)
    todos.add('c', { title: '可选', note: '有空再做', items: [{ text: '整理文档', owner: 'user' }] })
    expect(todos.open().map(({ conversationId, groups }) => [conversationId, texts(groups)])).toEqual([
      ['a', [['上线前', ['通知运营', '补测试']], ['已完成', ['改版本号']]]],
      ['c', [['可选', ['整理文档']]]]
    ])
  })

  it('batch-checks 120 items in one conversation with a single SQLite write and a single broadcast', () => {
    const targets: Array<{ conversationId: string; groupId: string; itemId: string }> = []
    for (let g = 0; g < 4; g++) {
      const items = Array.from({ length: 30 }, (_, index) => ({ text: `事项 ${g}-${index}`, owner: 'user' as const }))
      const saved = todos.add('c1', { title: `分组 ${g}`, items })
      const addedGroup = saved.at(-1)!
      for (const item of addedGroup.items) {
        targets.push({ conversationId: 'c1', groupId: addedGroup.id, itemId: item.id })
      }
    }
    expect(targets).toHaveLength(120)
    told = []
    clock = 500
    const writes: string[] = []
    const originalPrepare = DatabaseSync.prototype.prepare
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      if (sql.includes('INSERT INTO conversation_todos')) writes.push(sql)
      return originalPrepare.call(this, sql)
    })
    try {
      expect(todos.checkMany(targets, true)).toEqual([])
      expect(writes).toHaveLength(1)
      expect(told).toHaveLength(1)
      expect(told[0]?.conversationId).toBe('c1')
      const persisted = todos.list('c1')
      expect(persisted.flatMap((group) => group.items)).toHaveLength(120)
      expect(persisted.flatMap((group) => group.items).every((item) => item.done && item.doneAt === 500)).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('batch-checks across multiple sessions once per changed session, skipping unchanged sessions and reporting missing items', () => {
    const [g1] = todos.add('c1', { title: '甲', items: [{ text: 'a1', owner: 'user' }, { text: 'a2', owner: 'agent' }, { text: 'a3', owner: 'user' }] })
    const [g2] = todos.add('c2', { title: '乙', items: [{ text: 'b1', owner: 'user' }, { text: 'b2', owner: 'user' }] })
    const [g3] = todos.add('c3', { title: '丙', items: [{ text: 'c1-done', owner: 'user' }] })
    todos.check('c3', g3!.id, g3!.items[0]!.id, true)
    told = []
    clock = 700
    const writes: string[] = []
    const originalPrepare = DatabaseSync.prototype.prepare
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      if (sql.includes('INSERT INTO conversation_todos')) writes.push(sql)
      return originalPrepare.call(this, sql)
    })
    try {
      const failed = todos.checkMany([
        { conversationId: 'c1', groupId: g1!.id, itemId: g1!.items[0]!.id },
        { conversationId: 'c1', groupId: g1!.id, itemId: g1!.items[1]!.id },
        { conversationId: 'c1', groupId: g1!.id, itemId: 'deleted-item' },
        { conversationId: 'c2', groupId: g2!.id, itemId: g2!.items[0]!.id },
        { conversationId: 'c2', groupId: g2!.id, itemId: g2!.items[1]!.id },
        { conversationId: 'c3', groupId: g3!.id, itemId: g3!.items[0]!.id },
        { conversationId: 'c4', groupId: 'missing-group', itemId: 'missing-item' }
      ], true)
      expect(failed).toEqual([
        { conversationId: 'c1', groupId: g1!.id, itemId: 'deleted-item', reason: 'todo-not-found' },
        { conversationId: 'c4', groupId: 'missing-group', itemId: 'missing-item', reason: 'todo-not-found' }
      ])
      expect(writes).toHaveLength(2)
      expect(told.map((entry) => entry.conversationId)).toEqual(['c1', 'c2'])
      expect(todos.list('c1')[0]?.items.map((item) => item.done)).toEqual([true, true, false])
      expect(todos.list('c2')[0]?.items.map((item) => item.done)).toEqual([true, true])
    } finally {
      spy.mockRestore()
    }
  })
})
