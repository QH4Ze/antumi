import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import { BridgeAdmission, readBridgeState, writeBridgeFile, type BridgeRecord, type BridgeState } from './bridge-admission'
import { BridgeLink, type BridgeLinkState } from './bridge-link'
import { BridgeOffline, type OfflineLetter } from './bridge-offline'
import { BRIDGE_CLOSE, bridgeKeyId, bridgePhoneUrl } from './bridge-protocol'
import { BridgeServer, type BridgeServerOptions } from './bridge-server'
import { until } from './fake-connection'
import { bridgeIdentity, bridgeInvitation, signedHello, versionOneComputer } from './fake-bridge-computer'
import { bridgePublicKey, newBridgeKey } from './mobile-bridge'

const ID = 'AAAAAAAAAAAAAAAAAAAAAA'
const SECRET = 'a'.repeat(43)
const SECRET_HASH = createHash('sha256').update(SECRET).digest('base64')

describe('the bridge', () => {
  const stops: (() => unknown)[] = []
  afterEach(async () => {
    for (const stop of stops.splice(0).reverse()) await stop()
  })

  async function bridge(records?: Record<string, BridgeRecord>, offline?: BridgeOffline,
    state: Partial<BridgeState> & { now?: () => number; limits?: BridgeServerOptions['limits'] } = {}) {
    const saved: Record<string, BridgeRecord>[] = []
    const admission = new BridgeAdmission({ records, ...state, persist: (file, next) => file === 'computers' && saved.push(structuredCopy(next.records)) })
    const server = new BridgeServer({ port: 0, host: '127.0.0.1', offline, admission, now: state.now, limits: state.limits })
    const port = await server.start()
    stops.push(() => server.stop())
    return { address: `127.0.0.1:${port}`, saved, admission, server }
  }

  it('arms and reports encrypted delivery across authenticated control reconnects', async () => {
    const posts: OfflineLetter[] = []
    const relay = new BridgeOffline(Date.now, async (letter) => { posts.push(letter); return true }, 20)
    const { address } = await bridge(undefined, relay)
    const letter: OfflineLetter = { ticket: 'a'.repeat(64), endpoint: 'https://push.example/one',
      authorization: 'vapid t=a.b.c, k=d', body: 'AQID', expiresAt: Date.now() + 60_000 }
    const states: BridgeLinkState[] = []
    const key = newBridgeKey()
    const open = () => {
      const link = new BridgeLink({ address, id: bridgeKeyId(bridgePublicKey(key)), secret: SECRET, key, onSocket() {}, onState: (state) => states.push(state) })
      link.start()
      stops.push(() => link.stop())
      return link
    }
    const first = open()
    const online = await until(() => states.at(-1)?.offline)
    first.arm(online.session, 1, [letter])
    first.stop()
    await until(() => posts[0])
    expect(posts).toEqual([letter])
    open()
    const ready = await until(() => states.at(-1)?.offline)
    expect(ready.outage).toEqual([{ round: 1, ticket: letter.ticket }])
  })

  // A version 1 computer that answers each message its phone sends with the same message.
  function computer(address: string, secret = SECRET) {
    const { states, stop } = versionOneComputer(address, ID, secret, (socket) => socket.on('message', (data, binary) => socket.send(data, { binary })))
    stops.push(stop)
    return states
  }

  function phone(address: string) {
    const socket = new WebSocket(bridgePhoneUrl(address, ID))
    const received: string[] = []
    // Closing one the bridge refused reports that it never opened.
    socket.on('error', () => {})
    socket.on('message', (data, binary) => received.push(`${binary ? 'bin' : 'text'}:${data.toString()}`))
    stops.push(() => socket.close())
    return { socket, received }
  }

  it('carries a phone\'s messages to its computer and back, as text or binary, those sent early included', async () => {
    const { address, saved } = await bridge()
    const states = computer(address)
    await until(() => states.at(-1)?.state === 'connected' || undefined)
    // The computer is known from its first hello on.
    expect(Object.keys(saved.at(-1) ?? {})).toEqual([ID])
    const { socket, received } = phone(address)
    // Sent before the computer has opened its side.
    socket.on('open', () => {
      socket.send('opening')
      socket.send(Buffer.from('handshake'))
    })
    await until(() => received.length === 2 || undefined)
    expect(received).toEqual(['text:opening', 'bin:handshake'])
    socket.send('later')
    await until(() => received.length === 3 || undefined)
    expect(received[2]).toBe('text:later')
  })

  it('turns away another secret for a computer it knows', async () => {
    const { address } = await bridge({ [ID]: { hash: 'nUfKrGHVZfNf3RmR9mMWZ8/rQlXNmMMb0iDA6i8C7bY=', seenAt: Date.now() } })
    const states = computer(address)
    await until(() => states.find((state) => state.state === 'failed') ?? undefined)
    expect(states.find((state) => state.state === 'failed')?.error).toBe('wrong-secret')
  })

  it('refuses a phone before its socket opens while its computer is away', async () => {
    const { address } = await bridge()
    const { socket } = phone(address)
    const status = await new Promise<number>((resolve) => {
      socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0))
      socket.on('open', () => resolve(101))
    })
    expect(status).toBe(404)
  })

  it('outlives callers that are refused and hang up on it', async () => {
    const { address } = await bridge()
    const port = Number(address.split(':')[1])
    const failed = vi.fn()
    process.on('uncaughtException', failed)
    try {
      await Promise.all(Array.from({ length: 20 }, () => new Promise<void>((resolve) => {
        const caller = connect(port, '127.0.0.1', () => {
          caller.write('GET /nobody HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n', () => caller.resetAndDestroy())
        })
        caller.on('error', () => {})
        caller.on('close', () => resolve())
      })))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(failed).not.toHaveBeenCalled()
    } finally {
      process.off('uncaughtException', failed)
    }
  })

  it('refuses a malformed upgrade URL with 400 and stays up', async () => {
    const { address } = await bridge()
    const port = Number(address.split(':')[1])
    const statusLine = await new Promise<string>((resolve, reject) => {
      let response = ''
      const socket = connect(port, '127.0.0.1', () => {
        socket.write('GET //: HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n')
      })
      socket.on('data', (chunk) => { response += chunk.toString() })
      socket.on('close', () => resolve(response.split('\r\n')[0] ?? ''))
      socket.on('error', (error) => {
        if (response) resolve(response.split('\r\n')[0] ?? '')
        else reject(error)
      })
    })
    expect(statusLine).toBe('HTTP/1.1 400 Bad Request')
    const { socket } = phone(address)
    const status = await new Promise<number>((resolve) => {
      socket.on('unexpected-response', (_request, response) => resolve(response.statusCode ?? 0))
      socket.on('open', () => resolve(101))
    })
    expect(status).toBe(404)
  })

  it('lets a version 1 computer in as before, from a computers.json written by the version 1 bridge', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-bridge-'))
    stops.push(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(path.join(dir, 'computers.json'), JSON.stringify({ [ID]: { hash: SECRET_HASH, seenAt: Date.now() } }))
    const state = readBridgeState(dir)
    const admission = new BridgeAdmission({ ...state, persist: (file, next) => writeBridgeFile(dir, file, next) })
    const server = new BridgeServer({ port: 0, host: '127.0.0.1', admission })
    const address = `127.0.0.1:${await server.start()}`
    stops.push(() => server.stop())
    const states = computer(address)
    await until(() => states.at(-1)?.state === 'connected' || undefined)
    const { socket, received } = phone(address)
    socket.on('open', () => socket.send('hi'))
    await until(() => received[0])
    expect(received).toEqual(['text:hi'])
  })

  it('lets a new computer in by its signed hello, and carries its phones through signed accept sockets', async () => {
    const { address, saved } = await bridge()
    const who = bridgeIdentity()
    const control = await signedHello(address, who)
    stops.push(() => control.socket.close())
    expect(control.versionHeader).toBe('2')
    expect(control.ready).toEqual({ type: 'ready', features: ['computer-offline'], outage: [], draining: false })
    expect(saved.at(-1)?.[who.id]).toMatchObject({ key: who.key, source: 'open' })
    expect(saved.at(-1)?.[who.id]?.hash).toBeUndefined()
    control.socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      if (message.type !== 'incoming') return
      void signedHello(address, who, { stream: message.stream }).then(({ socket }) => {
        socket.on('message', (payload, binary) => socket.send(payload, { binary }))
      })
    })
    const socket = new WebSocket(bridgePhoneUrl(address, who.id))
    stops.push(() => socket.close())
    const received: string[] = []
    socket.on('message', (data) => received.push(data.toString()))
    socket.on('open', () => socket.send('through'))
    await until(() => received[0])
    expect(received).toEqual(['through'])
  })

  it('moves a version 1 computer to a key once, after which its secret is refused', async () => {
    const { address, saved } = await bridge({ [ID]: { hash: SECRET_HASH, seenAt: Date.now() } })
    const who = bridgeIdentity()
    expect((await signedHello(address, who, { id: ID })).closed).toEqual({ code: 4401, reason: 'wrong secret' })
    const moved = await signedHello(address, who, { id: ID, secret: SECRET })
    stops.push(() => moved.socket.close())
    expect(moved.ready?.type).toBe('ready')
    expect(saved.at(-1)?.[ID]).toMatchObject({ key: who.key })
    expect(saved.at(-1)?.[ID]?.hash).toBeUndefined()
    moved.socket.close()
    const states = computer(address)
    await until(() => states.find((state) => state.state === 'failed'))
    expect(states.find((state) => state.state === 'failed')?.error).toBe('wrong-secret')
    // The key alone is enough from now on.
    const again = await signedHello(address, who, { id: ID })
    stops.push(() => again.socket.close())
    expect(again.ready?.type).toBe('ready')
  })

  it('turns away an id its key does not give, and a known id with another key', async () => {
    const { address } = await bridge()
    const who = bridgeIdentity()
    const other = bridgeIdentity()
    expect((await signedHello(address, who, { id: other.id })).closed).toEqual(BRIDGE_CLOSE.keyMismatch)
    const first = await signedHello(address, who)
    stops.push(() => first.socket.close())
    const stolen = { ...other, id: who.id }
    expect((await signedHello(address, stolen)).closed).toEqual(BRIDGE_CLOSE.keyMismatch)
  })

  it('turns away a signature made for another host, another purpose or another socket\'s nonce', async () => {
    const { address } = await bridge()
    const who = bridgeIdentity()
    expect((await signedHello(address, who, { host: 'elsewhere.example:7830' })).closed).toEqual(BRIDGE_CLOSE.badSignature)
    expect((await signedHello(address, who, { purpose: 'accept/AAAAAAAAAAAAAAAA' })).closed).toEqual(BRIDGE_CLOSE.badSignature)
    const first = await signedHello(address, who)
    first.socket.close()
    expect((await signedHello(address, who, { replay: first.hello })).closed).toEqual(BRIDGE_CLOSE.badSignature)
  })

  it('in token mode, lets in only a computer with a valid invitation, once, and then by its key alone', async () => {
    let now = Date.now()
    const issuer = bridgeIdentity()
    const { address, saved } = await bridge(undefined, undefined, { config: { mode: 'token', issuers: [{ key: issuer.key, invites: true }] }, now: () => now })
    const states = computer(address)
    await until(() => states.find((state) => state.state === 'failed'))
    expect(states.find((state) => state.state === 'failed')?.error).toBe('token-required')
    const who = bridgeIdentity()
    expect((await signedHello(address, who)).closed).toEqual(BRIDGE_CLOSE.tokenRequired)
    expect((await signedHello(address, who, { token: 'not-a-token' })).closed).toEqual(BRIDGE_CLOSE.tokenInvalid)
    const late = bridgeInvitation(issuer, 'late', { id: 'Invitation_0', now, days: 1 })
    now += 2 * 86_400_000
    expect((await signedHello(address, who, { token: late })).closed).toEqual(BRIDGE_CLOSE.tokenExpired)
    const token = bridgeInvitation(issuer, 'alice', { now })
    const first = await signedHello(address, who, { token })
    expect(first.challenge?.accepts).toEqual(['token'])
    expect(first.ready).toMatchObject({ type: 'ready', label: 'alice' })
    expect(saved.at(-1)?.[who.id]).toMatchObject({ key: who.key, label: 'alice', source: 'token', invite: 'Invitation_1' })
    first.socket.close()
    // Passed on to someone else, it is already spent.
    expect((await signedHello(address, bridgeIdentity(), { token })).closed).toEqual(BRIDGE_CLOSE.tokenInvalid)
    const again = await signedHello(address, who)
    stops.push(() => again.socket.close())
    expect(again.ready).toMatchObject({ type: 'ready', label: 'alice' })
  })

  it('in code mode, lets in a computer that proves the code on its socket, and no proof seen on another', async () => {
    const admission = new BridgeAdmission()
    const code = admission.generateCode()
    admission.setMode('code')
    const { address } = await bridge(undefined, undefined, { config: admission.config })
    const states = computer(address)
    await until(() => states.find((state) => state.state === 'failed'))
    expect(states.find((state) => state.state === 'failed')?.error).toBe('code-required')
    const who = bridgeIdentity()
    const refused = await signedHello(address, who)
    expect(refused.challenge).toMatchObject({ mode: 'code', accepts: ['code'] })
    expect(refused.closed).toEqual(BRIDGE_CLOSE.codeRequired)
    expect((await signedHello(address, who, { code: 'Wrong_code-0123456789' })).closed).toEqual(BRIDGE_CLOSE.codeInvalid)
    const first = await signedHello(address, who, { code })
    expect(first.ready).toMatchObject({ type: 'ready' })
    first.socket.close()
    // Its proof was for that socket's nonce alone.
    const other = bridgeIdentity()
    expect((await signedHello(address, other, { codeProof: String(first.hello.code) })).closed).toEqual(BRIDGE_CLOSE.codeInvalid)
    const again = await signedHello(address, who)
    stops.push(() => again.socket.close())
    expect(again.ready).toMatchObject({ type: 'ready' })
  })

  it('never lets a removed computer back, by its id or its key', async () => {
    const { address, admission } = await bridge({ [ID]: { hash: SECRET_HASH, seenAt: Date.now() } })
    const who = bridgeIdentity()
    const moved = await signedHello(address, who, { id: ID, secret: SECRET })
    moved.socket.close()
    admission.remove(ID)
    expect((await signedHello(address, who, { id: ID })).closed).toEqual(BRIDGE_CLOSE.removed)
    // Its key under the id a new computer would have.
    expect((await signedHello(address, who)).closed).toEqual(BRIDGE_CLOSE.removed)
  })

  // A version 2 computer whose phones' messages are counted as they arrive.
  async function countingComputer(address: string, who = bridgeIdentity(), token?: string) {
    const control = await signedHello(address, who, { token })
    stops.push(() => control.socket.close())
    const received: number[] = []
    control.socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      if (message.type === 'incoming') {
        void signedHello(address, who, { stream: message.stream }).then(({ socket }) => socket.on('message', (payload: Buffer) => received.push(payload.length)))
      }
    })
    return { who, control, received }
  }

  function phoneTo(address: string, id: string) {
    const socket = new WebSocket(bridgePhoneUrl(address, id))
    socket.on('error', () => {})
    stops.push(() => socket.close())
    return new Promise<{ socket: WebSocket; status: number }>((resolve) => {
      socket.on('unexpected-response', (_request, response) => resolve({ socket, status: response.statusCode ?? 0 }))
      socket.on('open', () => resolve({ socket, status: 101 }))
    })
  }

  it('takes no more phones at once than its owner allows, across computers, and tells them to try elsewhere', async () => {
    const { address, server } = await bridge()
    const first = await countingComputer(address)
    const second = await countingComputer(address)
    server.meter.setCap({ phones: 2 })
    const one = await phoneTo(address, first.who.id)
    expect((await phoneTo(address, second.who.id)).status).toBe(101)
    expect((await phoneTo(address, second.who.id)).status).toBe(503)
    one.socket.close()
    await until(() => (server.phoneCount() < 2 ? true : undefined))
    expect((await phoneTo(address, second.who.id)).status).toBe(101)
    server.meter.setCap({ phones: 0 })
    expect((await phoneTo(address, first.who.id)).status).toBe(101)
    expect(() => server.meter.setCap({ phones: -1 })).toThrow()
  })

  it('holds a computer to its rate by pausing the sender, losing nothing', async () => {
    const { address, server } = await bridge()
    const { who, received } = await countingComputer(address)
    server.meter.setLimit(who.id, { rate: 50_000 })
    const { socket } = await phoneTo(address, who.id)
    await until(() => (server.streamCount(who.id) === 1 ? true : undefined))
    const started = Date.now()
    for (let index = 0; index < 8; index++) socket.send(Buffer.alloc(20_000))
    await until(() => (received.length === 8 ? true : undefined), 5_000)
    // 160 kB at 50 kB a second, a second's worth at once; what the bridge had read before it paused
    // the phone still goes straight on.
    expect(Date.now() - started).toBeGreaterThan(900)
    expect(received).toEqual(Array(8).fill(20_000))
    expect(server.meter.usage(who.id).bytes).toBe(160_000)
  })

  it('drains at 90% of its monthly cap: no new phones or computers, live ones carry on, and back next period', async () => {
    let now = Date.UTC(2026, 11, 7)
    const { address, server } = await bridge(undefined, undefined, { now: () => now })
    server.meter.setCap({ monthly: 100_000 })
    const { who, control, received } = await countingComputer(address)
    const { socket } = await phoneTo(address, who.id)
    socket.send(Buffer.alloc(60_000))
    socket.send(Buffer.alloc(31_000))
    await until(() => control.messages.find((message) => message.type === 'drain'))
    expect((await phoneTo(address, who.id)).status).toBe(404)
    expect((await signedHello(address, bridgeIdentity())).closed).toEqual(BRIDGE_CLOSE.draining)
    const again = await signedHello(address, who)
    stops.push(() => again.socket.close())
    expect(again.ready).toMatchObject({ draining: true })
    socket.send(Buffer.alloc(1_000))
    await until(() => (received.length === 3 ? true : undefined))
    expect(control.messages.filter((message) => message.type === 'drain')).toHaveLength(1)
    now = Date.UTC(2027, 0, 1)
    const { who: next } = await countingComputer(address)
    expect((await phoneTo(address, next.id)).status).toBe(101)
    expect(await until(() => again.messages.find((message) => message.type === 'drain' && message.draining === false))).toBeTruthy()
  })

  it('limits phones from one address to one computer, apart from its limit on all upgrades', async () => {
    const { address } = await bridge(undefined, undefined, { limits: { phonesPerComputerPerMinute: 2 } })
    const first = await countingComputer(address)
    const second = await countingComputer(address)
    expect((await phoneTo(address, first.who.id)).status).toBe(101)
    expect((await phoneTo(address, first.who.id)).status).toBe(101)
    expect((await phoneTo(address, first.who.id)).status).toBe(429)
    expect((await phoneTo(address, second.who.id)).status).toBe(101)
  })

  it('takes no pass: ignored in open mode, no way in in token mode', async () => {
    const issuer = bridgeIdentity()
    const { address, admission } = await bridge(undefined, undefined, { config: { mode: 'open', issuers: [{ key: issuer.key, invites: true }] } })
    const who = bridgeIdentity()
    const open = await signedHello(address, who, { pass: 'p.s' })
    stops.push(() => open.socket.close())
    expect(open.challenge?.accepts).toEqual(['token'])
    expect(admission.records.get(who.id)?.source).toBe('open')
    admission.setMode('token')
    expect((await signedHello(address, bridgeIdentity(), { pass: 'p.s' })).closed).toEqual(BRIDGE_CLOSE.tokenRequired)
  })

  it('tells its computers it is closing before it stops', async () => {
    const server = new BridgeServer({ port: 0, host: '127.0.0.1' })
    const address = `127.0.0.1:${await server.start()}`
    const control = await signedHello(address, bridgeIdentity())
    const closed = new Promise<number>((resolve) => control.socket.on('close', (code) => resolve(code)))
    await server.stop()
    expect(await closed).toBe(1001)
    expect(control.messages).toEqual([control.ready, { type: 'closing' }])
  })

  it('applies event-driven backpressure without spawning polling intervals when a receiver stalls', async () => {
    const { address, server } = await bridge(undefined, undefined, { limits: { highWater: 16 * 1024 } })
    const who = bridgeIdentity()
    const control = await signedHello(address, who)
    stops.push(() => control.socket.close())
    let acceptSocket: WebSocket | null = null
    const received: number[] = []
    control.socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      if (message.type !== 'incoming') return
      void signedHello(address, who, { stream: message.stream }).then(({ socket }) => {
        acceptSocket = socket
        stops.push(() => socket.close())
        socket.pause()
        socket.on('message', (payload: Buffer) => received.push(payload.length))
      })
    })
    const { socket: caller } = await phoneTo(address, who.id)
    await until(() => (acceptSocket && server.streamCount(who.id) === 1 ? true : undefined))
    const intervalSpy = vi.spyOn(globalThis, 'setInterval')
    const pauseSpy = vi.spyOn(WebSocket.prototype, 'pause')
    const resumeSpy = vi.spyOn(WebSocket.prototype, 'resume')
    try {
      const payload = Buffer.alloc(60 * 1024)
      let sent = 0
      const serverResumes = () => resumeSpy.mock.instances.filter((socket) => socket !== acceptSocket).length
      // Fill the receiver's TCP window until the bridge holds the sender paused under sustained backpressure.
      while (sent < 512) {
        for (let i = 0; i < 64; i++) {
          caller.send(payload)
          sent++
        }
        await new Promise((resolve) => setTimeout(resolve, 50))
        if (pauseSpy.mock.calls.length > serverResumes()) break
      }
      expect(pauseSpy.mock.calls.length).toBeGreaterThan(serverResumes())
      expect(intervalSpy).not.toHaveBeenCalled()
      acceptSocket!.resume()
      await until(() => (received.length === sent ? true : undefined), 10_000)
      expect(received).toEqual(Array(sent).fill(60 * 1024))
      expect(serverResumes()).toBe(pauseSpy.mock.calls.length)
    } finally {
      intervalSpy.mockRestore()
      pauseSpy.mockRestore()
      resumeSpy.mockRestore()
    }
  }, 15_000)

  it('clears the hello timeout when a computer disconnects before sending hello', async () => {
    const { address } = await bridge()
    const setSpy = vi.spyOn(globalThis, 'setTimeout')
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    try {
      const silent = new WebSocket(`ws://${address}/v1/computer/${bridgeIdentity().id}`)
      silent.on('error', () => {})
      await new Promise<void>((resolve) => silent.once('open', resolve))
      const helloIndex = setSpy.mock.calls.findIndex(([, delay]) => delay === 5_000)
      expect(helloIndex).toBeGreaterThanOrEqual(0)
      const helloTimer = setSpy.mock.results[helloIndex]?.value
      expect(helloTimer).toBeDefined()
      silent.close()
      await new Promise<void>((resolve) => silent.once('close', () => resolve()))
      await until(() => (clearSpy.mock.calls.some(([timer]) => timer === helloTimer) ? true : undefined))
      expect(clearSpy).toHaveBeenCalledWith(helloTimer)
    } finally {
      setSpy.mockRestore()
      clearSpy.mockRestore()
    }
  })

  it('closes a rate-limited stream promptly when its computer is removed', async () => {
    const { address, server } = await bridge()
    const who = bridgeIdentity()
    const control = await signedHello(address, who)
    stops.push(() => control.socket.close())
    let acceptSocket: WebSocket | null = null
    control.socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      if (message.type !== 'incoming') return
      void signedHello(address, who, { stream: message.stream }).then(({ socket }) => {
        acceptSocket = socket
        stops.push(() => socket.close())
      })
    })
    server.meter.setLimit(who.id, { rate: 100_000 })
    const { socket } = await phoneTo(address, who.id)
    await until(() => (acceptSocket && server.streamCount(who.id) === 1 ? true : undefined))
    const pauseSpy = vi.spyOn(WebSocket.prototype, 'pause')
    try {
      // Trigger rate-limit pauses on both directions simultaneously before cutting the computer.
      socket.send(Buffer.alloc(60_000))
      socket.send(Buffer.alloc(60_000))
      await until(() => (new Set(pauseSpy.mock.instances).size >= 1 ? true : undefined), 2_000)
      acceptSocket!.send(Buffer.alloc(40_000))
      await until(() => (new Set(pauseSpy.mock.instances).size >= 2 ? true : undefined), 2_000)
      const started = Date.now()
      server.remove(who.id)
      await until(() => (server.phoneCount() === 0 ? true : undefined), 3_000)
      expect(Date.now() - started).toBeLessThan(2_000)
    } finally {
      pauseSpy.mockRestore()
    }
  })

  it('closes a phone promptly when its computer is removed while its accept socket is stalled', async () => {
    const { address, server } = await bridge(undefined, undefined, { limits: { highWater: 16 * 1024 } })
    const who = bridgeIdentity()
    const control = await signedHello(address, who)
    stops.push(() => control.socket.close())
    let acceptSocket: WebSocket | null = null
    control.socket.on('message', (data) => {
      const message = JSON.parse(data.toString())
      if (message.type !== 'incoming') return
      void signedHello(address, who, { stream: message.stream }).then(({ socket }) => {
        acceptSocket = socket
        stops.push(() => socket.close())
        socket.pause()
      })
    })
    const { socket: caller } = await phoneTo(address, who.id)
    await until(() => (acceptSocket && server.streamCount(who.id) === 1 ? true : undefined))
    const closed = new Promise<number>((resolve) => caller.once('close', (code) => resolve(code)))
    const payload = Buffer.alloc(60 * 1024)
    let sent = 0
    while (caller.bufferedAmount === 0 && sent < 512) {
      for (let i = 0; i < 64; i++) {
        caller.send(payload)
        sent++
      }
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(caller.bufferedAmount).toBeGreaterThan(0)
    const started = Date.now()
    server.remove(who.id)
    expect(await closed).toBe(BRIDGE_CLOSE.removed.code)
    await until(() => (server.phoneCount() === 0 ? true : undefined), 2_000)
    expect(Date.now() - started).toBeLessThan(2_000)
  }, 15_000)

  it('stops promptly even with silent, partial-header, or refused-upgrade TCP sockets open', async () => {
    const server = new BridgeServer({ port: 0, host: '127.0.0.1' })
    const port = await server.start()
    const silent = connect(port, '127.0.0.1')
    const partial = connect(port, '127.0.0.1', () => {
      partial.write('GET / HTTP/1.1\r\n')
    })
    const refused = connect({ port, host: '127.0.0.1', allowHalfOpen: true }, () => {
      refused.write('GET /nobody HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    })
    for (const socket of [silent, partial, refused]) socket.on('error', () => {})
    await Promise.all([
      new Promise<void>((resolve) => silent.once('connect', resolve)),
      new Promise<void>((resolve) => partial.once('connect', resolve)),
      new Promise<void>((resolve) => refused.once('data', () => resolve()))
    ])
    await new Promise((resolve) => setTimeout(resolve, 20))
    const started = Date.now()
    await server.stop()
    expect(Date.now() - started).toBeLessThan(1_000)
    for (const socket of [silent, partial, refused]) socket.destroy()
  })
})

function structuredCopy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}