import { createHash } from 'node:crypto'
import { coordinates, type AgentProfile, type AgentVersion } from '@antumi/protocol'

// The agent as its session is told of it (AgentTold). Of how it works, whether it only coordinates
// and not the words that say so: those change with Antumi, which is no edit of the user's.
export function agentVersion(profile: AgentProfile): AgentVersion {
  const works = coordinates(profile)
  return { print: createHash('sha256').update(JSON.stringify([profile.name, profile.instructions.trim(), works])).digest('hex'), coordinates: works }
}
