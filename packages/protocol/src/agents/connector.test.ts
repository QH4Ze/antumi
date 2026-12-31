import { describe, expect, it } from 'vitest'
import { agentSupportsReadOnly, agentSupportsSquadPlanning } from '../squad'
import { startModes } from '../unattended-permission'
import { agentDescriptor, agentModeText } from './index'

describe('the kind every connected agent runs as', () => {
  it('is trusted with nothing it cannot be held to', () => {
    expect(agentDescriptor('connector').capabilities).toMatchObject({ bypass: false, unattended: false })
    expect(agentSupportsReadOnly('connector')).toBe(false)
    expect(agentSupportsSquadPlanning('connector')).toBe(false)
    expect(startModes('connector', undefined, 'any')).toEqual(['ask'])
  })

  it('names the modes some of them have without offering them', () => {
    expect(agentModeText('connector', 'plan')?.label).toBe('规划')
    expect(agentModeText('connector', 'auto', 'en')?.label).toBe('Auto')
    expect(Object.keys(agentDescriptor('connector').modes)).toEqual(['ask'])
    expect(agentModeText('connector', 'bypass')).toBeUndefined()
  })
})
