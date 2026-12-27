import { expect, it } from 'vitest'
import { agentConversationNames, agentStanding, type AgentFacts, type AgentRoutine } from './agent-standing'
import { CASE_AGENT, STANDING_CASES, type StandingCase } from './agent-standing.cases'
import { Conversation } from './conversation'
import { RoutineSummary } from './routine'
import { ScheduledRun } from './schedule'
import { Task } from './task'

const byId = <T extends { id: string }>(all: readonly T[]) => Object.fromEntries(all.map((each) => [each.id, each]))
const factsOf = ({ conversations = [], tasks = [], routines = [], schedules = [], home }: StandingCase['given']): AgentFacts<AgentRoutine> => ({
  conversations: byId(conversations.map((each) => Conversation.parse(each))), tasks: byId(tasks.map((each) => Task.parse(each))),
  routines: routines.map((each) => RoutineSummary.parse(each)), schedules: schedules.map((each) => ScheduledRun.parse(each)), unseen: {}, home: home ?? null
})

// The computer's own words for each, unread and what only it is told of, are agent-status.test.ts's.
it.each(STANDING_CASES.map((each) => [each.name, each] as const))('%s', (_name, { given, expected }) => {
  const facts = factsOf(given)
  const standing = agentStanding(CASE_AGENT, facts)
  const { about, asks, count, title, at, latest, state, target } = expected
  expect(standing).toMatchObject({ state, target, ...(about ? { about } : {}), ...(count !== undefined ? { count } : {}), ...(latest !== undefined ? { latest } : {}) })
  if (standing.state === 'awaiting' && asks) expect(standing.asked).toMatchObject({ asks, title })
  if (standing.state === 'running') expect(agentConversationNames(CASE_AGENT, facts)(standing.conversation)).toBe(title)
  if (standing.state === 'scheduled') expect({ at: standing.next.at, title: standing.next.kind === 'routine' ? standing.next.routine.title : null }).toEqual({ at, title })
})
