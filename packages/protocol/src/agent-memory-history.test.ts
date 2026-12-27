import { describe, expect, it } from 'vitest'
import { AgentMemory, MAX_EVERYWHERE_MEMORY_CHARS, MAX_PENDING_MEMORIES, MAX_REVIEW_PENDING } from './agent-memory'
import { MemoryHistoryRecord, memorySnapshot, planMemoryUndo, type MemoryChange, type MemoryUndoStep } from './agent-memory-history'
import { mobileMayCall } from './mobile-access'
import { CORE_FEATURES, rpcSchemas } from './rpc'

const PROFILE = '44444444-4444-4444-8444-444444444444'
const entry = (id: string, text = id, fields: Partial<AgentMemory> = {}): AgentMemory =>
  AgentMemory.parse({ id, profileId: PROFILE, project: null, text, origin: 'agent', status: 'active', source: null, createdAt: 1, updatedAt: 1, ...fields })
const added = (after: AgentMemory): MemoryChange => ({ before: null, after: memorySnapshot(after) })
const removed = (before: AgentMemory): MemoryChange => ({ before: memorySnapshot(before), after: null })
const rewritten = (before: AgentMemory, after: AgentMemory): MemoryChange => ({ before: memorySnapshot(before), after: memorySnapshot(after) })
const accepted = (after: AgentMemory): MemoryChange => ({ ...added(after), waited: true })
const waiting = (before: AgentMemory): MemoryChange => ({ ...removed(before), waited: true })
const record = (...changes: MemoryChange[]) => ({ changes, undoneAt: null })

describe('undoing what was done to an agent\'s memory', () => {
  const a = entry('a', '用 npm')
  const b = entry('a', '用 pnpm', { origin: 'user' })
  const other = entry('o', '先跑测试')
  const long = (id: string) => entry(id, id.repeat(400))
  const full = ['1', '2', '3', '4', '5'].map(long)

  const cases: { name: string; changes: MemoryChange[]; now: AgentMemory[]; steps: MemoryUndoStep[]; skipped?: string[] }[] = [
    { name: 'an accepted entry waits again', changes: [accepted(a)], now: [a, other], steps: [waiting(a)] },
    { name: 'it waits to replace what it had replaced, which comes back', changes: [accepted(other), removed(a)], now: [other], steps: [added(a), { ...waiting(other), replaces: 'a' }] },
    { name: 'it names nothing where that entry cannot come back', changes: [accepted(other), removed(a)], now: [other, entry('x', a.text)], steps: [waiting(other)], skipped: ['duplicate'] },
    { name: 'an accepted entry rewritten since stays in use', changes: [accepted(a)], now: [b], steps: [], skipped: ['changed'] },
    { name: 'an entry had to wait again comes back into use', changes: [added(a), waiting(other)], now: [a, { ...other, status: 'pending' }], steps: [removed(a), accepted(other)] },
    { name: 'one the user deleted while it waited does not', changes: [waiting(a)], now: [], steps: [], skipped: ['gone'] },
    { name: 'nor one accepted already', changes: [waiting(a)], now: [a], steps: [], skipped: ['present'] },
    { name: 'an added entry goes', changes: [added(a)], now: [a, other], steps: [removed(a)] },
    { name: 'an added entry whose words changed since stays', changes: [added(a)], now: [b], steps: [], skipped: ['changed'] },
    { name: 'an added entry moved to another scope since stays', changes: [added(a)], now: [entry('a', a.text, { project: '/p' })], steps: [], skipped: ['changed'] },
    { name: 'an added entry already gone is skipped', changes: [added(a)], now: [other], steps: [], skipped: ['gone'] },
    { name: 'a removed entry comes back as it was', changes: [removed(a)], now: [other], steps: [added(a)] },
    { name: 'a removed entry that is back is skipped', changes: [removed(a)], now: [a], steps: [], skipped: ['present'] },
    { name: 'a removed entry whose words are kept in its scope is skipped', changes: [removed(a)], now: [entry('x', a.text)], steps: [], skipped: ['duplicate'] },
    { name: 'words that wait for the user count as kept', changes: [removed(a)], now: [entry('x', a.text, { status: 'pending' })], steps: [], skipped: ['duplicate'] },
    { name: 'the same words in another scope do not', changes: [removed(a)], now: [entry('x', a.text, { project: '/p' })], steps: [added(a)] },
    { name: 'a rewritten entry reads as before, origin and all', changes: [rewritten(a, b)], now: [b], steps: [rewritten(b, a)] },
    { name: 'one rewritten again since stays', changes: [rewritten(a, b)], now: [entry('a', '用 yarn')], steps: [], skipped: ['changed'] },
    { name: 'one gone since stays gone', changes: [rewritten(a, b)], now: [], steps: [], skipped: ['gone'] },
    { name: 'one whose old words another entry now holds stays', changes: [rewritten(a, b)], now: [b, entry('x', a.text)], steps: [], skipped: ['duplicate'] },
    { name: 'a replacement is turned round whole', changes: [added(other), removed(a)], now: [other], steps: [removed(other), added(a)] },
    { name: 'words an undone entry held are free for the one that comes back', changes: [removed(a), added(entry('n', a.text))], now: [entry('n', a.text)], steps: [removed(entry('n', a.text)), added(a)] },
    { name: 'part of it is done where the rest cannot be', changes: [added(other), removed(a)], now: [entry('o', '改过了')], steps: [added(a)], skipped: ['changed'] },
    { name: 'a clear puts back everything', changes: full.map(removed), now: [], steps: full.map(added) },
    { name: 'a clear puts back what is not kept again by now', changes: [removed(a), removed(other)], now: [entry('x', a.text)], steps: [added(other)], skipped: ['duplicate'] },
    { name: 'undoing an undo takes out what it put back', changes: [added(a), added(other)], now: [a, other], steps: [removed(a), removed(other)] }
  ]
  it.each(cases)('$name', ({ changes, now, steps, skipped = [] }) => {
    const plan = planMemoryUndo(record(...changes), now)
    if (plan.kind !== 'plan') throw new Error(plan.kind)
    expect(plan.steps).toEqual(steps)
    expect(plan.skipped.map((each) => each.reason)).toEqual(skipped)
  })

  it('refuses whole what would not fit, however much of it would', () => {
    const [first, ...rest] = full
    if (!first) throw new Error('no entry')
    const elsewhere = entry('p', '只在这里', { project: '/p' })
    expect(planMemoryUndo(record(removed(elsewhere), removed(first)), [...rest, entry('s', '短')]))
      .toEqual({ kind: 'full', project: null, needed: MAX_EVERYWHERE_MEMORY_CHARS + 1, capacity: MAX_EVERYWHERE_MEMORY_CHARS })
    // Waiting entries take no room, and what the undo takes out leaves its own.
    expect(planMemoryUndo(record(removed(first)), [...rest, entry('w', '待确认', { status: 'pending' })]).kind).toBe('plan')
    expect(planMemoryUndo(record(added(entry('s', '短')), removed(first)), [...rest, entry('s', '短')]).kind).toBe('plan')
    // A rewrite back to longer words is held to it too.
    expect(planMemoryUndo(record(rewritten(first, entry('1', '短'))), [...rest, entry('1', '短'), entry('s', '短短')]).kind).toBe('full')
  })

  it('refuses whole where an accepted entry has no room to wait, or what it replaced none to come back', () => {
    const waits = (count: number, origin: AgentMemory['origin']) => Array.from({ length: count }, (_, index) => entry(`w${index}`, `w${index}`, { origin, status: 'pending' }))
    const undo = (now: AgentMemory[], after = other) => planMemoryUndo(record(accepted(after), removed(a)), [after, ...now])
    expect(undo(waits(MAX_PENDING_MEMORIES, 'agent'))).toEqual({ kind: 'pending-full', review: false, limit: MAX_PENDING_MEMORIES })
    expect(undo(waits(MAX_PENDING_MEMORIES - 1, 'agent')).kind).toBe('plan')
    const proposal = entry('r', '提议', { origin: 'review' })
    expect(undo(waits(MAX_REVIEW_PENDING, 'review'), proposal)).toEqual({ kind: 'pending-full', review: true, limit: MAX_REVIEW_PENDING })
    // The review's own limit is no other writer's.
    expect(undo(waits(MAX_REVIEW_PENDING, 'review')).kind).toBe('plan')
    expect(undo(waits(MAX_REVIEW_PENDING - 1, 'review'), proposal).kind).toBe('plan')
    expect(planMemoryUndo(record(accepted(other), removed(long('1'))), [other, ...full.slice(1), entry('s', '短')]).kind).toBe('full')
  })

  it('undoes a record once', () => {
    expect(planMemoryUndo({ ...record(added(a)), undoneAt: 5 }, [a])).toEqual({ kind: 'undone' })
  })
})

describe('the history over the wire', () => {
  it('is announced by a feature, is not for phones, and reads kinds not known here', () => {
    expect(CORE_FEATURES).toContain('agent-memory-history')
    for (const method of ['agentMemories.history', 'agentMemories.undo', 'agentMemories.clearHistory'] as const) expect(mobileMayCall(method, 'operate'), method).toBe(false)
    expect(rpcSchemas['agentMemories.history'].params.safeParse({ profileId: PROFILE, limit: 501 }).success).toBe(false)
    expect(MemoryHistoryRecord.parse({ id: 1, profileId: PROFILE, at: 1, kind: 'later', origin: 'later', source: null, changes: [], undoes: null, undoneAt: null }))
      .toMatchObject({ kind: 'change', origin: 'agent' })
  })
})
