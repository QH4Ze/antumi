import { chmod, mkdir } from 'node:fs/promises'
import net from 'node:net'
import { dirname } from 'node:path'
import {
  DaemonRequest,
  createLineDecoder,
  daemonSchemas,
  isDaemonMethod,
  antumiPaths,
  isOpenHarmony,
  type DaemonMethod,
  type DaemonResult
} from '@antumi/protocol/node'
import packageJson from '../package.json' with { type: 'json' }
import { claimEndpoint } from './endpoint-claim'
import { createSessionHost } from './session-host'
import { AwakeService } from './awake-service'
import { DaemonClients } from './daemon-clients'

// Packaged, the Electron binary runs the daemon as plain Node. Sessions inherit this process's
// environment, and the flag must not leak into them: it would turn any Electron app a shell or
// an agent starts into a Node interpreter.
delete process.env.ELECTRON_RUN_AS_NODE

const paths = antumiPaths()
await mkdir(paths.home, { recursive: true, mode: 0o700 })
// HarmonyOS keeps the socket in the app sandbox, whose antumi folder is the daemon's to make.
if (isOpenHarmony()) {
  await mkdir(dirname(paths.daemonSocket), { recursive: true, mode: 0o700 })
}
// The app starts a daemon whenever it starts core, trusting one already there to keep the socket:
// the one started beside it says so in a line and leaves.
await claimEndpoint(paths.daemonSocket).catch((error: unknown) => {
  console.error(`[antumi-daemon] ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})

// A Windows pipe can be opened read-only. Keep silent sockets for shutdown, not broadcasts.
const pending = new Set<net.Socket>()
const clients = new DaemonClients()
const awake = new AwakeService()
const host = createSessionHost((event, source) => clients.publish(event, source), awake, { version: packageJson.version, leave: () => shutdown() })

async function dispatch<M extends DaemonMethod>(socket: net.Socket, method: M, raw: unknown): Promise<DaemonResult<M>> {
  const params = daemonSchemas[method].params.parse(raw)
  if (pending.delete(socket)) clients.add(socket)
  const result = await host.handlers[method](params)
  return daemonSchemas[method].result.parse(result)
}

async function handleLine(socket: net.Socket, line: string): Promise<void> {
  let request
  try {
    request = DaemonRequest.parse(JSON.parse(line))
  } catch {
    return
  }
  const { id, method, params } = request
  const reply = (body: object) => socket.write(`${JSON.stringify({ id, ...body })}\n`)
  if (!isDaemonMethod(method)) {
    reply({ error: 'unknown-method' })
    return
  }
  try {
    reply({ result: await dispatch(socket, method, params) })
  } catch (error) {
    reply({ error: error instanceof Error ? error.message : String(error) })
  }
}

const server = net.createServer((socket) => {
  pending.add(socket)
  socket.once('close', () => pending.delete(socket))
  socket.once('error', () => socket.destroy())
  socket.on('data', createLineDecoder((line) => { void handleLine(socket, line) }))
})

// claimEndpoint skips Windows, where a pipe leaves no stale file, so a daemon already serving it
// shows up only here: leave as the claim does elsewhere.
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') throw error
  console.error(`[antumi-daemon] another Antumi daemon is already serving ${paths.daemonSocket}`)
  process.exit(1)
})

server.listen(paths.daemonSocket, async () => {
  if (process.platform !== 'win32') {
    await chmod(paths.daemonSocket, 0o600)
  }
  console.log(`[antumi-daemon] listening on ${paths.daemonSocket}`)
})

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  awake.dispose()
  host.killAll()
  // Clients still connected (core) would keep close waiting; they reconnect to the next daemon.
  for (const socket of pending) socket.destroy()
  clients.destroy()
  // Windows ends this process's children with it, the taskkill still stopping an agent's own
  // children among them: leave once nothing is left to wait for, or shortly after.
  const finish = () => {
    if (process.platform === 'win32') setTimeout(() => process.exit(0), 250).unref()
    else process.exit(0)
  }
  server.close(finish)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
