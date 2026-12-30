import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket, WebSocketServer } from 'ws'
import { BridgeAdmission, type BridgeRecord, type BridgeState } from './bridge-admission'
import { BridgeLink, type BridgeLinkState } from './bridge-link'
import { BRIDGE_CLOSE, BRIDGE_VERSION_HEADER, bridgeKeyId, bridgePhoneUrl, type BridgeControl } from './bridge-protocol'
import { BridgeServer } from './bridge-server'
import { FakeBridge } from './fake-bridge'
import { bridgeIdentity, bridgeInvitation } from './fake-bridge-computer'
import { until } from './fake-connection'
import { bridgePublicKey, newBridgeKey } from './mobile-bridge'

const LEGACY_ID = 'AAAAAAAAAAAAAAAAAAAAAA'
const SECRET = 'a'.repeat(43)
const SECRET_HASH = createHash('sha256').update(SECRET).digest('base64')

function identity(id?: string) {
  const key = newBridgeKey()
  return { id: id ?? bridgeKeyId(bridgePublicKey(key)), secret: SECRET, key }
}

describe('the link to the bridge', () => {
  const stops: (() => unknown)[] = []
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop()
  })

  async function bridge(state: Partial<BridgeState> & { now?: () => number; records?: Record<string, BridgeRecord> } = {}, port = 0) {
    const admission = new BridgeAdmission(state)
    const server = new BridgeServer({ port, host: '127.0.0.1', admission, now: state.now })
    const bound = await server.start()
    let stopped = false
    stops.push(() => (stopped ? undefined : server.stop()))
    return { address: `127.0.0.1:${bound}`, port: bound, admission, server, stop: () => { stopped = true; return server.stop() } }
  }

  // A computer whose gateway answers each phone message with the same message.
  function link(address: string, who: { id: string; secret: string; key: string }, token?: string, pass?: string, code?: string) {
    const states: BridgeLinkState[] = []
    const grants: Extract<BridgeControl, { type: 'grant' }>[] = []
    const link = new BridgeLink({
      address, ...who, ...(token ? { token } : {}), ...(pass ? { pass } : {}), ...(code ? { code } : {}),
      onSocket: (socket) => socket.on('message', (data, binary) => socket.send(data, { binary })),
      onState: (state) => states.push(state),
      onGrant: (grant) => grants.push(grant)
    })
    link.start()
    stops.push(() => link.stop())
    return { link, states, grants }
  }

  const connected = (states: BridgeLinkState[]) => until(() => states.find((state) => state.state === 'connected'))
  const failed = (states: BridgeLinkState[]) => until(() => states.find((state) => state.state === 'failed'))

  function phone(url: string) {
    const socket = new WebSocket(url)
    const received: string[] = []
    socket.on('error', () => {})
    socket.on('message', (data, binary) => received.push(`${binary ? 'bin' : 'text'}:${data.toString()}`))
    stops.push(() => socket.close())
    return { socket, received }
  }

  // A link the bridge refused for good tries no more: nothing follows the failure.
  async function staysDown(states: BridgeLinkState[], link: BridgeLink) {
    const seen = states.length
    await new Promise((resolve) => setTimeout(resolve, 1_300))
    expect(states.length).toBe(seen)
    expect(link.halted).toBe(true)
  }

  it('signs in to a version 2 bridge and carries a phone both ways, messages sent early included', async () => {
    const { address } = await bridge()
    const who = identity()
    const { states } = link(address, who)
    expect(await connected(states)).toMatchObject({ state: 'connected', error: null })
    const { socket, received } = phone(bridgePhoneUrl(address, who.id))
    socket.on('open', () => {
      socket.send('opening')
      socket.send(Buffer.from('handshake'))
    })
    await until(() => (received.length === 2 ? true : undefined))
    expect(received).toEqual(['text:opening', 'bin:handshake'])
  })

  it('spends its invitation once, comes back by its key alone, and the invitation lets no one else in', async () => {
    const issuer = bridgeIdentity()
    const { address } = await bridge({ config: { mode: 'token', issuers: [{ key: issuer.key, invites: true }] } })
    const token = bridgeInvitation(issuer, 'studio')
    const who = identity()
    const first = link(address, who, token)
    expect(await connected(first.states)).toMatchObject({ label: 'studio', used: { token } })
    first.link.stop()
    const again = link(address, who)
    const ready = await connected(again.states)
    expect(ready).toMatchObject({ label: 'studio' })
    expect(ready.used).toBeUndefined()
    const other = link(address, identity(), token)
    expect((await failed(other.states)).error).toBe('token-invalid')
    await staysDown(other.states, other.link)
  })

  it('stops trying when the bridge wants an invitation, or refuses the one given', async () => {
    let now = Date.now()
    const issuer = bridgeIdentity()
    const { address } = await bridge({ config: { mode: 'token', issuers: [{ key: issuer.key, invites: true }] }, now: () => now })
    const none = link(address, identity())
    expect((await failed(none.states)).error).toBe('token-required')
    const late = bridgeInvitation(issuer, 'late', { now, days: 1 })
    now += 2 * 86_400_000
    const expired = link(address, identity(), late)
    expect((await failed(expired.states)).error).toBe('token-expired')
    await staysDown(none.states, none.link)
    await staysDown(expired.states, expired.link)
  })

  it('joins with the bridge\'s code, says it is used, and stops for good without one or with a wrong one', async () => {
    const { address, admission } = await bridge({ config: { mode: 'token' } })
    const code = admission.generateCode()
    admission.setMode('code')
    const none = link(address, identity())
    expect((await failed(none.states)).error).toBe('code-required')
    const wrong = link(address, identity(), undefined, undefined, 'Wrong_code-0123456789')
    expect((await failed(wrong.states)).error).toBe('code-invalid')
    const who = identity()
    const first = link(address, who, undefined, undefined, code)
    expect(await connected(first.states)).toMatchObject({ state: 'connected', used: { code } })
    expect(admission.state().records[who.id]).toMatchObject({ source: 'code' })
    await staysDown(none.states, none.link)
    await staysDown(wrong.states, wrong.link)
  })

  it('proves its code only where the challenge asks for one', async () => {
    const { address, admission } = await bridge()
    admission.generateCode()
    const who = identity()
    const { states } = link(address, who, undefined, undefined, 'Wrong_code-0123456789')
    const ready = await connected(states)
    // Open mode: the code was not asked for, so it was neither sent nor used.
    expect(ready.used).toBeUndefined()
    expect(admission.state().records[who.id]).toMatchObject({ source: 'open' })
  })

  it('stops trying once removed, live or later, and starts again when told to', async () => {
    const { address, server } = await bridge()
    const who = identity()
    const { link: live, states } = link(address, who)
    await connected(states)
    server.remove(who.id)
    expect((await failed(states)).error).toBe('removed')
    await staysDown(states, live)
    live.start()
    await until(() => (states.filter((state) => state.state === 'failed').length === 2 ? true : undefined))
    expect(states.at(-1)?.error).toBe('removed')
  })

  it('stops trying with an id from before keys that a version 2 bridge never knew', async () => {
    const { address } = await bridge()
    const { link: legacy, states } = link(address, identity(LEGACY_ID))
    expect((await failed(states)).error).toBe('key-mismatch')
    await staysDown(states, legacy)
  })

  it('moves a record from before keys to its key with the secret, once', async () => {
    const { address, admission } = await bridge({ records: { [LEGACY_ID]: { hash: SECRET_HASH, seenAt: Date.now() } } })
    const who = identity(LEGACY_ID)
    const first = link(address, who)
    await connected(first.states)
    expect(admission.state().records[LEGACY_ID]).toMatchObject({ key: bridgePublicKey(who.key).toString('base64url') })
    expect(admission.state().records[LEGACY_ID]?.hash).toBeUndefined()
    const { socket, received } = phone(bridgePhoneUrl(address, LEGACY_ID))
    socket.on('open', () => socket.send('hi'))
    await until(() => received[0])
    expect(received).toEqual(['text:hi'])
  })

  it('comes straight back when the bridge says it is closing, counting no failure', async () => {
    const first = await bridge()
    const who = identity()
    const { states } = link(first.address, who)
    await connected(states)
    await first.stop()
    await bridge({}, first.port)
    await until(() => (states.filter((state) => state.state === 'connected').length === 2 ? true : undefined), 3_000)
    expect(states.map((state) => state.state)).toEqual(['connecting', 'connected', 'connecting', 'connecting', 'connected'])
  })

  it('says when the bridge is draining, connected all the same, and again on its next connection', async () => {
    const { address, server } = await bridge()
    const who = identity()
    const { link: live, states } = link(address, who)
    await connected(states)
    const { socket } = phone(bridgePhoneUrl(address, who.id))
    socket.on('open', () => socket.send('x'.repeat(1_000)))
    await until(() => (server.meter.bridgeUsage().bytes > 0 ? true : undefined))
    server.meter.setCap({ monthly: 1 })
    expect(await until(() => states.find((state) => state.draining))).toMatchObject({ state: 'connected', draining: true })
    server.meter.setCap({ monthly: null })
    expect(await until(() => (states.at(-1)?.draining ? undefined : states.at(-1)))).toMatchObject({ state: 'connected' })
    server.meter.setCap({ monthly: 1 })
    await until(() => (states.at(-1)?.draining ? true : undefined))
    live.stop()
    const again = link(address, who)
    expect(await connected(again.states)).toMatchObject({ draining: true })
  })

  it('says only the secret to a version 1 bridge, on its control socket and each phone\'s, never the code', async () => {
    const who = identity()
    const firsts: { path: string; header: unknown; message: string }[] = []
    const stub = new WebSocketServer({ port: 0, host: '127.0.0.1' })
    stops.push(() => new Promise((resolve) => {
      for (const client of stub.clients) client.terminate()
      stub.close(resolve)
    }))
    const echoed: string[] = []
    stub.on('connection', (socket, request) => {
      socket.once('message', (data) => {
        firsts.push({ path: request.url ?? '', header: request.headers[BRIDGE_VERSION_HEADER], message: data.toString() })
        if (request.url?.startsWith('/v1/computer/')) {
          socket.send(JSON.stringify({ type: 'ready' }))
          socket.send(JSON.stringify({ type: 'incoming', stream: 'BBBBBBBBBBBBBBBB', from: '192.0.2.1' }))
        } else {
          socket.on('message', (payload) => echoed.push(payload.toString()))
          socket.send('from the phone')
        }
      })
    })
    await new Promise((resolve) => stub.once('listening', resolve))
    const bound = stub.address()
    const address = `127.0.0.1:${typeof bound === 'object' && bound ? bound.port : 0}`
    // A code is never sent to a bridge that cannot ask for its proof.
    const { states } = link(address, who, undefined, undefined, 'Shared_code-0123456789')
    expect(await connected(states)).toEqual({ state: 'connected', error: null })
    await until(() => echoed[0])
    expect(echoed).toEqual(['from the phone'])
    expect(firsts).toEqual([
      { path: `/v1/computer/${who.id}`, header: '2', message: JSON.stringify({ secret: SECRET }) },
      { path: `/v1/accept/${who.id}/BBBBBBBBBBBBBBBB`, header: '2', message: JSON.stringify({ secret: SECRET }) }
    ])
  })

  it('sends no secret once the bridge has spoken version 2, whatever answers in its place', async () => {
    const real = await bridge()
    const { states } = link(real.address, identity())
    await connected(states)
    await real.stop()
    const heard: string[] = []
    let dialled = 0
    const stub = new WebSocketServer({ port: real.port, host: '127.0.0.1' })
    stops.push(() => new Promise((resolve) => stub.close(resolve)))
    stub.on('connection', (socket) => {
      dialled += 1
      socket.on('message', (data) => heard.push(data.toString()))
    })
    await until(() => (states.at(-1)?.state === 'failed' && dialled ? true : undefined), 3_000)
    expect(heard).toEqual([])
  })

  describe('to a node', () => {
    const node = async (refuse?: Parameters<typeof FakeBridge.start>[0]) => {
      const fake = await FakeBridge.start(refuse)
      stops.push(() => fake.stop())
      return fake
    }

    it('shows its pass alone, and hears no grant from it', async () => {
      const fake = await node()
      const who = identity()
      const { states, grants } = link(fake.address, who, 'an.invitation', 'a.pass', 'Shared_code-0123456789')
      expect(await connected(states)).toEqual({ state: 'connected', error: null })
      expect(fake.hellos).toEqual([{ type: 'hello', key: expect.any(String), signature: expect.any(String), pass: 'a.pass' }])
      fake.send(who.id, { type: 'grant', nodes: [] })
      fake.send(who.id, { type: 'drain' })
      await until(() => (states.at(-1)?.draining ? true : undefined))
      expect(grants).toEqual([])
    })

    it('carries a phone, arming no offline alert', async () => {
      // An open bridge lets the computer in whatever its pass.
      const { address } = await bridge()
      const who = identity()
      const { states } = link(address, who, undefined, 'a.pass')
      expect(await connected(states)).toEqual({ state: 'connected', error: null })
      const { socket, received } = phone(bridgePhoneUrl(address, who.id))
      socket.on('open', () => socket.send('hi'))
      await until(() => received[0])
      expect(received).toEqual(['text:hi'])
    })

    it('renews its pass on the open socket, without reconnecting', async () => {
      const fake = await node()
      const { link: live, states } = link(fake.address, identity(), undefined, 'first.pass')
      await connected(states)
      live.setPass('second.pass')
      await until(() => fake.passes[1])
      expect(fake.passes).toEqual(['first.pass', 'second.pass'])
      expect(states.map((state) => state.state)).toEqual(['connecting', 'connected'])
    })

    it('waits for a new pass once the node finds its own expired, and comes back with it', async () => {
      const fake = await node((pass) => (pass === 'old.pass' ? BRIDGE_CLOSE.passExpired : undefined))
      const { link: live, states } = link(fake.address, identity(), undefined, 'old.pass')
      expect((await failed(states)).error).toBe('pass-expired')
      await new Promise((resolve) => setTimeout(resolve, 1_300))
      expect(states.map((state) => state.state)).toEqual(['connecting', 'failed'])
      expect(live.awaitingPass).toBe(true)
      live.setPass('new.pass')
      expect(await connected(states)).toMatchObject({ state: 'connected' })
    })

    it('stops for good once the node removes it, a new pass or not', async () => {
      const fake = await node()
      const who = identity()
      const { link: live, states } = link(fake.address, who, undefined, 'first.pass')
      await connected(states)
      fake.close(who.id, BRIDGE_CLOSE.removed)
      expect((await failed(states)).error).toBe('removed')
      live.setPass('second.pass')
      await staysDown(states, live)
    })
  })

  it('hears its grant from the home bridge', async () => {
    const home = await FakeBridge.start()
    stops.push(() => home.stop())
    const who = identity()
    const { states, grants } = link(home.address, who)
    await connected(states)
    const grant = { type: 'grant' as const, pass: 'p.q', exp: Date.now() + 3_600_000, nodes: [{ address: 'node.example.com:7830', name: 'Tokyo' }] }
    home.send(who.id, grant)
    expect(await until(() => grants[0])).toEqual(grant)
    home.send(who.id, { type: 'grant', nodes: [] })
    expect(await until(() => grants[1])).toEqual({ type: 'grant', nodes: [] })
  })
})
