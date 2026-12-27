import { numberOf, numberOrNull, recordOrNull, textOf, textOrNull } from '../link/json'
import type { JsonValue } from '../link/json'
import { agentStanding } from './agent-standing'
import { relativePath } from './conversation'
import type { Conversation } from './conversation'
import type { RoutineSummary } from './routines'
import type { Task } from './task'
import { requestText, waitsOnUser } from './conversation-rows'
import type { FaceChoice } from './agent-mascots'
import { say } from './words'

// The computer's saved agents (protocol's agent-profile.ts), the fields a phone shows, and the
// rules the Android app reads them by (handed-out.ts, agent-activity.ts): which are listed, which
// conversation is still one's home, and what one is doing now.

export interface AgentProfile {
  id: string
  name: string
  description: string
  agent: string
  model: string | null
  modelProvider: string | null
  // readOnly or develop
  capability: string
  // The mode it works in whoever calls it (permissions.mode), else its older delegationMode.
  mode: string | null
  // user, channels or both
  audience: string
  archived: boolean
  homeConversationId: string | null
  // The face the user rerolled for it; null for the one its id gives.
  avatar: FaceChoice | null
  updatedAt: number
}

// null for what is not a profile; a field a newer core changes falls back.
export function parseAgentProfile(value: JsonValue | undefined): AgentProfile | null {
  const record = recordOrNull(value)
  if (record === null) return null
  const id = textOrNull(record['id'])
  const name = textOrNull(record['name'])
  const agent = textOrNull(record['agent'])
  if (id === null || name === null || agent === null) return null
  const permissions = recordOrNull(record['permissions'])
  const avatar = recordOrNull(record['avatar'])
  const mascot = avatar === null ? null : textOrNull(avatar['mascot'])
  const color = avatar === null ? null : textOrNull(avatar['color'])
  return {
    id: id,
    name: name,
    description: textOf(record['description'], ''),
    agent: agent,
    model: textOrNull(record['model']),
    modelProvider: textOrNull(record['modelProvider']),
    capability: record['capability'] === 'develop' ? 'develop' : 'readOnly',
    mode: (permissions === null ? null : textOrNull(permissions['mode'])) ?? textOrNull(record['delegationMode']),
    audience: textOf(record['audience'], 'user'),
    archived: numberOrNull(record['archivedAt']) !== null,
    homeConversationId: textOrNull(record['homeConversationId']),
    avatar: mascot !== null && color !== null ? { mascot: mascot, color: color } : null,
    updatedAt: numberOf(record['updatedAt'], 0)
  }
}

// Each one read alone, so one a newer core describes differently drops by itself.
export function parseAgentProfiles(value: JsonValue | undefined): AgentProfile[] {
  const out: AgentProfile[] = []
  if (!Array.isArray(value)) return out
  for (const raw of value) {
    const profile = parseAgentProfile(raw)
    if (profile !== null) out.push(profile)
  }
  return out
}

// The saved agents a phone lists: the user's own, not archived; one that only answers on chat
// platforms has no conversation of the user's to go to. By name.
export function listedAgents(profiles: AgentProfile[]): AgentProfile[] {
  return profiles.filter((profile: AgentProfile) => !profile.archived && profile.audience !== 'channels')
    .sort((a: AgentProfile, b: AgentProfile) => a.name.localeCompare(b.name))
}

// The saved agent a conversation runs as, where the phone holds it: its face then stands where
// the agent's mark would, as useSavedFace does on Android; null shows the mark.
export function conversationProfile(conversation: Conversation, profiles: AgentProfile[] | null): AgentProfile | null {
  if (conversation.profileId === null || profiles === null) return null
  return profiles.find((each: AgentProfile) => each.id === conversation.profileId) ?? null
}

// Whether a conversation is that agent's home now, as protocol's isHome: put away by nobody, on
// the agent the saved one runs on now, reading or developing as it does now, and not reading its
// projects from a folder of its own.
export function isHome(conversation: Conversation, profile: AgentProfile): boolean {
  return profile.homeConversationId === conversation.id && !conversation.archived && !profile.archived && profile.audience !== 'channels' &&
    conversation.agent === profile.agent && conversation.workspaceReadOnly === (profile.capability !== 'develop') && !conversation.referencesOnly
}

// Its home conversation, where the phone has it and it is still its home; only the computer opens
// another.
export function homeOf(profile: AgentProfile, conversations: Map<string, Conversation>): Conversation | null {
  if (profile.homeConversationId === null) return null
  const home = conversations.get(profile.homeConversationId)
  return home !== undefined && isHome(home, profile) ? home : null
}

// What a saved agent is doing now, in a line, read from what the phone already holds, so the list
// costs no request per agent (model/agent-standing.ts).
export interface AgentActivity {
  // waiting, running, scheduled or idle
  status: string
  text: string
  // When anything of its last moved; null before anything has.
  at: number | null
}

function waitingWord(asks: string, count: number): string {
  if (asks === 'review') return say('agent_to_review', count)
  return asks === 'answer' ? say('asks_you') : say('needs_approval')
}

function joined(head: string, rest: string | null): string {
  return rest !== null && rest.length > 0 ? `${head} · ${rest}` : head
}

function workingText(conversation: Conversation, name: string | null, count: number): string {
  const delegating = !conversation.starting && conversation.turn !== 'running' && conversation.delegationOpen > 0
  const head = count > 1 ? say('agent_working_many', count) : delegating ? say('state_delegating') : say('state_working')
  return joined(head, conversation.doing ?? name)
}

function twoDigits(value: number): string {
  return value < 10 ? `0${value}` : `${value}`
}

// A time to come: today's by the clock alone, else tomorrow's or a date's.
function clockAhead(at: number, now: number): string {
  const date = new Date(at)
  const time = `${twoDigits(date.getHours())}:${twoDigits(date.getMinutes())}`
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return time
  return days === 1 ? say('tomorrow_at', time) : `${say('month_day', date.getMonth() + 1, date.getDate())}${time}`
}

// null when the phone holds nothing of its, which says nothing either way.
export function agentActivity(profile: AgentProfile, conversations: Map<string, Conversation>, tasks: Map<string, Task>, routines: RoutineSummary[],
  now: number): AgentActivity | null {
  const home = homeOf(profile, conversations)
  const standing = agentStanding(profile.id, { conversations: conversations.values(), tasks: tasks.values(), routines: routines, home: home === null ? null : home.id })
  const lead = standing.conversation
  if (standing.state === 'awaiting') {
    let text = waitingWord(standing.asks, standing.count)
    if (standing.about === 'several') text = say('agent_waiting_many', standing.count)
    else if (standing.about === 'one' && standing.title !== null) text = joined(text, relativePath(standing.title, lead === null ? [] : lead.projectPaths))
    return { status: 'waiting', text: text, at: standing.latest }
  }
  if (standing.state === 'running' && lead !== null) return { status: 'running', text: workingText(lead, standing.title, standing.count), at: standing.latest }
  const routine = standing.routine
  if (routine !== null) {
    const time = clockAhead(routine.nextRunAt ?? 0, now)
    return { status: 'scheduled', text: routine.patrol ? say('agent_patrol_at', time) : `${time} ${routine.title}`, at: standing.latest }
  }
  return standing.latest === null ? null : { status: 'idle', text: say('state_idle'), at: standing.latest }
}

// The same of its home conversation alone, for its row on the agent's page while it waits or works.
export function homeText(home: Conversation): string {
  if (!waitsOnUser(home)) return workingText(home, null, 1)
  const request = home.request
  const answers = request !== null && request.kind === 'question' && !request.requestId.startsWith('ask-user:proposal:')
  return joined(answers ? say('asks_you') : say('needs_approval'), requestText(home))
}

// The line under a saved agent's name: what it is doing, or with nothing of its on the phone, what
// it is for.
export function agentLine(profile: AgentProfile, activity: AgentActivity | null, agentName: string): string {
  if (activity !== null) return activity.text
  const description = profile.description.trim()
  return description.length > 0 ? description : agentName
}

// The mode it works in, by the desktop's names for a saved agent's modes; one a newer core added
// shows as it is.
export function agentModeName(mode: string): string {
  switch (mode) {
    case 'ask': return say('agent_mode_ask')
    case 'acceptEdits': return say('agent_mode_acceptedits')
    case 'auto': return say('agent_mode_auto')
    case 'plan': return say('agent_mode_plan')
    case 'readOnly': return say('agent_mode_readonly')
    case 'bypass': return say('agent_mode_bypass')
    default: return mode
  }
}
