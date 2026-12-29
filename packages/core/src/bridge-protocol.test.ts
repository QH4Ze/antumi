import { describe, expect, it } from 'vitest'
import { bridgeControl, bridgeUrl } from './bridge-protocol'

describe('the bridge\'s messages to a computer', () => {
  it('reads a grant only as the bridge sent it, and a withdrawal', () => {
    const grant = { type: 'grant', pass: 'p.s', exp: 1_800_000_000_000, nodes: [{ address: 'node.example:7830', name: 'tokyo' }, { address: '[2001:db8::1]' }] }
    expect(bridgeControl(JSON.stringify(grant))).toEqual(grant)
    expect(bridgeControl(JSON.stringify({ type: 'grant', nodes: [] }))).toEqual({ type: 'grant', nodes: [] })
    for (const bad of [
      { ...grant, nodes: undefined },
      { ...grant, nodes: [{ address: 'not an address' }] },
      { ...grant, nodes: [{ address: 'a.example', name: ' padded' }] },
      { ...grant, nodes: Array(9).fill({ address: 'a.example' }) },
      { ...grant, pass: 'p'.repeat(1025) },
      { ...grant, pass: 7 },
      { ...grant, exp: 1.5 }
    ]) expect(bridgeControl(JSON.stringify(bad))).toBeNull()
  })

  it('uses wss for explicit secure schemes and port 443', () => {
    expect(bridgeUrl('bridge.example:443')).toBe('wss://bridge.example:443')
    expect(bridgeUrl('wss://bridge.example:8443/')).toBe('wss://bridge.example:8443')
    expect(bridgeUrl('https://bridge.example/')).toBe('wss://bridge.example')
    expect(bridgeUrl('bridge.example')).toBe('ws://bridge.example:7830')
  })
})
