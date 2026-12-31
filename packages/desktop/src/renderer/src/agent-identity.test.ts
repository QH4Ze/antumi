import { describe, expect, it } from 'vitest'
import type { Environment } from '@antumi/protocol'
import { newAgentIdentity } from './agent-identity'
import { agentLabel } from './labels'

const environment = (active: string): Environment => ({
  checks: [{ tool: 'connector', status: 'ok', version: null, path: '/bin/agent', signedIn: null, runtime: { active, available: ['alpha', 'beta'] } }],
  connectors: [{ id: 'alpha', label: 'Alpha', found: true }, { id: 'beta', label: 'Beta', icon: 'data:image/png;base64,AA==', found: true }],
  searchPath: [], checkedAt: 0
})

describe('who new work would run on', () => {
  it('is the connector it would start, with its icon', () => {
    expect(newAgentIdentity('connector', environment('beta'))).toEqual({ label: 'Beta', icon: 'data:image/png;base64,AA==' })
    expect(newAgentIdentity('connector', environment('alpha'))).toEqual({ label: 'Alpha' })
  })

  it('is the kind itself where that one is gone, or nothing is known yet', () => {
    expect(newAgentIdentity('connector', environment('removed'))).toEqual({ label: agentLabel('connector') })
    expect(newAgentIdentity('connector', null)).toEqual({ label: agentLabel('connector') })
    expect(newAgentIdentity('codex', environment('alpha'))).toEqual({ label: agentLabel('codex') })
  })
})
