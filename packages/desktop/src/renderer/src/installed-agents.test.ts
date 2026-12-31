import { describe, expect, it } from 'vitest'
import { AGENT_KINDS, createRpcClient, RpcRequest, type Environment, type EnvironmentCheck, type RpcConnection } from '@antumi/protocol'
import { agentsInOrder, detectedAgents, installedAgents, otherInstalledAgent, reorderAgents, startDisabledAgentsMirror } from './installed-agents'
import { TEST_HOST, testCore } from './test-host'
import { useHostPreferences } from './host-preferences'

const check = (tool: EnvironmentCheck['tool'], status: EnvironmentCheck['status']): EnvironmentCheck => ({ tool, status, version: null, path: null, signedIn: null })
const environment = (...checks: EnvironmentCheck[]): Environment => ({ checks, searchPath: [], checkedAt: 0 })

// Those Antumi knows by itself: one the user connects is there only once it is added.
const KNOWN = AGENT_KINDS.filter((kind) => kind !== 'connector')

describe('installedAgents', () => {
  it('offers every agent until core has looked', () => {
    expect(installedAgents(null)).toEqual(KNOWN)
  })

  it('offers what core found, a shim it could not ask included', () => {
    expect(installedAgents(environment(check('git', 'ok'), check('claude', 'ok'), check('codex', 'missing')))).toEqual(['claude'])
    expect(installedAgents(environment(check('claude', 'missing'), check('codex', 'unknown')))).toEqual(['codex'])
  })

  it('offers every agent when none is found, so there is something to install', () => {
    expect(installedAgents(environment(check('git', 'ok'), check('claude', 'missing'), check('codex', 'missing')))).toEqual(KNOWN)
  })

  it('leaves out the agents the user turned off', () => {
    const both = environment(check('claude', 'ok'), check('codex', 'ok'))
    expect(installedAgents(both, ['claude'])).toEqual(['codex'])
    expect(installedAgents(null, ['codex'])).toEqual(KNOWN.filter((kind) => kind !== 'codex'))
  })

  it('keeps the agents found when every one is off, so there is always a choice', () => {
    expect(installedAgents(environment(check('claude', 'ok'), check('codex', 'missing')), ['claude'])).toEqual(['claude'])
  })
})

describe('agentsInOrder', () => {
  it('puts the agents the user moved first, then the rest in Antumi’s own order', () => {
    expect(agentsInOrder(['claude', 'codex', 'gemini'], ['codex'])).toEqual(['codex', 'claude', 'gemini'])
    expect(agentsInOrder(['claude', 'codex'], ['gemini', 'codex'])).toEqual(['codex', 'claude'])
  })

  it('orders what is installed by the saved order too', () => {
    const both = environment(check('claude', 'ok'), check('codex', 'ok'))
    expect(installedAgents(both, [], ['codex', 'claude'])).toEqual(['codex', 'claude'])
  })
})

describe('reorderAgents', () => {
  it('keeps every agent the new order leaves out where it was', () => {
    useHostPreferences.of(TEST_HOST).setState({ agentOrder: [] })
    reorderAgents(TEST_HOST, ['codex', 'claude'])
    expect(useHostPreferences.of(TEST_HOST).getState().agentOrder.slice(0, 2)).toEqual(['codex', 'claude'])
    expect(new Set(useHostPreferences.of(TEST_HOST).getState().agentOrder)).toEqual(new Set(AGENT_KINDS))
    useHostPreferences.of(TEST_HOST).setState({ agentOrder: [] })
  })
})

describe('detectedAgents', () => {
  it('lists what core found whether or not it is turned off', () => {
    expect(detectedAgents(environment(check('claude', 'ok'), check('codex', 'unknown')))).toEqual(['claude', 'codex'])
  })
})

describe('otherInstalledAgent', () => {
  it('names another agent that is here, or none', () => {
    expect(otherInstalledAgent('claude', ['claude', 'codex'])).toBe('codex')
    expect(otherInstalledAgent('claude', ['claude'])).toBeNull()
    expect(otherInstalledAgent('codex', ['claude'])).toBe('claude')
  })
})

describe('startDisabledAgentsMirror', () => {
  it('tells core the agents turned off once it keeps the list, and again on each change', async () => {
    const sent: Array<ReturnType<typeof RpcRequest.parse>> = []
    const client = createRpcClient((frame) => sent.push(RpcRequest.parse(JSON.parse(frame))))
    const rpc: RpcConnection = { ...client, features: [], close() {}, closed: new Promise(() => {}) }
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: ['codex'] })
    testCore.setState({ rpc, chatSettings: null })
    startDisabledAgentsMirror(TEST_HOST)
    // An older core keeps no such list.
    testCore.setState({ chatSettings: { promptSuggestions: true } })
    expect(sent).toEqual([])
    testCore.setState({ chatSettings: { promptSuggestions: true, disabledAgents: [] } })
    expect(sent.map((frame) => frame.params)).toEqual([{ disabledAgents: ['codex'] }])
    testCore.setState({ chatSettings: { promptSuggestions: true, disabledAgents: [] } })
    expect(sent).toHaveLength(1)
    rpc.receive(JSON.stringify({ jsonrpc: '2.0', id: sent[0]?.id, result: { promptSuggestions: true, disabledAgents: ['codex'] } }))
    await expect.poll(() => testCore.getState().chatSettings?.disabledAgents).toEqual(['codex'])
    useHostPreferences.of(TEST_HOST).setState({ disabledAgents: [] })
    expect(sent.map((frame) => frame.params)).toEqual([{ disabledAgents: ['codex'] }, { disabledAgents: [] }])
  })
})
