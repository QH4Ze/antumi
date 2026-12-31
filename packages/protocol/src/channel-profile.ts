import { agentDescriptor } from './agents'
import type { AgentKind } from './agent'
import type { ChannelFields } from './channel'

export type ChannelProfileBlocker = 'agent-no-lockdown' | 'agent-unattended-unsupported'

type Answering = { agent: AgentKind; capability?: 'readOnly' | 'develop' }

// Whether an agent may answer from a connection on the agent kind it runs on, asked when the agent
// or the connection is saved and as a thread starts. open: what the user chose for that connection
// (ChannelFields.open). One open runs as a routine's run of the agent does (routineProfileRun), so
// it needs what that needs: an agent kind that works with nobody watching; one that only reads is
// told so, whatever its kind. One kept locked down needs a kind that can be.
export function checkChannelProfile(profile: Answering, open: boolean): ChannelProfileBlocker | null {
  const { capabilities } = agentDescriptor(profile.agent)
  if (!open) return capabilities.lockdown ? null : 'agent-no-lockdown'
  return capabilities.unattended ? null : 'agent-unattended-unsupported'
}

type Askers = { allowedUsers?: readonly string[]; allowedPlaces?: readonly string[]; allowGroupMembers?: boolean }

// Whether everyone in some group chat may ask: with no group listed the switch lets nobody in.
export function groupsMayAsk(channel: Askers): boolean {
  return channel.allowGroupMembers === true && Boolean(channel.allowedPlaces?.length)
}

// Whether anyone but the owner may ask.
export function othersMayAsk(channel: Askers): boolean {
  return Boolean(channel.allowedUsers?.length) || groupsMayAsk(channel)
}

// The ways a connection's conversations may run, as it is set: everyone else's (open) and, where it
// sets one, the owner's. With nobody else let in only the owner's counts, so an agent kind that
// cannot be locked down can still answer its owner alone.
export function channelOpenings(channel: Pick<ChannelFields, 'open' | 'ownerOpen'> & Askers): boolean[] {
  const others = channel.open === true
  if (channel.ownerOpen === undefined) return [others]
  return othersMayAsk(channel) ? [channel.ownerOpen, others] : [channel.ownerOpen]
}

// What keeps an agent from answering on the connections it has, each as it is set (the first
// that fails), or, with none yet, from answering on a chat platform either way: then the reason a
// locked one would give, as the one connections start as.
export function checkChannelConnections(profile: Answering, opens: readonly boolean[]): ChannelProfileBlocker | null {
  if (opens.length === 0) return checkChannelProfile(profile, true) && checkChannelProfile(profile, false)
  for (const open of opens) {
    const unfit = checkChannelProfile(profile, open)
    if (unfit) return unfit
  }
  return null
}
