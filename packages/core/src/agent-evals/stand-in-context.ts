import { z } from 'zod'
import { AgentCall, Conversation, ConversationMemory, DelegationTarget } from '@antumi/protocol'

const Preset = z.union([z.string(), z.object({ refused: z.string() })])

// What the stand-in is told of the conversation it serves, as core would answer for it.
export const StandInContext = z.object({
  conversation: Conversation,
  mayAskUser: z.boolean(),
  mayWake: z.boolean(),
  memory: ConversationMemory.nullable(),
  targets: z.array(DelegationTarget),
  // Delegations already made, where a scenario goes on from some.
  calls: z.array(AgentCall),
  previews: z.string(),
  // By tool, one answer a call; the last goes on being given.
  presets: z.record(z.string(), z.array(Preset))
})
export type StandInContext = z.infer<typeof StandInContext>

// One line of what the stand-in keeps: the tools it listed, or a call.
export const StandInRecord = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('listed'), tools: z.array(z.string()) }),
  z.object({ kind: z.literal('call'), at: z.number(), tool: z.string(), args: z.record(z.string(), z.unknown()), accepted: z.boolean(), answer: z.string() })
])
export type StandInRecord = z.infer<typeof StandInRecord>
