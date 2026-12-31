import { afterEach, describe, expect, it } from 'vitest'
import { agentName, connectorFor, setConnectors } from './labels'

const alpha = { id: 'alpha', label: 'Alpha', found: true }
const beta = { id: 'beta', label: 'Beta', found: true }

describe('the name of a connected agent', () => {
  afterEach(() => setConnectors([]))

  it('is the one the conversation ran on, however many are installed', () => {
    setConnectors([alpha, beta])
    expect(agentName('connector', 'beta')).toBe('Beta')
    expect(agentName('connector', 'alpha')).toBe('Alpha')
  })

  it('is never that of another left installed once its own was removed', () => {
    setConnectors([beta])
    expect(connectorFor('connector', 'alpha')).toBeNull()
    expect(agentName('connector', 'alpha')).not.toBe('Beta')
  })

  it('is the only one installed where no backend says which', () => {
    setConnectors([beta])
    expect(agentName('connector')).toBe('Beta')
    setConnectors([alpha, beta])
    expect(connectorFor('connector')).toBeNull()
  })

  it('leaves the other agents their own', () => {
    setConnectors([beta])
    expect(agentName('codex', 'beta')).toBe('Codex')
  })
})
