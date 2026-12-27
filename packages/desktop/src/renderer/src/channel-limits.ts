import { CHANNEL_LIMITS } from '@antumi/protocol'
import type { MessageKey } from './i18n'

// A channel's limits as its form shows them (docs/CHANNELS.md): the text of each one's box, by the
// name ChannelFields refuses it under. What each takes comes from the protocol, with the schema's own.
export const CHANNEL_LIMIT_LABELS = {
  dailyPerUser: 'AgentChannels.dailyPerUser',
  dailyTotal: 'AgentChannels.dailyTotal',
  maxConcurrent: 'AgentChannels.maxConcurrent',
  turnTimeoutSec: 'AgentChannels.turnTimeout'
} as const satisfies Record<keyof typeof CHANNEL_LIMITS, MessageKey>
export type ChannelLimit = keyof typeof CHANNEL_LIMIT_LABELS

// The limit the first of a refused save's problems is about, where it is one. Whatever is wrong with
// the number, the message gives the whole range, so no more of the problem is needed than its name.
export function refusedLimit(path: readonly PropertyKey[]): ChannelLimit | undefined {
  const name = path.length === 1 ? path[0] : undefined
  return isChannelLimit(name) ? name : undefined
}

function isChannelLimit(name: PropertyKey | undefined): name is ChannelLimit {
  return typeof name === 'string' && Object.hasOwn(CHANNEL_LIMIT_LABELS, name)
}
