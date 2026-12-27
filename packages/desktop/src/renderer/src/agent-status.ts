import { useMemo } from 'react'
import {
  agentConversationNames, agentStanding, agentWaiting as waitingOf, type AgentFacts as Facts, type AgentProfile, type AgentState, type AgentStatusTarget, type AgentWaiting as Waiting, type Conversation
} from '@antumi/protocol'
import { agentHome, useAgentHomeSupported } from './agent-home'
import { conversationState, timeAgo } from './conversation-state'
import { useCore } from './core-store'
import { t } from './i18n'
import { scheduleTime } from './schedules'
import { conversationActivity } from './work-activity'

// How a saved agent stands, in this app's words: protocol reads it (agent-standing.ts) from what the
// window already holds, for its card, its pinned row and its page.

export { agentUpcoming, agentWorking, type AgentState, type AgentStatusTarget, type AgentUpcoming } from '@antumi/protocol'
export type AgentFacts = Facts
// text: the line. unread: something of its finished unseen. latest: when anything of its last
// moved, null before anything has.
export type AgentStatus = { waiting?: number; state: AgentState; text: string; unread: boolean; latest: number | null; target: AgentStatusTarget | null }
// label: what the user is to do.
export type AgentWaiting = Waiting & { label: string }

const line = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')
const waitingLabel = ({ asks, count }: Waiting) => asks === 'review' ? t('AgentStatus.toReview', { count }) : t(asks === 'answer' ? 'AgentStatus.answer' : 'AgentStatus.confirm')

export function agentWaiting(profileId: string, facts: AgentFacts): AgentWaiting[] {
  return waitingOf(profileId, facts).map((each) => ({ ...each, label: waitingLabel(each) }))
}

// What it is doing there, in a few words; null where there is nothing to add to that it runs.
export function workingOn(profileId: string, facts: AgentFacts, conversation: Conversation): string | null {
  return conversationActivity(conversation, conversation.agent)?.detail || agentConversationNames(profileId, facts)(conversation)
}

export function agentStatus(profileId: string, facts: AgentFacts, now: number): AgentStatus {
  const standing = agentStanding(profileId, facts)
  const { state, unread, latest, target } = standing
  const said = (text: string): AgentStatus => ({ state, text, unread, latest, target, waiting: standing.state === 'awaiting' ? standing.count : undefined })
  switch (standing.state) {
    case 'awaiting': {
      const { about, asked, count } = standing
      return said(about === 'review' ? t('AgentStatus.toReview', { count }) : about === 'one' ? line(waitingLabel(asked), asked.title) : t('AgentStatus.waiting', { count }))
    }
    case 'running': {
      const { conversation, count } = standing
      return said(line(count > 1 ? t('AgentStatus.runningMany', { count }) : conversationState(conversation).label, workingOn(profileId, facts, conversation)))
    }
    case 'scheduled': {
      const { next } = standing
      const at = scheduleTime(next.at, now)
      return said(next.kind === 'wake' ? t('AgentStatus.wake', { at }) : next.routine.patrol ? t('AgentStatus.patrol', { at }) : t('AgentStatus.routine', { at, title: next.routine.title }))
    }
    case 'idle': return said(latest === null ? t('AgentStatus.unused') : t('AgentStatus.idle', { ago: timeAgo(latest, now) }))
  }
}

export function useAgentFacts(profile: AgentProfile | null): AgentFacts {
  const conversations = useCore((s) => s.conversations)
  const tasks = useCore((s) => s.tasks)
  const schedules = useCore((s) => s.schedules)
  const routines = useCore((s) => s.routines)
  const unseen = useCore((s) => s.unseen)
  const homes = useAgentHomeSupported()
  const home = homes && profile ? agentHome(profile, conversations)?.id ?? null : null
  return useMemo(() => ({ conversations, tasks, schedules, routines, unseen, home }), [conversations, tasks, schedules, routines, unseen, home])
}

// The same, live from this window's store.
export function useAgentStatus(profile: AgentProfile, now: number): AgentStatus {
  const facts = useAgentFacts(profile)
  return useMemo(() => agentStatus(profile.id, facts, now), [profile.id, facts, now])
}
