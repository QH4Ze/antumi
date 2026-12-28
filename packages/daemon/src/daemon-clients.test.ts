import { once } from 'node:events'
import { Writable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { DaemonClients } from './daemon-clients'

afterEach(() => vi.useRealTimers())

const data = { event: 'data', sessionId: 's', data: 'x'.repeat(64 * 1024), offset: 0 } as const

function reader(clients: DaemonClients) {
  const socket = new Writable({ write(_chunk, _encoding, done) { done() } })
  socket.cork()
  clients.add(socket)
  return socket
}

function burst(clients: DaemonClients) {
  const source = { pause: vi.fn(), resume: vi.fn() }
  for (let i = 0; i < 16; i++) clients.publish({ ...data, offset: i * data.data.length }, source)
  return source
}

it('lets small writes through and resumes each stream only when all slow readers let go', async () => {
  const clients = new DaemonClients()
  const first = reader(clients)
  const second = reader(clients)
  const early = { pause: vi.fn(), resume: vi.fn() }
  clients.publish(data, early)
  expect(early.pause).not.toHaveBeenCalled()
  const stdout = burst(clients)
  const stderr = { pause: vi.fn(), resume: vi.fn() }
  clients.publish({ event: 'stderr', sessionId: 's', data: 'warning' }, stderr)
  expect(stdout.pause).toHaveBeenCalledOnce()
  expect(stderr.pause).toHaveBeenCalledOnce()
  const drained = once(first, 'drain')
  first.uncork()
  await drained
  expect(stdout.resume).not.toHaveBeenCalled()
  expect(stderr.resume).not.toHaveBeenCalled()
  const closed = once(second, 'close')
  second.destroy()
  await closed
  expect(stdout.resume).toHaveBeenCalledOnce()
  expect(stderr.resume).toHaveBeenCalledOnce()
  expect(early.resume).not.toHaveBeenCalled()
  clients.destroy()
})

it('releases a paused source once on a socket error and keeps running without core', async () => {
  const clients = new DaemonClients()
  const socket = reader(clients)
  const source = burst(clients)
  const closed = new Promise<void>((resolve) => socket.once('close', resolve))
  socket.destroy(new Error('disconnected'))
  await closed
  expect(source.resume).toHaveBeenCalledOnce()
  expect(burst(clients).pause).not.toHaveBeenCalled()
})

it('allows the exit tail but disconnects a backed-up reader if output cannot pause', async () => {
  const clients = new DaemonClients()
  const slow = reader(clients)
  const fast = reader(clients)
  fast.uncork()
  const source = burst(clients)
  clients.publish({ event: 'stderr', sessionId: 's', data: 'last error' })
  clients.publish({ event: 'exit', sessionId: 's', exitCode: 0 })
  expect(slow.destroyed).toBe(false)
  const closed = once(slow, 'close')
  for (let i = 0; i < 128; i++) clients.publish({ ...data, sessionId: 'pty', offset: i * data.data.length })
  expect(slow.destroyed).toBe(true)
  await closed
  expect(source.resume).toHaveBeenCalledOnce()
  expect(fast.destroyed).toBe(false)
  clients.destroy()
})

it('does not count a replay core asked for against output that cannot pause', () => {
  const clients = new DaemonClients()
  const socket = reader(clients)
  socket.write('x'.repeat(9 * 1024 * 1024))
  clients.publish({ event: 'stderr', sessionId: 's', data: 'last error' })
  expect(socket.destroyed).toBe(false)
  for (let i = 0; i < 128; i++) clients.publish({ ...data, offset: i * data.data.length })
  expect(socket.destroyed).toBe(true)
})

it('only disconnects a reader that never drains, not a recovered reader', async () => {
  vi.useFakeTimers()
  const clients = new DaemonClients()
  const stuck = reader(clients)
  const recovered = reader(clients)
  const source = burst(clients)
  const drained = once(recovered, 'drain')
  recovered.uncork()
  await drained
  const closed = once(stuck, 'close')
  await vi.advanceTimersByTimeAsync(30_000)
  await closed
  expect(source.resume).toHaveBeenCalledOnce()
  expect(recovered.destroyed).toBe(false)
  clients.destroy()
})
