import { agentConversationNames, agentStanding, conversationStanding, isProposalRequest, openRequestOf, type AgentFacts, type AgentProfile, type AgentRoutine, type AgentState, type AgentWaiting, type Conversation, type Task } from '@antumi/protocol'
import { homeOf } from './handed-out'
import { t } from './i18n'
import { relativePath } from './labels'
import { requestText, waitsOnUser } from './waiting-items'

// What a saved agent is doing now, in the phone's words. protocol reads it (agent-standing.ts), as
// on the computer, from what the phone already holds, so the agent list costs no request per agent.
// A phone is told of no bookings but the routines', so a wake-up to come goes unsaid.

export type PhoneFacts = { conversations: Readonly<Record<string, Conversation>>; tasks: Readonly<Record<string, Task>>; routines: readonly AgentRoutine[] | null }
// at: when anything of its last moved.
export type AgentActivity = { state: AgentState; text: string; at: number | null }

const NONE: readonly never[] = []
const line = (...parts: (string | null)[]) => parts.filter(Boolean).join(' · ')

function waitingWord({ asks, count }: AgentWaiting): string {
  return asks === 'review' ? t('agentToReview', { count }) : t(asks === 'answer' ? 'asksYou' : 'needsApproval')
}

function workingText(conversation: Conversation, name: string | null, count = 1): string {
  const head = count > 1 ? t('agentWorkingMany', { count }) : t(conversationStanding(conversation) === 'delegating' ? 'stateDelegating' : 'stateWorking')
  return line(head, conversation.chat?.doing?.title ?? name)
}

const pad = (value: number) => String(value).padStart(2, '0')
function clockAt(at: number, now: number): string {
  const date = new Date(at)
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000)
  return days === 0 ? time : days === 1 ? t('tomorrowAt', { time }) : `${t('monthDay', { month: date.getMonth() + 1, day: date.getDate() })}${time}`
}

// null where the phone holds nothing of its, which says nothing either way.
export function agentActivity(profile: AgentProfile, { conversations, tasks, routines }: PhoneFacts, now = Date.now()): AgentActivity | null {
  const facts: AgentFacts<AgentRoutine> = { conversations, tasks, routines: routines ?? NONE, schedules: NONE, unseen: {}, home: homeOf(profile, conversations)?.id ?? null }
  const standing = agentStanding(profile.id, facts)
  const said = (text: string): AgentActivity => ({ state: standing.state, text, at: standing.latest })
  switch (standing.state) {
    case 'awaiting': {
      const { about, asked, count } = standing
      if (about === 'several') return said(t('agentWaitingMany', { count }))
      const roots = asked.target.kind === 'conversation' ? conversations[asked.target.id]?.projectPaths ?? NONE : NONE
      return said(about === 'review' ? t('agentToReview', { count }) : line(waitingWord(asked), asked.title && relativePath(asked.title, roots)))
    }
    case 'running': return said(workingText(standing.conversation, agentConversationNames(profile.id, facts)(standing.conversation), standing.count))
    case 'scheduled': {
      const { next } = standing
      const time = clockAt(next.at, now)
      return said(next.kind === 'wake' ? time : next.routine.patrol ? t('agentPatrolAt', { time }) : `${time} ${next.routine.title}`)
    }
    case 'idle': return standing.latest === null ? null : said(t('stateIdle'))
  }
}

// The same of its home conversation alone, for its row on the agent's page while it waits or works.
export function homeText(home: Conversation): string {
  if (!waitsOnUser(home)) return workingText(home, null)
  const request = openRequestOf(home)
  return line(t(request?.kind === 'question' && !isProposalRequest(request.requestId) ? 'asksYou' : 'needsApproval'), requestText(home))
}
