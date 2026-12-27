import { expect, it } from 'vitest'
import { MAX_AGENT_CALL_FOLLOW_UPS, RpcError, checkFollowUpAgentCall, type FollowUpNow } from '@antumi/protocol'
import { followUpRefusal } from './AgentCallFollowUp'

const fine: FollowUpNow = { caller: { readOnly: false, fenced: false, delegates: true }, member: true, agent: { callable: true, develops: true }, workspace: 'ready', quotaExhausted: false, full: false }
const done = { state: 'completed' as const, delivered: true, readOnly: false, readOnlyByInstruction: false, workspace: 'shared' as const }

it('says in the user\'s words why a member is not asked for more, never naming the agent\'s tools', () => {
  const blockers = [
    checkFollowUpAgentCall({ ...done, state: 'running' }, fine), checkFollowUpAgentCall({ ...done, state: 'failed' }, fine), checkFollowUpAgentCall({ ...done, state: 'failed', workspace: 'worktree' }, fine),
    checkFollowUpAgentCall({ ...done, delivered: false }, fine), checkFollowUpAgentCall(done, { ...fine, caller: null }), checkFollowUpAgentCall(done, { ...fine, caller: { readOnly: false, fenced: false, delegates: false } }),
    checkFollowUpAgentCall(done, { ...fine, member: false }), checkFollowUpAgentCall(done, { ...fine, agent: null }), checkFollowUpAgentCall(done, { ...fine, agent: { callable: false, develops: true } }),
    checkFollowUpAgentCall(done, { ...fine, caller: { readOnly: true, fenced: false, delegates: true } }), checkFollowUpAgentCall(done, { ...fine, agent: { callable: true, develops: false } }),
    checkFollowUpAgentCall({ ...done, readOnly: true, readOnlyByInstruction: true }, { ...fine, caller: { readOnly: true, fenced: true, delegates: true } }),
    checkFollowUpAgentCall({ ...done, followUps: Array.from({ length: MAX_AGENT_CALL_FOLLOW_UPS }, () => ({ text: 'x', at: 1, attempt: 1 })) }, fine),
    ...(['moved', 'worktree-gone', 'worktree-merged', 'worktree-unclear'] as const).map((workspace) => checkFollowUpAgentCall(done, { ...fine, workspace })),
    checkFollowUpAgentCall(done, { ...fine, quotaExhausted: true }), checkFollowUpAgentCall(done, { ...fine, full: true })
  ]
  const core = '先用 antumi_agent_status 看它的结果'
  const said = blockers.map((blocker) => followUpRefusal(new RpcError(core, -32000, `agent-call-follow-up-${blocker}`)))
  expect(new Set(blockers).size).toBe(19)
  expect(new Set(said).size).toBe(19)
  expect(said.join()).not.toContain('antumi_')
  expect(followUpRefusal(new Error('断开了'))).toBe('断开了')
})
