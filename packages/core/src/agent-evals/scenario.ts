import type { Check } from './checks'

// A saved agent as a scenario casts it. Ids are fixed, so a tool's preset results can name them.
export type CastAgent = {
  id: string
  name: string
  description: string
  instructions: string
  capability: 'readOnly' | 'develop'
  coordinator?: boolean
  callable?: readonly string[]
}

// Where the agent under test sits, which decides what core tells it and which tools it is given.
// chat: the user's own conversation, no saved agent. home: a saved agent's home conversation.
// routine: a conversation of a routine's own. member: delegated to by the user's conversation.
export type Seat =
  | { at: 'chat' }
  | { at: 'home' | 'routine' | 'member'; agent: CastAgent }

// What reaches the agent, one turn each. Core words all but the user's.
export type Step =
  | { from: 'user'; text: string }
  | { from: 'routine'; title: string; text: string; lookOnly?: boolean }
  | { from: 'wake'; note: string }
  | { from: 'caller'; instruction: string }
  // team: a team hands its work back, rather than a delegated member.
  | { from: 'result'; callId: string; name: string; result: string; team?: boolean }

// What a tool answers: always this, or by the call's turn, the last for every one after.
// refused: the tool's error, as a refusal of core's reads.
export type Preset = string | { refused: string }
export type Presets = Readonly<Record<string, Preset | readonly Preset[]>>

export type Scenario = {
  name: string
  // The behaviour it belongs to, which the report sums up by.
  behaviour: string
  // What is expected, in a sentence, for the report.
  expects: string
  seat: Seat
  // Others there to be handed work, beside the seat's own agent.
  others?: readonly CastAgent[]
  files: Readonly<Record<string, string>>
  steps: readonly Step[]
  presets?: Presets
  checks: readonly Check[]
}
