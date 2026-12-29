import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { antumiPaths } from '@antumi/protocol/node'
import { expect, it } from 'vitest'

it('broadcasts only after a valid request and retires even with a silent reader', async ({ onTestFinished }) => {
  const home = await mkdtemp(join(tmpdir(), 'antumi-daemon-'))
  const { daemonSocket } = antumiPaths(home)
  const entry = fileURLToPath(new URL('./main.ts', import.meta.url))
  const daemon = spawn(process.execPath, ['--import', 'tsx', entry], {
    env: { ...process.env, ANTUMI_HOME: home }, stdio: ['ignore', 'pipe', 'inherit']
  })
  const stopped = once(daemon, 'close')
  onTestFinished(async () => {
    if (daemon.exitCode === null) daemon.kill('SIGKILL')
    await stopped
    await rm(home, { recursive: true, force: true })
  })
  await once(daemon.stdout, 'data')

  const idle = connect(daemonSocket)
  const closed = once(idle, 'close')
  idle.resume()
  await once(idle, 'connect')

  function client() {
    const socket = connect(daemonSocket)
    const lines = createInterface({ input: socket })[Symbol.asyncIterator]()
    async function next() {
      const line = await lines.next()
      if (line.done) throw new Error('daemon closed before replying')
      return JSON.parse(line.value)
    }
    return { socket, next }
  }
  const probe = client()
  probe.socket.write('bad json\n{"id":1,"method":"unknown","params":{}}\n{"id":2,"method":"list","params":null}\n')
  expect(await probe.next()).toEqual({ id: 1, error: 'unknown-method' })
  expect(await probe.next()).toMatchObject({ id: 2, error: expect.any(String) })

  const core = client()
  const params = { command: process.execPath, args: ['-e', 'process.stdout.write("hello")'], env: {}, cwd: home }
  core.socket.write(JSON.stringify({ id: 1, method: 'spawnPipe', params }) + '\n')
  expect(await core.next()).toMatchObject({ id: 1, result: { sessionId: expect.any(String) } })
  expect(await core.next()).toMatchObject({ event: 'data', data: 'hello' })
  expect(await core.next()).toMatchObject({ event: 'exit', exitCode: 0 })

  // A reply on the same stream would follow any output leaked to the probe.
  probe.socket.write('{"id":3,"method":"list","params":{}}\n')
  expect(await probe.next()).toMatchObject({ id: 3, result: { sessions: [{ exited: true }] } })
  core.socket.write('{"id":2,"method":"retire","params":{}}\n')
  expect(await core.next()).toMatchObject({ result: { retired: true } })
  await closed
  expect(idle.bytesRead).toBe(0)
  expect(await stopped).toEqual([0, null])
}, 20_000)
