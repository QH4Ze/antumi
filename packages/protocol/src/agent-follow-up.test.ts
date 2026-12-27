import { describe, expect, it } from 'vitest'
import { checkFollowUpAgentCall, FOLLOW_UP_RECENT_MS, recentlyDone, type AgentCallFollowUpBlocker, type FollowUpNow } from './agent-follow-up'
import { checkResumeAgentCall, goesSinceAsked, latestFollowUp, MAX_AGENT_CALL_FOLLOW_UPS, type AgentCall, type AgentCallFollowUp } from './agent-profile'
import { agentCallPickedMode } from './delegation-policy'

type Call = Parameters<typeof checkFollowUpAgentCall>[0]
const done: Call = { state: 'completed', delivered: true, readOnly: true, readOnlyByInstruction: true, workspace: 'shared' }
const edits: Partial<Call> = { readOnly: false, readOnlyByInstruction: undefined }
const caller = { readOnly: false, fenced: false, delegates: true }
const ready: FollowUpNow = { caller, member: true, agent: { callable: true, develops: true }, workspace: 'ready', quotaExhausted: false, full: false }
const asked = (count: number): AgentCallFollowUp[] => Array.from({ length: count }, (_each, index) => ({ text: '再补测试', at: 1, attempt: index + 1 }))

describe('asking a done call for more', () => {
  it.each<[string, Partial<Call>, Partial<FollowUpNow>, AgentCallFollowUpBlocker | null]>([
    ['a reader that is done', {}, {}, null],
    ['a developer that is done', edits, {}, null],
    ['one in a worktree still there and not merged', { ...edits, workspace: 'worktree' }, {}, null],
    ['one with a go left', { followUps: asked(MAX_AGENT_CALL_FOLLOW_UPS - 1) }, {}, null],
    ['a reader of an agent that only reads', {}, { agent: { callable: true, develops: false } }, null],
    ['a reader told to read, under a caller that reads by its instructions', {}, { caller: { ...caller, readOnly: true } }, null],
    ['a fenced reader under a fenced caller', { readOnlyByInstruction: undefined }, { caller: { ...caller, readOnly: true, fenced: true } }, null],
    ['one at work', { state: 'running' }, {}, 'open'],
    ['one that failed', { state: 'failed' }, {}, 'stopped'],
    ['one that was cancelled', { state: 'cancelled' }, {}, 'stopped'],
    ['one in a worktree that failed', { state: 'failed', workspace: 'worktree' }, {}, 'worktree-stopped'],
    ['one whose result the caller has not had', { delivered: false }, {}, 'undelivered'],
    ['a caller gone', {}, { caller: null }, 'parent-gone'],
    ['a caller that may not delegate', {}, { caller: { ...caller, delegates: false } }, 'cannot-delegate'],
    ['its own conversation gone', {}, { member: false }, 'member-gone'],
    ['its agent deleted', {}, { agent: null }, 'agent-gone'],
    ['its agent no longer the caller\'s to call', {}, { agent: { callable: false, develops: true } }, 'not-callable'],
    ['a developer under a caller that only reads', edits, { caller: { ...caller, readOnly: true } }, 'read-only'],
    ['a developer whose agent only reads now', edits, { agent: { callable: true, develops: false } }, 'agent-reads'],
    ['a reader not fenced, under a caller that is', {}, { caller: { ...caller, readOnly: true, fenced: true } }, 'fenced'],
    ['one asked as often as it may be', { followUps: asked(MAX_AGENT_CALL_FOLLOW_UPS) }, {}, 'limit'],
    ['a caller that works elsewhere now', edits, { workspace: 'moved' }, 'moved'],
    ['its worktree gone', edits, { workspace: 'worktree-gone' }, 'worktree-gone'],
    ['its branch merged', edits, { workspace: 'worktree-merged' }, 'worktree-merged'],
    ['a worktree git cannot tell of', edits, { workspace: 'worktree-unclear' }, 'worktree-unclear'],
    ['a used-up quota', {}, { quotaExhausted: true }, 'quota'],
    ['a caller with too much handed out', {}, { full: true }, 'full']
  ])('%s', (_case, call, now, expected) => {
    expect(checkFollowUpAgentCall({ ...done, ...call }, { ...ready, ...now })).toBe(expected)
  })

  it('counts goes, and the limit on them, from what was last asked', () => {
    const call = { state: 'failed' as const, error: 'broke', readOnly: true, attempt: 4, followUps: [{ text: 'a', at: 1, attempt: 1 }, { text: 'b', at: 2, attempt: 4 }] }
    expect(latestFollowUp(call)?.text).toBe('b')
    expect(goesSinceAsked(call)).toBe(0)
    expect(checkResumeAgentCall(call, { readOnly: false })).toBeNull()
    expect(checkResumeAgentCall({ ...call, attempt: 7 }, { readOnly: false })).toBe('limit')
    expect(checkResumeAgentCall({ ...call, attempt: 7, redirects: 1 }, { readOnly: false })).toBeNull()
  })

  it('knows the mode its caller named, on a call from before that was kept too', () => {
    expect(agentCallPickedMode({ pickedMode: 'auto', modeSource: 'picked', permissionMode: 'ask' })).toBe('auto')
    expect(agentCallPickedMode({ modeSource: 'picked', permissionMode: 'acceptEdits' })).toBe('acceptEdits')
    expect(agentCallPickedMode({ modeSource: 'caller', permissionMode: 'acceptEdits' })).toBeNull()
  })
})

describe('a call its caller is reminded of', () => {
  const NOW = FOLLOW_UP_RECENT_MS * 10
  const call: Pick<AgentCall, 'state' | 'endedAt' | 'updatedAt' | 'worktree' | 'followUps'> = { state: 'completed', endedAt: NOW - 1, updatedAt: NOW, worktree: null }
  it.each<[string, Partial<typeof call>, boolean]>([
    ['lately done', {}, true],
    ['done long ago', { endedAt: NOW - FOLLOW_UP_RECENT_MS - 1 }, false],
    ['failed', { state: 'failed' }, false],
    ['at work again', { state: 'running' }, false],
    ['asked as often as it may be', { followUps: asked(MAX_AGENT_CALL_FOLLOW_UPS) }, false],
    ['its worktree cleaned', { worktree: { source: '/a', dir: '/b', branch: 'b', base: 'c', stage: 'ready', setupFailures: [], outcome: null, removed: true } }, false]
  ])('%s', (_case, patch, expected) => {
    expect(recentlyDone({ ...call, ...patch }, NOW)).toBe(expected)
  })
})
