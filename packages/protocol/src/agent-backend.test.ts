import { describe, expect, it } from 'vitest'
import { backendChoice, backendChoices, freshBackends } from './agent-backend'

describe('agent backends', () => {
  it('offers auto and the descriptor\'s backends, only to an agent with several', () => {
    expect(backendChoices('antigravity')).toEqual(['auto', 'agy-cli', 'managed-acp'])
    expect(backendChoices('claude')).toEqual([])
    expect(freshBackends()).toEqual({ antigravity: 'auto' })
  })

  it('keeps an install from before on its legacy backend until the user picks', () => {
    expect(backendChoice({}, 'antigravity')).toBe('managed-acp')
    expect(backendChoice(null, 'antigravity')).toBe('managed-acp')
    expect(backendChoice({ agentBackends: { antigravity: 'agy-cli' } }, 'antigravity')).toBe('agy-cli')
    expect(backendChoice({ agentBackends: { antigravity: 'gone' } }, 'antigravity')).toBe('managed-acp')
    expect(backendChoice({ agentBackends: { antigravity: 'auto' } }, 'claude')).toBeNull()
  })

  it('takes a dynamic-backend agent\'s choices from the installed connectors', () => {
    const installed = [{ id: 'alpha' }, { id: 'beta' }]
    expect(backendChoices('connector')).toEqual([])
    expect(backendChoices('connector', installed)).toEqual(['auto', 'alpha', 'beta'])
    expect(backendChoice({}, 'connector', installed)).toBe('auto')
    expect(backendChoice({ agentBackends: { connector: 'beta' } }, 'connector', installed)).toBe('beta')
    expect(backendChoice({ agentBackends: { connector: 'gone' } }, 'connector', installed)).toBe('auto')
    // Without any manifest installed the connector has no choice at all.
    expect(backendChoice({ agentBackends: { connector: 'beta' } }, 'connector')).toBeNull()
    expect(freshBackends()).toEqual({ antigravity: 'auto' })
  })
})
