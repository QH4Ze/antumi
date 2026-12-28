import { MAX_FRAME_BYTES } from '@antumi/protocol/mobile'
import { fitMobileCalls } from './mobile-chat-page'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentCall, agentCallOpen } from '@antumi/protocol'
import { AgentProfileStore } from './agent-profile-store'
import { TaskStore } from './task-store'

describe('AgentProfileStore unreadable rows', () => {
  let root: string
  let db: string
  let tasks: TaskStore
  let store: AgentProfileStore
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'antumi-profile-store-'))
    db = path.join(root, 'antumi.db')
    tasks = new TaskStore(db)
    store = new AgentProfileStore(db)
  })
  afterEach(() => {
    vi.restoreAllMocks()
    store.close(); tasks.close()
    rmSync(root, { recursive: true, force: true })
  })

  it.each([0, 1, 20, 21, 81])('round-trips %i calls through the delegation index and scoped pages', (count) => {
    const profile = store.save({ name: 'Reviewer', agent: 'codex' })
    const parentId = randomUUID()
    const make = (parent: string, i: number) => store.saveCall(AgentCall.parse({
      id: randomUUID(), parentId: parent, conversationId: randomUUID(), profile, instruction: 'Review',
      permissionMode: 'ask', readOnly: true, state: i === 0 ? 'awaiting' : 'completed', result: 'done',
      error: null, delivered: i > 0, createdAt: Math.floor(i / 2), updatedAt: i
    }))
    const other = make(randomUUID(), 0)
    const all = Array.from({ length: count }, (_, i) => make(parentId, i))
    const index = store.callIndex(parentId)
    expect(index.map((row) => row.id)).toEqual(all.map((call) => call.id))
    expect(index.every((row) => !('result' in row || 'instruction' in row || 'profile' in row))).toBe(true)
    const read: AgentCall[] = []
    for (let start = 0; start < count; start += 20) {
      const ids = index.slice(start, start + 20).map((row) => row.id)
      read.push(...store.calls(parentId, [...ids, other.id, ids[0]!]))
    }
    expect(read).toEqual(all)
    expect(store.calls(parentId, [])).toEqual([])
  })

  it.each([1, 3])('keeps actionable calls and the newest history for old phones with %i large results', (count) => {
    const profile = store.save({ name: 'Reviewer', agent: 'codex' })
    const first = AgentCall.parse({
      id: randomUUID(), parentId: randomUUID(), conversationId: randomUUID(), profile, instruction: 'Review',
      permissionMode: 'ask', readOnly: true, state: 'awaiting', result: null, error: null, delivered: false, createdAt: 1, updatedAt: 1
    })
    const result = '测'.repeat(1_000_000)
    const history = Array.from({ length: count }, () => ({ ...first, id: randomUUID(), state: 'completed' as const, result }))
    const kept = fitMobileCalls([first, ...history])
    expect(kept).toEqual([first, ...history.slice(-2)])
    expect(Buffer.byteLength(JSON.stringify(kept))).toBeLessThan(MAX_FRAME_BYTES)
  })

  // #634: a row written straight into the database, with only what an agent thought a profile was.
  it('passes over a row that does not read as a profile, and logs it once', () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const saved = store.save({ name: 'Reviewer', agent: 'codex' })
    const bad = '2eef2d95-484d-46d4-8d49-6b01871da0b0'
    const raw = new DatabaseSync(db)
    raw.prepare('INSERT INTO agent_profiles(id, data) VALUES (?, ?)').run(bad, JSON.stringify({ name: 'Helper', description: '', instructions: 'help' }))
    raw.prepare('INSERT INTO agent_profiles(id, data) VALUES (?, ?)').run('not-json', '{')
    raw.close()

    expect(store.list().map((profile) => profile.id)).toEqual([saved.id])
    expect(store.find(bad)).toBeNull()
    expect(store.find(saved.id)?.name).toBe('Reviewer')
    expect(() => store.get(bad)).toThrow('智能体不存在')
    expect(warned).toHaveBeenCalledTimes(2)
  })

  it('reads only open calls by parent across every state and transition', () => {
    const profile = store.save({ name: 'Reviewer', agent: 'codex' })
    const parentId = randomUUID()
    const other = randomUUID()
    for (const state of AgentCall.shape.state.options) {
      for (const parent of [parentId, other]) {
        store.saveCall(AgentCall.parse({
          id: randomUUID(), parentId: parent, conversationId: randomUUID(), profile, instruction: 'x', permissionMode: 'ask',
          readOnly: true, state, result: null, error: null, delivered: false, createdAt: 1, updatedAt: 1
        }))
      }
    }
    const all = store.calls(parentId)
    expect(store.openCalls(parentId)).toEqual(all.filter(agentCallOpen))
    for (const call of all) store.patchCall(call.id, { state: agentCallOpen(call) ? 'completed' : 'queued' })
    expect(store.openCalls(parentId)).toEqual(store.calls(parentId).filter(agentCallOpen))
    expect(store.openCalls(randomUUID())).toEqual([])
  })

  it('counts the delegations an agent finished, and no one else\'s', () => {
    const mine = store.save({ name: 'Drawer', agent: 'codex' })
    const other = store.save({ name: 'Other', agent: 'claude' })
    const call = (profile: typeof mine, state: 'completed' | 'failed' | 'running') => store.saveCall(AgentCall.parse({
      id: randomUUID(), parentId: randomUUID(), conversationId: randomUUID(), profile, instruction: 'x', permissionMode: 'ask', readOnly: false,
      state, result: null, error: null, delivered: true, createdAt: 1, updatedAt: 1
    }))
    call(mine, 'completed'); call(mine, 'completed'); call(mine, 'failed'); call(mine, 'running'); call(other, 'completed')
    expect(store.finishedCalls(mine.id)).toBe(2)
    expect(store.finishedCalls(randomUUID())).toBe(0)
  })
})
