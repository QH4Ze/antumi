import { z } from 'zod'
import { AgentKind } from './agent'
import { UsageFilter } from './usage-analytics'

export const AnnualReviewParams = z.object({
  year: z.number().int().min(2020).max(2100), timeZone: UsageFilter.shape.timeZone
})
export type AnnualReviewParams = z.infer<typeof AnnualReviewParams>

// What a message to an agent asks for, told by the words in it.
export const WORK_KINDS = ['fix', 'build', 'refactor', 'test', 'review', 'design', 'write', 'ship', 'ask'] as const
export const WorkKind = z.enum(WORK_KINDS)
export type WorkKind = z.infer<typeof WorkKind>

const count = z.number().int().nonnegative()

// A calendar year of use on this computer, with what the ledger knows of tools used outside Antumi.
// Tokens include cached input. No conversation, account or folder but the projects' own is in it.
export const AnnualReview = z.object({
  year: z.number().int(),
  // The year's first and last day with a record; null for a year without one.
  first: z.string().nullable(), last: z.string().nullable(),
  tokens: z.number(), cacheRead: z.number(), insideTokens: z.number(),
  // At list prices; partCost when some of the use has no price known. Null when none has.
  costUsd: z.number().nullable(), partCost: z.boolean(),
  sessions: count,
  // Days with use only.
  days: z.array(z.object({ day: z.string(), tokens: z.number() })),
  // The model each month with use used most, and the few used most with it.
  months: z.array(z.object({
    month: z.string(), tokens: z.number(), model: z.string().nullable(), modelTokens: z.number(),
    models: z.array(z.object({ model: z.string(), tokens: z.number() }))
  })),
  // The agent used most on the first day.
  firstAgent: AgentKind.nullable(),
  // On how many days each hour of the day had use.
  hours: z.array(count).length(24),
  // Days with use between midnight and five, and the one it went on latest, in minutes since midnight.
  nights: z.object({ count, latest: z.object({ day: z.string(), minute: count }).nullable() }),
  // The day with the most use, and its tokens by the hour.
  busiest: z.object({ day: z.string(), tokens: z.number(), hours: z.array(z.number()).length(24), sessions: count, projects: count }).nullable(),
  agents: z.array(z.object({ agent: AgentKind, tokens: z.number() })),
  projects: z.array(z.object({ project: z.string(), tokens: z.number() })),
  // What was done in Antumi itself.
  antumi: z.object({
    // The day Antumi was first used here; null when it was after the year.
    since: z.string().nullable(),
    // Agents at work at once each count.
    workedMs: z.number(), turns: count, tasksDone: count, delegations: count, teamRuns: count
  })
})
export type AnnualReview = z.infer<typeof AnnualReview>

// From what the user wrote to agents in the year, which is read only when this is asked for.
export const AnnualWords = z.object({
  messages: count,
  top: z.array(z.object({ word: z.string(), count })),
  kinds: z.array(z.object({ kind: WorkKind, count }))
})
export type AnnualWords = z.infer<typeof AnnualWords>
