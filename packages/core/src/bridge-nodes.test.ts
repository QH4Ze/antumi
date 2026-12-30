import { afterEach, describe, expect, it } from 'vitest'
import { generateKeyPair } from '@antumi/protocol/mobile'
import type { BridgeGrant, BridgeNodeState } from './bridge-nodes'
import { usableNodes } from './bridge-nodes'
import { BRIDGE_CLOSE, bridgeKeyId, bridgePhoneUrl, bridgesForPhones } from './bridge-protocol'
import { FakeBridge } from './fake-bridge'
import { until } from './fake-connection'
import { Gateway } from './gateway'
import { bridgePublicKey, newBridgeKey } from './mobile-bridge'

// A gateway's links to the nodes its home bridge grants.

describe('the nodes a bridge grants', () => {
  const stops: (() => unknown)[] = []
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop()
  })

  async function bridge(refuse?: Parameters<typeof FakeBridge.start>[0]) {
    const fake = await FakeBridge.start(refuse)
    stops.push(() => fake.stop())
    return fake
  }

  function computer() {
    const key = newBridgeKey()
    const config = { id: bridgeKeyId(bridgePublicKey(key)), secret: 'a'.repeat(43), key }
    const states: BridgeNodeState[][] = []
    const grants: (BridgeGrant | null)[] = []
    const gateway = new Gateway({
      port: 0, host: '127.0.0.1', staticKey: generateKeyPair(), coreUrl: 'ws://127.0.0.1:1/', computerName: 'Studio',
      onPairing: () => {}, onGrant: (grant) => grants.push(grant), onNodes: (nodes) => states.push(nodes)
    })
    stops.push(() => gateway.stop())
    return { config, gateway, states, grants }
  }

  const nodeStates = (states: BridgeNodeState[][]) => states.at(-1) ?? []
  const allConnected = (states: BridgeNodeState[][], count: number) =>
    until(() => (nodeStates(states).length === count && nodeStates(states).every((node) => node.state === 'connected') ? true : undefined))

  it('joins each node with its pass, renews in place, and follows a changed set', async () => {
    const home = await bridge()
    const [a, b, c] = [await bridge(), await bridge(), await bridge()]
    const { config, gateway, states, grants } = computer()
    gateway.setBridge({ address: home.address, ...config })
    await until(() => (home.online(config.id) ? true : undefined))
    const exp = Date.now() + 3_600_000
    home.send(config.id, { type: 'grant', pass: 'first.pass', exp, nodes: [{ address: a!.address, name: 'A' }, { address: b!.address }] })
    await allConnected(states, 2)
    expect(nodeStates(states)).toEqual([
      { address: a!.address, name: 'A', state: 'connected', error: null },
      { address: b!.address, state: 'connected', error: null }
    ])
    expect(grants.at(-1)).toMatchObject({ exp, nodes: [{ address: a!.address, name: 'A' }, { address: b!.address }] })
    // The same nodes: the pass is renewed on the open sockets, nothing reconnects.
    const reports = states.length
    home.send(config.id, { type: 'grant', pass: 'second.pass', exp: exp + 1, nodes: [{ address: a!.address, name: 'A' }, { address: b!.address }] })
    await until(() => a!.passes[1])
    expect(a!.passes).toEqual(['first.pass', 'second.pass'])
    expect(states.length).toBe(reports)
    // B dropped, C added.
    home.send(config.id, { type: 'grant', pass: 'second.pass', exp: exp + 2, nodes: [{ address: a!.address, name: 'A' }, { address: c!.address }] })
    await until(() => (c!.online(config.id) && !b!.online(config.id) ? true : undefined))
    expect(a!.online(config.id)).toBe(true)
    await allConnected(states, 2)
    expect(nodeStates(states).map((node) => node.address)).toEqual([a!.address, c!.address])
    // Withdrawn: every node link stops.
    home.send(config.id, { type: 'grant', nodes: [] })
    await until(() => (nodeStates(states).length === 0 && !a!.online(config.id) ? true : undefined))
    expect(grants.at(-1)).toBeNull()
  })

  it('drops the nodes when the grant runs out, with no word from the bridge', async () => {
    const home = await bridge()
    const node = await bridge()
    const { config, gateway, states } = computer()
    gateway.setBridge({ address: home.address, ...config })
    gateway.setGrant({ pass: 'a.pass', exp: Date.now() + 1_000, nodes: [{ address: node.address }] })
    await allConnected(states, 1)
    await until(() => (nodeStates(states).length === 0 ? true : undefined), 3_000)
    await until(() => (node.online(config.id) ? undefined : true))
  })

  it('uses no node while switched off, or without a home bridge', async () => {
    const home = await bridge()
    const node = await bridge()
    const { config, gateway, states } = computer()
    gateway.setNodesEnabled(false)
    gateway.setBridge({ address: home.address, ...config })
    gateway.setGrant({ pass: 'a.pass', exp: Date.now() + 3_600_000, nodes: [{ address: node.address }] })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(node.online(config.id)).toBe(false)
    expect(states).toEqual([])
    gateway.setNodesEnabled(true)
    await allConnected(states, 1)
    gateway.setNodesEnabled(false)
    await until(() => (nodeStates(states).length === 0 && !node.online(config.id) ? true : undefined))
    gateway.setNodesEnabled(true)
    await allConnected(states, 1)
    gateway.setBridge(null)
    await until(() => (nodeStates(states).length === 0 && !node.online(config.id) ? true : undefined))
  })

  it('keeps a node while the home bridge is down, and restarts one that wanted a new pass', async () => {
    const home = await bridge()
    const node = await bridge((pass) => (pass === 'garbled.pass' ? BRIDGE_CLOSE.passInvalid : undefined))
    const { config, gateway, states } = computer()
    gateway.setBridge({ address: home.address, ...config })
    await until(() => (home.online(config.id) ? true : undefined))
    home.send(config.id, { type: 'grant', pass: 'garbled.pass', exp: Date.now() + 3_600_000, nodes: [{ address: node.address }] })
    expect(await until(() => nodeStates(states).find((each) => each.state === 'failed'))).toMatchObject({ error: 'pass-invalid' })
    home.send(config.id, { type: 'grant', pass: 'a.pass', exp: Date.now() + 3_600_000, nodes: [{ address: node.address }] })
    await allConnected(states, 1)
    await home.stop()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(node.online(config.id)).toBe(true)
    expect(nodeStates(states)).toMatchObject([{ state: 'connected' }])
  })

  it('takes the first 3 nodes that are not the home bridge, only before they run out', () => {
    const nodes = ['a:1', 'home:7830', 'b:1', 'a:1', 'c:1', 'd:1'].map((address) => ({ address }))
    expect(usableNodes({ pass: 'p', exp: 2, nodes }, 'home', 1).map((node) => node.address)).toEqual(['a:1', 'b:1', 'c:1'])
    expect(usableNodes({ pass: 'p', exp: 1, nodes }, 'home', 1)).toEqual([])
    expect(usableNodes(null, 'home', 1)).toEqual([])
    expect(bridgePhoneUrl('a:1', 'x')).toBe('ws://a:1/v1/phone/x')
    expect(bridgesForPhones('home', ['a', 'b', 'c', 'd'])).toEqual(['a', 'b', 'c', 'home'])
    expect(bridgesForPhones('home', [])).toEqual(['home'])
  })

  it('takes no node nearer this computer than the home bridge, nor one that cannot be dialled', () => {
    const used = (home: string, addresses: string[]) =>
      addresses.filter((address) => usableNodes({ pass: 'p', exp: 2, nodes: [{ address }] }, home, 1).length)
    const self = ['127.0.0.1:7830', '169.254.169.254:80', 'localhost:7830', 'localhost.', '[::1]:7830', '2130706433:80']
    const network = ['10.0.0.5:7830', '192.168.1.3', '100.64.0.1:7830', '[fd00::1]:7830']
    const internet = ['node.example.com:443', '8.8.8.8:7830']
    const all = [...self, ...network, ...internet]
    for (const home of ['home.example.com', '1.1.1.1:443']) expect(used(home, all), home).toEqual(internet)
    expect(used('192.168.1.2:7830', all)).toEqual([...network, ...internet])
    expect(used('127.0.0.1:7000', all)).toEqual(all)
    expect(used('127.0.0.1:7000', ['node.example.com:99999'])).toEqual([])
  })
})
