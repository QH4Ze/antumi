import { describe, expect, it } from 'vitest'
import { AgentProfile, Conversation, Task, type AgentRoutine } from '@antumi/protocol'
import { CASE_AGENT, CASE_NOW, STANDING_CASES } from '../../protocol/src/agent-standing.cases'
import { agentActivity, homeText, type PhoneFacts } from './agent-activity'
import { fill, strings } from './i18n'

const profile = AgentProfile.parse({ id: CASE_AGENT, name: 'Releaser', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const byId = <T extends { id: string }>(all: readonly T[]) => Object.fromEntries(all.map((each) => [each.id, each]))
const facts = (conversations: unknown[] = [], tasks: unknown[] = [], routines: AgentRoutine[] = []): PhoneFacts => ({
  conversations: byId(conversations.map((each) => Conversation.parse(each))), tasks: byId(tasks.map((each) => Task.parse(each))), routines
})
const chat = (changes: Record<string, unknown> = {}) => Conversation.parse({
  id: crypto.randomUUID(), title: 'Chat', titleLocked: false, agent: 'claude', workspacePath: '/work/app', projectPaths: ['/work/app'], managedWorkspace: false,
  sessionId: 's1', chat: { turn: 'idle' }, createdAt: 1, updatedAt: 1, profile, ...changes
})
const routine = (changes: Partial<AgentRoutine> = {}): AgentRoutine => ({ id: 'r', title: 'Morning report', enabled: true, nextRunAt: CASE_NOW + 3_600_000, profileId: CASE_AGENT, ...changes })

// Which of its doings the line is about is protocol's, held to by the same cases; here only that
// the phone says each as it is read. A wake-up to come is not told to phones.
describe('what a saved agent is doing, in the phone’s words', () => {
  it.each(STANDING_CASES.filter(({ given }) => !given.schedules && !given.home && !given.routines).map((each) => [each.name, each] as const))('%s', (_name, { given, expected }) => {
    const activity = agentActivity(profile, facts(given.conversations, given.tasks), CASE_NOW)
    if (expected.state === 'idle') return expect(activity).toEqual(expected.latest == null ? null : { state: 'idle', text: strings.stateIdle, at: expected.latest })
    const count = expected.count ?? 0
    const head = expected.about === 'review' ? fill(strings.agentToReview, { count }) : expected.about === 'several' ? fill(strings.agentWaitingMany, { count })
      : expected.state === 'running' ? null : strings[expected.asks === 'answer' ? 'asksYou' : 'needsApproval']
    expect(activity?.state).toBe(expected.state)
    if (head) expect(activity?.text).toBe([head, expected.about === 'one' ? expected.title : null].filter(Boolean).join(' · '))
    else expect(activity?.text.endsWith(` · ${expected.title}`)).toBe(true)
  })

  it('names what it does over the conversation, its delegated work, and how many places it works in', () => {
    const doing = chat({ chat: { turn: 'running', doing: { tool: null, title: 'Reviewing #312' } } })
    expect(agentActivity(profile, facts([doing]))?.text).toBe(`${strings.stateWorking} · Reviewing #312`)
    expect(agentActivity(profile, facts([chat({ delegation: { open: 1, awaiting: 0, writing: false } })]))?.text).toBe(`${strings.stateDelegating} · Chat`)
    expect(agentActivity(profile, facts([doing, chat({ chat: { turn: 'running' } })]))?.text).toBe(`${fill(strings.agentWorkingMany, { count: 2 })} · Reviewing #312`)
  })

  it('shows what is asked from the project’s folder', () => {
    const request = { requestId: 'r1', kind: 'approval', tool: 'Write', title: '/work/app/src/a.ts', decisions: ['allow', 'deny'], open: 1 }
    expect(agentActivity(profile, facts([chat({ chat: { turn: 'awaiting', request } })]))?.text).toBe(`${strings.needsApproval} · src/a.ts`)
  })

  it('says when its next routine or patrol runs, with nothing else on its hands', () => {
    expect(agentActivity(profile, facts([], [], [routine()]), CASE_NOW)).toMatchObject({ state: 'scheduled', text: '10:00 Morning report' })
    expect(agentActivity(profile, facts([], [], [routine({ patrol: true, nextRunAt: CASE_NOW + 25 * 3_600_000 })]), CASE_NOW)?.text)
      .toBe(fill(strings.agentPatrolAt, { time: fill(strings.tomorrowAt, { time: '10:00' }) }))
    expect(agentActivity(profile, { ...facts(), routines: null }, CASE_NOW)).toBeNull()
  })

  it('says of its home what it asks, or what it is at', () => {
    const left = (requestId: string) => chat({ sessionId: null, chat: null, userQuestion: { kind: 'question', requestId, tool: null, title: 'Which branch?', decisions: [], open: 1, async: true } })
    expect(homeText(left('ask-user:1'))).toBe(`${strings.asksYou} · Which branch?`)
    expect(homeText(left('ask-user:proposal:1'))).toBe(`${strings.needsApproval} · Which branch?`)
    expect(homeText(chat({ chat: { turn: 'running' } }))).toBe(strings.stateWorking)
  })
})
