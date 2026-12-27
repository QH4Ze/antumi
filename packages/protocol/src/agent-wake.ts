import { z } from 'zod'
import { agentDescriptor } from './agents'
import type { ChatPermissionMode, UnattendedMode } from './chat'
import type { ScheduledRun } from './schedule'
import { mayAskUser, type AskUserPlace } from './user-question'

// A wake-up an agent books for its own conversation (feature agent-wake, the wake_me tool): a
// scheduled run like the user's, marked as the agent's (ConversationTarget.wake).
export const WAKE_TOOL = 'wake_me'
export const WAKE_CANCEL_TOOL = 'wake_cancel'
export const MAX_WAKES = 5
export const MAX_WAKE_NOTE = 2000
// How many times in a row a wake-up may book the next with nothing done by the user.
export const MAX_WAKE_RELAYS = 24
const MINUTE = 60_000
export const MIN_WAKE_MINUTES = 1
export const MAX_WAKE_DAYS = 30

export const WakeInput = z.object({
  after_minutes: z.number().optional(),
  at: z.string().trim().max(100).optional(),
  note: z.string().trim().min(1).max(MAX_WAKE_NOTE)
})
export type WakeInput = z.infer<typeof WakeInput>

// One still to come.
export const Wake = z.object({ id: z.string().uuid(), at: z.number(), note: z.string() })
export type Wake = z.infer<typeof Wake>

const Moment = z.string().datetime({ offset: true })

// When it is to come, or what to change for it to be taken.
export function wakeTime({ after_minutes: minutes, at }: Pick<WakeInput, 'after_minutes' | 'at'>, now: number): { at: number } | { problem: string } {
  if ((minutes === undefined) === (at === undefined)) return { problem: 'after_minutes 和 at 给一个，也只给一个' }
  if (at !== undefined && !Moment.safeParse(at).success) return { problem: 'at 要用带时区的 ISO 时间，例如 2026-01-31T09:00:00+08:00' }
  const time = at !== undefined ? Date.parse(at) : now + (minutes ?? 0) * MINUTE
  if (time < now + MIN_WAKE_MINUTES * MINUTE) return { problem: `最早只能约在 ${MIN_WAKE_MINUTES} 分钟以后，把时间改晚一些` }
  if (time > now + MAX_WAKE_DAYS * 24 * 60 * MINUTE) return { problem: `最晚只能约在 ${MAX_WAKE_DAYS} 天以内，把时间改早一些` }
  return { at: time }
}

// Whether a conversation's agent may book them: one that may leave the user questions, whose agent
// can go on with nobody there.
export function mayWake(conversation: AskUserPlace, facts?: Parameters<typeof mayAskUser>[1]): boolean {
  return agentDescriptor(conversation.agent).capabilities.unattended && mayAskUser(conversation, facts)
}

// Which in a row a wake-up booked now makes, or null where it would be one too many. from: the
// wake-up whose turn it is booked in, by its own count; null in any other turn.
export function nextWake(from: { nth?: number } | null): number | null {
  const nth = from ? (from.nth ?? 1) + 1 : 1
  return nth > MAX_WAKE_RELAYS + 1 ? null : nth
}

// What a conversation still has open once its turn is over: its work is not done while there is any.
// A question left for the user comes first, as it waits on them.
export type LeftOpen = 'question' | 'wake'
export const leftOpen = ({ asks, wakes }: { asks: boolean; wakes: boolean }): LeftOpen | null => asks ? 'question' : wakes ? 'wake' : null

export const isWake = ({ target }: Pick<ScheduledRun, 'target'>): boolean => target.kind === 'conversation' && target.wake === true

// How a run goes on in a conversation. The user's own goes as unattended runs do, core answering
// for them. An agent's wake-up stays in the mode the conversation is in and leaves what is asked to
// the user, so an agent never widens what it may do by booking one. current: null where not known.
export type ConversationRunRule = { kind: 'unattended'; mode: UnattendedMode } | { kind: 'kept'; permission: ChatPermissionMode }
export function conversationRunRule(target: { wake?: boolean }, current: ChatPermissionMode | null, mode: UnattendedMode): ConversationRunRule {
  return target.wake ? { kind: 'kept', permission: current ?? 'ask' } : { kind: 'unattended', mode }
}
