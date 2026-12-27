import { agentCallOpen, MAX_AGENT_CALL_FOLLOW_UPS, type AgentCall } from './agent-profile'

// The caller asks a member that is done for more on the same thing (feature agent-call-follow-up):
// the call goes on in its own conversation and its result comes back again. What core finds of
// everything around the call, now:
export type FollowUpNow = {
  // null when the conversation that sent it is gone or archived. fenced: it plans, or reads in its
  // agent's read-only mode (callerFenced). delegates: it may hand work out at all.
  caller: { readOnly: boolean; fenced: boolean; delegates: boolean } | null
  // Its own conversation is still there, not archived.
  member: boolean
  // The agent it runs as: whether the caller may call it now, and whether it may still edit.
  // null when it is gone.
  agent: { callable: boolean; develops: boolean } | null
  // Where it works. moved: the caller no longer works in those directories. For a worktree of its
  // own: gone, merged into another branch, or not to be read for certain.
  workspace: 'ready' | 'moved' | 'worktree-gone' | 'worktree-merged' | 'worktree-unclear'
  quotaExhausted: boolean
  // The caller has as much handed out and not ended as it may.
  full: boolean
}

export type AgentCallFollowUpBlocker = 'open' | 'stopped' | 'worktree-stopped' | 'undelivered' | 'parent-gone' | 'cannot-delegate' | 'member-gone' | 'agent-gone' | 'not-callable'
  | 'read-only' | 'fenced' | 'agent-reads' | 'limit' | Exclude<FollowUpNow['workspace'], 'ready'> | 'quota' | 'full'

type FollowedUp = Pick<AgentCall, 'state' | 'delivered' | 'readOnly' | 'readOnlyByInstruction' | 'workspace' | 'followUps'>

// Whether a done call can be asked for more. One still at work takes a word into its turn instead,
// and one that stopped short is taken up again (checkResumeAgentCall). A result the caller has not
// had yet would be lost to the next. Going on never widens what the user allows now: the caller
// must still be able to hand this agent this work, and a member told to read is not let run
// unfenced under a caller that is fenced.
export function checkFollowUpAgentCall(call: FollowedUp, now: FollowUpNow): AgentCallFollowUpBlocker | null {
  if (agentCallOpen(call)) return 'open'
  if (call.state !== 'completed') return call.workspace === 'worktree' ? 'worktree-stopped' : 'stopped'
  if (!now.caller) return 'parent-gone'
  if (!now.caller.delegates) return 'cannot-delegate'
  if (!now.member) return 'member-gone'
  if (!now.agent) return 'agent-gone'
  if (!now.agent.callable) return 'not-callable'
  if (!call.readOnly && now.caller.readOnly) return 'read-only'
  if (!call.readOnly && !now.agent.develops) return 'agent-reads'
  if (call.readOnlyByInstruction && now.caller.fenced) return 'fenced'
  if ((call.followUps?.length ?? 0) >= MAX_AGENT_CALL_FOLLOW_UPS) return 'limit'
  if (now.workspace !== 'ready') return now.workspace
  if (!call.delivered) return 'undelivered'
  if (now.quotaExhausted) return 'quota'
  return now.full ? 'full' : null
}

// How long after it was done a call is worth naming to its caller as one to ask for more.
export const FOLLOW_UP_RECENT_MS = 48 * 60 * 60_000

// Whether the note of what a caller handed out may name the call as one to ask for more: lately
// done, with goes left. Core also asks for its own conversation to be there still.
export function recentlyDone(call: Pick<AgentCall, 'state' | 'endedAt' | 'updatedAt' | 'worktree' | 'followUps'>, now: number): boolean {
  return call.state === 'completed' && !call.worktree?.removed && (call.followUps?.length ?? 0) < MAX_AGENT_CALL_FOLLOW_UPS
    && now - (call.endedAt ?? call.updatedAt) <= FOLLOW_UP_RECENT_MS
}
