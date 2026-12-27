import { z } from 'zod'
import { AttachmentId } from './attachments'
import { Squad, SQUAD_TOOL_NAMES, type SquadRun } from './squad'
import { ChatPermissionMode } from './chat'
import { AgentCallWorktreeOutcome, DelegationMode, DelegationQuota } from './agent-profile'
import { FOLLOW_UP_RECENT_MS } from './agent-follow-up'
import type { TaskStatus } from './task'

export const SquadCallSource = z.object({ path: z.string(), base: z.string().nullable(), reference: z.boolean() })
export const SquadCall = z.object({
  id: z.string().uuid(), parentId: z.string().uuid(), taskId: z.string(), ref: z.string(),
  squad: Squad, instruction: z.string(), images: z.array(AttachmentId).default([]), sources: z.array(SquadCallSource),
  permissionMode: ChatPermissionMode, allowBypass: z.boolean(), runId: z.string().uuid().nullable(),
  // The mode its caller named for it (feature caller-permission-mode): the team never goes wider,
  // and follows its caller's mode down where that narrows below it.
  pickedMode: DelegationMode.optional(),
  state: z.enum(['queued', 'starting', 'running', 'awaiting', 'paused', 'review', 'failed', 'cancelled']),
  // A hand-back whose task the user has already marked done. Older clients see a closed review.
  completed: z.boolean().optional(),
  result: z.string().nullable(), error: z.string().nullable(),
  version: z.number().int().nonnegative(), deliveredVersion: z.number().int().nonnegative(),
  outcomes: z.array(z.object({ source: z.string(), dir: z.string(), branch: z.string(), base: z.string(), outcome: AgentCallWorktreeOutcome })),
  createdAt: z.number(), updatedAt: z.number(),
  // The team's conversations that wait on the user now, on an approval or a question: the
  // leader's or a member's, by the member it is (feature team-call-waiting). Core works it out
  // when it hands a call out; older cores leave it out.
  waiting: z.array(z.object({ conversationId: z.string().uuid(), memberId: z.string() })).optional()
})
export type SquadCall = z.infer<typeof SquadCall>
export const SquadCallTarget = z.object({
  squad: Squad, reason: z.string().nullable(), permissionMode: ChatPermissionMode.nullable(),
  quotas: z.array(z.object({ memberId: z.string(), quota: DelegationQuota }))
})
export type SquadCallTarget = z.infer<typeof SquadCallTarget>
export function squadCallState(call: Pick<SquadCall, 'state' | 'completed'>) {
  return call.completed && call.state === 'review' ? 'completed' : call.state
}
export function squadCallOpen(call: Pick<SquadCall, 'state'>): boolean {
  return !['review', 'failed', 'cancelled'].includes(call.state)
}
// Who of the teams a conversation called waits on the user, each with the member it is: shared
// with the phone, which answers them in the caller's chat the same way.
export function teamCallsWaitingOnUser<C extends Pick<SquadCall, 'state' | 'squad' | 'waiting'>>(calls: readonly C[]): { call: C; conversationId: string; member: Squad['members'][number] }[] {
  return calls.flatMap((call) => !squadCallOpen(call) ? [] : (call.waiting ?? []).flatMap(({ conversationId, memberId }) => {
    const member = call.squad.members.find((each) => each.id === memberId)
    return member ? [{ call, conversationId, member }] : []
  }))
}
// Teams a conversation called that wait on the user with nothing to answer in place: paused, or
// its leader stopped with no work out and nothing handed in. Only from a core that says who of a
// team waits (waiting present): an older one's waiting team may well have a request open.
export function teamCallsStopped<C extends Pick<SquadCall, 'state' | 'waiting'>>(calls: readonly C[]): C[] {
  return calls.filter((call) => (call.state === 'awaiting' || call.state === 'paused') && call.waiting !== undefined && call.waiting.length === 0)
}
export const SQUAD_CALL_TOOLS = {
  list: 'antumi_team_list', dispatch: 'antumi_team_dispatch', status: 'antumi_team_status', message: 'antumi_team_message', cancel: 'antumi_team_cancel'
} as const

export const SquadCallMessageText = z.string().trim().min(1).max(20000)
export type SquadMessageBlocker = 'gone' | 'cancelled' | 'failed' | 'not-started' | 'finishing' | 'undelivered'

// Whether the caller may send the team it called a follow-up, which its leader takes up in its own
// conversation (feature team-call-message). One handed back, or accepted by the user, goes on from
// there. A version being handed in, or not read by the caller yet, comes first: the next would
// take its place.
export function checkSquadMessage(call: Pick<SquadCall, 'state' | 'version' | 'deliveredVersion'>, task: { status: TaskStatus } | null,
  run: Pick<SquadRun, 'state' | 'summary' | 'openingPending' | 'leaderConversationId'> | null): SquadMessageBlocker | null {
  if (!task) return 'gone'
  if (task.status === 'abandoned' || call.state === 'cancelled' || run?.state === 'cancelled') return 'cancelled'
  if (!run) return call.state === 'failed' ? 'failed' : 'not-started'
  if (task.status === 'pending' || run.openingPending || !run.leaderConversationId) return 'not-started'
  if ((run.state === 'running' && run.summary) || (run.state === 'review' && squadCallOpen(call))) return 'finishing'
  return call.version > call.deliveredVersion ? 'undelivered' : null
}

// What the leader is told its caller adds. Members start afresh each time, so it passes on what they need.
export function squadFollowUpMessage(text: string): string {
  return ['派出这个团队的主会话补充了要求：', '', text.trim(), '',
    `这是同一件事的后续：沿用现有的工作区、分支和成果，照常自己做或派给成员。成员每次都是新会话，把需要的背景写进工作指令。完成必要验证、改动都提交到任务分支后，再用 ${SQUAD_TOOL_NAMES.finish} 提交这一版的成果摘要。`].join('\n')
}

// Whether the note of what a caller handed out may name the team as one to ask for more: accepted
// lately. One handed back and not accepted is named there as that.
export function recentlyDoneTeam(call: Pick<SquadCall, 'state' | 'completed' | 'updatedAt'>, now: number): boolean {
  return squadCallState(call) === 'completed' && now - call.updatedAt <= FOLLOW_UP_RECENT_MS
}
