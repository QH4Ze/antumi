import { ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, expect, it, vi } from 'vitest'
import { DaemonClients } from './daemon-clients'
import { startPipe } from './pipe-session'
import { createSessionHost } from './session-host'

vi.mock(import('node:child_process'), async (original) => ({ ...await original(), spawn: vi.fn() }))

afterEach(() => vi.useRealTimers())

function pipeChild() {
  const child = Object.assign(new ChildProcess(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: 0, signalCode: null, unref: vi.fn()
  })
  vi.mocked(spawn).mockImplementationOnce(() => child)
  return child
}

it('bounds queued output through the session host and replays the tail after drain', async () => {
  const clients = new DaemonClients()
  const socket = new Writable({ write(_chunk, _encoding, done) { done() } })
  socket.cork()
  clients.add(socket)
  const host = createSessionHost((event, source) => clients.publish(event, source))
  const child = pipeChild()
  const { sessionId } = host.handlers.spawnPipe({ command: process.execPath, args: [], cwd: process.cwd(), env: {} })
  const chunk = 'x'.repeat(64 * 1024)
  for (let i = 0; i < 64; i++) child.stdout.write(chunk)
  expect(child.stdout.isPaused()).toBe(true)
  expect(socket.writableLength).toBeLessThan(2 * 1024 * 1024)

  const end = once(child.stdout, 'end')
  child.stdout.end('tail')
  socket.uncork()
  await end
  child.emit('close', 0, null)
  expect(host.handlers.attach({ sessionId, fromOffset: 64 * chunk.length })).toMatchObject({
    buffer: 'tail', endOffset: 64 * chunk.length + 4, exitCode: 0
  })
  clients.destroy()
})

it('finishes buffered stdout and stderr before reporting exit even if both were paused', async () => {
  vi.useFakeTimers()
  const child = pipeChild()
  const seen: string[] = []
  startPipe({ command: process.execPath, args: [], cwd: process.cwd(), env: {} }, {
    output(data, source) { seen.push(data); source?.pause() },
    errorOutput(data, source) { seen.push(data); source?.pause() },
    exit(code) { seen.push(`exit ${code}`) }
  })
  child.stdout.write('out')
  child.stderr.write('err')
  child.stdout.write('last out')
  child.stderr.write('last err')
  expect(seen).toEqual(['out', 'err'])
  child.emit('exit', 0, null)
  await vi.advanceTimersByTimeAsync(500)
  expect(seen.slice(2, 4).sort()).toEqual(['last err', 'last out'])
  expect(seen.at(-1)).toBe('exit 0')
})

it('keeps draining after a stop request races exit, up to the deadline', () => {
  vi.useFakeTimers()
  const child = pipeChild()
  const events = { output: vi.fn(), errorOutput: vi.fn(), exit: vi.fn() }
  const processHandle = startPipe({ command: process.execPath, args: [], cwd: process.cwd(), env: {} }, events)

  child.emit('exit', 0, null)
  processHandle.kill(true)
  expect(events.exit).not.toHaveBeenCalled()

  for (let elapsed = 50; elapsed < 500; elapsed += 50) {
    vi.advanceTimersByTime(50)
    child.stdout.write('last output\n')
    child.stderr.write('last error\n')
  }
  expect(events.exit).not.toHaveBeenCalled()
  expect(events.output).toHaveBeenCalledTimes(9)
  expect(events.errorOutput).toHaveBeenCalledTimes(9)
  vi.advanceTimersByTime(50)
  expect(events.exit).toHaveBeenCalledExactlyOnceWith(0)

  child.stdout.write('background output\n')
  child.stderr.write('background error\n')
  child.emit('close', 0, null)
  expect(events.output).toHaveBeenCalledTimes(9)
  expect(events.errorOutput).toHaveBeenCalledTimes(9)
  expect(events.exit).toHaveBeenCalledExactlyOnceWith(0)
})
