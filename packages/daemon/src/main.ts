import { randomBytes } from 'node:crypto'
import { chmod, mkdir } from 'node:fs/promises'
import net from 'node:net'
import { dirname } from 'node:path'
import {
  DAEMON_PROTOCOL_VERSION,
  antumiPaths,
  daemonSchemas,
  readDaemonEndpoint,
  removeDaemonEndpoint,
  restrictWindowsPathToCurrentUser,
  writeDaemonEndpoint,
  type DaemonMethod,
  type DaemonResult
} from '@antumi/protocol/node'
import packageJson from '../package.json' with { type: 'json' }
import { claimEndpoint } from './endpoint-claim'
import { createAuthenticatedDaemonServer, ensurePrivateSocketDir, windowsDaemonPipePath } from './daemon-server'
import { createSessionHost } from './session-host'
import { AwakeService } from './awake-service'
import { DaemonClients } from './daemon-clients'

// Packaged, the Electron binary runs the daemon as plain Node. Sessions inherit this process's
// environment, and the flag must not leak into them: it would turn any Electron app a shell or
// an agent starts into a Node interpreter.
delete process.env.ELECTRON_RUN_AS_NODE

const paths = antumiPaths()
await mkdir(paths.home, { recursive: true, mode: 0o700 })
if (process.platform === 'win32') {
  await restrictWindowsPathToCurrentUser(paths.home)
} else {
  await ensurePrivateSocketDir(dirname(paths.daemonSocket))
}

function pipeLive(pipePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(pipePath)
    socket.setTimeout(800, () => { socket.destroy(); resolve(false) })
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', () => resolve(false))
  })
}

let socketPath = paths.daemonSocket
if (process.platform === 'win32') {
  const existing = await readDaemonEndpoint(paths.home)
  if (existing?.socket && await pipeLive(existing.socket)) {
    console.error(`[antumi-daemon] another Antumi daemon is already serving ${existing.socket}`)
    process.exit(1)
  }
  socketPath = windowsDaemonPipePath(paths.daemonSocket)
} else {
  // The app starts a daemon whenever it starts core, trusting one already there to keep the socket:
  // the one started beside it says so in a line and leaves.
  await claimEndpoint(socketPath).catch((error: unknown) => {
    console.error(`[antumi-daemon] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}

const token = randomBytes(32).toString('hex')
const clients = new DaemonClients()
const awake = new AwakeService()
const host = createSessionHost((event, source) => clients.publish(event, source), awake, { version: packageJson.version, leave: () => shutdown() })

async function dispatch<M extends DaemonMethod>(method: M, raw: unknown): Promise<DaemonResult<M>> {
  const result = await host.handlers[method](daemonSchemas[method].params.parse(raw))
  return daemonSchemas[method].result.parse(result)
}

const server = createAuthenticatedDaemonServer({
  token,
  dispatch,
  onAuthenticated: (socket) => clients.add(socket)
})

// claimEndpoint skips Windows, where a pipe leaves no stale file, so a daemon already serving it
// shows up only here: leave as the claim does elsewhere.
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EADDRINUSE') throw error
  console.error(`[antumi-daemon] another Antumi daemon is already serving ${socketPath}`)
  process.exit(1)
})

const onListening = async () => {
  if (process.platform !== 'win32') {
    await chmod(socketPath, 0o600)
  }
  await writeDaemonEndpoint({ token, pid: process.pid, socket: socketPath, protocolVersion: DAEMON_PROTOCOL_VERSION }, paths.home)
  console.log(`[antumi-daemon] listening on ${socketPath}`)
}

if (process.platform === 'win32') {
  server.listen({ path: socketPath, exclusive: true }, () => { void onListening() })
} else {
  server.listen(socketPath, () => { void onListening() })
}

let shuttingDown = false
function shutdown(): void {
  if (shuttingDown) return
  shuttingDown = true
  awake.dispose()
  host.killAll()
  // Clients still connected (core) would keep close waiting; they reconnect to the next daemon.
  clients.destroy()
  // Windows ends this process's children with it, the taskkill still stopping an agent's own
  // children among them: leave once nothing is left to wait for, or shortly after.
  const finish = () => {
    if (process.platform === 'win32') setTimeout(() => process.exit(0), 250).unref()
    else process.exit(0)
  }
  void removeDaemonEndpoint(process.pid, paths.home).catch(() => {}).finally(() => {
    server.close(finish)
  })
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
