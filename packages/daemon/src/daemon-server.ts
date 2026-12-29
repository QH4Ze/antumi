import { randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir } from 'node:fs/promises'
import net from 'node:net'
import {
  DaemonAuthParams,
  DaemonRequest,
  createLineDecoder,
  isDaemonMethod,
  verifyDaemonToken,
  type DaemonMethod,
  type DaemonResult
} from '@antumi/protocol/node'

const DEFAULT_AUTH_TIMEOUT_MS = 5_000

// Ensures the Unix socket's parent directory is a real, owner-only 0o700 directory (never a
// symlink or another user's directory inside a shared temp folder).
export async function ensurePrivateSocketDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error(`refusing to use non-directory or symlink socket folder: ${dir}`)
  }
  if (typeof process.getuid === 'function' && info.uid !== process.getuid()) {
    throw new Error(`refusing to use socket folder owned by uid ${info.uid}: ${dir}`)
  }
  await chmod(dir, 0o700)
}

// Appends 128 bits of entropy to the Windows named pipe so another local user cannot predict or
// pre-create the pipe name; core discovers it from owner-only daemon.json.
export function windowsDaemonPipePath(basePipe: string): string {
  return `${basePipe}-${randomBytes(16).toString('hex')}`
}

export function createAuthenticatedDaemonServer(options: {
  token: string
  dispatch: <M extends DaemonMethod>(method: M, raw: unknown) => Promise<DaemonResult<M>>
  onAuthenticated: (socket: net.Socket) => void
  authTimeoutMs?: number
}): net.Server {
  const { token, dispatch, onAuthenticated, authTimeoutMs = DEFAULT_AUTH_TIMEOUT_MS } = options

  return net.createServer((socket) => {
    let authenticated = false
    const authTimer = setTimeout(() => {
      if (!authenticated) socket.destroy()
    }, authTimeoutMs)
    authTimer.unref()

    const cleanup = () => {
      clearTimeout(authTimer)
    }

    const handleLine = async (line: string): Promise<void> => {
      let request
      try {
        request = DaemonRequest.parse(JSON.parse(line))
      } catch {
        if (!authenticated) socket.destroy()
        return
      }
      const { id, method, params } = request
      const reply = (body: object) => {
        if (!socket.destroyed) socket.write(`${JSON.stringify({ id, ...body })}\n`)
      }
      if (!authenticated) {
        if (method !== 'auth') {
          reply({ error: 'unauthorized' })
          socket.destroy()
          return
        }
        const parsed = DaemonAuthParams.safeParse(params)
        if (!parsed.success || !verifyDaemonToken(parsed.data.token, token)) {
          reply({ error: 'unauthorized' })
          socket.destroy()
          return
        }
        authenticated = true
        clearTimeout(authTimer)
        onAuthenticated(socket)
        reply({ result: { ok: true } })
        return
      }
      if (!isDaemonMethod(method)) {
        reply({ error: 'unknown-method' })
        return
      }
      try {
        reply({ result: await dispatch(method, params) })
      } catch (error) {
        reply({ error: error instanceof Error ? error.message : String(error) })
      }
    }

    socket.on('data', createLineDecoder((line) => { void handleLine(line) }))
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  })
}
