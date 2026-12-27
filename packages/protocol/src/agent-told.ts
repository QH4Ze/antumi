// What the provider session of a saved agent's home conversation was told of its agent, kept so
// that the message after an edit says it (agentUpdateMessage) however long after, and once.

// An agent as its session hears of it: print stands for its name, its instructions and whether it
// only coordinates, which is also kept in the clear, to tell one that stopped.
export type AgentVersion = { print: string; coordinates: boolean }

// opened: the version its session was started with, in the instructions the session keeps. told:
// the last one it was given, then or in a message since. lost: whether that message may be gone
// from its context, so what it knows is not known. This is apart from told: a session that lost a
// version may still remember it, though the agent has been put back to the one it was opened with.
export type AgentTold = { opened: AgentVersion; told: AgentVersion; lost: boolean }

export function openedWith(version: AgentVersion): AgentTold {
  return { opened: version, told: version, lost: false }
}

// Whether the session must be told of the agent as it is now.
export function agentOutdated(known: AgentTold, now: AgentVersion): boolean {
  return known.lost || known.told.print !== now.print
}

export function agentTold(known: AgentTold, now: AgentVersion): AgentTold {
  return { ...known, told: now, lost: false }
}

// Its context was cut (compacted, or taken back to an earlier message): what it was told in a
// message may be gone, while the instructions it was opened with stay.
export function agentMaybeLost(known: AgentTold): AgentTold {
  return known.told.print === known.opened.print ? known : { ...known, lost: true }
}

// Whether the message also says how it works: that it only coordinates, or no longer does. Only
// where what the session last heard, or may have been left with, says otherwise.
export function tellsRole(known: AgentTold, now: AgentVersion): boolean {
  if (known.told.coordinates !== now.coordinates) return true
  return known.lost && (now.coordinates || known.opened.coordinates)
}
