import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLineDecoder, parseWhoamiSid, verifyDaemonToken } from '@antumi/protocol/node'
import { DaemonClients } from './daemon-clients'
import { createAuthenticatedDaemonServer, ensurePrivateSocketDir, windowsDaemonPipePath } from './daemon-server'

describe('authenticated daemon server', () => {
  const cleanups: Array<() => Promise<void> | void> = []

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  })

  async function startServer(token = 's3cr3t-token', authTimeoutMs = 5_000) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'antumi-daemon-auth-'))
    const socketPath = process.platform === 'win32'
      ? `\\\\.\\pipe\\antumi-auth-test-${randomUUID()}`
      : path.join(dir, 'd.sock')
    const clients = new DaemonClients()
    const dispatch = vi.fn(async (method: string) => {
      if (method === 'list') return { sessions: [] }
      return { ok: true }
    })
    const server = createAuthenticatedDaemonServer({
      token,
      dispatch: dispatch as unknown as Parameters<typeof createAuthenticatedDaemonServer>[0]['dispatch'],
      onAuthenticated: (socket) => clients.add(socket),
      authTimeoutMs
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(socketPath, resolve)
    })
    cleanups.push(async () => {
      clients.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
      rmSync(dir, { recursive: true, force: true })
    })
    return { socketPath, clients, dispatch }
  }

  function connectLines(socketPath: string) {
    const socket = net.connect(socketPath)
    const lines: unknown[] = []
    const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()))
    socket.on('error', () => {})
    socket.on('data', createLineDecoder((line) => lines.push(JSON.parse(line))))
    cleanups.push(() => { socket.destroy() })
    return {
      socket,
      lines,
      closed,
      ready: new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) }),
      send: (payload: object) => socket.write(`${JSON.stringify(payload)}\n`)
    }
  }

  it('rejects unauthenticated requests, wrong tokens, and idle connections without leaking broadcasts', async () => {
    const { socketPath, clients, dispatch } = await startServer('correct-token', 100)

    const unauth = connectLines(socketPath)
    await unauth.ready
    clients.publish({ event: 'exit', sessionId: 's1', exitCode: 0 })
    unauth.send({ id: 1, method: 'list', params: {} })
    await unauth.closed
    expect(unauth.lines).toEqual([{ id: 1, error: 'unauthorized' }])
    expect(dispatch).not.toHaveBeenCalled()

    const wrong = connectLines(socketPath)
    await wrong.ready
    wrong.send({ id: 2, method: 'auth', params: { token: 'wrong-token' } })
    await wrong.closed
    expect(wrong.lines).toEqual([{ id: 2, error: 'unauthorized' }])

    const idle = connectLines(socketPath)
    await idle.ready
    await idle.closed
    expect(idle.lines).toEqual([])
  })

  it('accepts valid first-frame auth, dispatches methods, and delivers broadcasts only after auth', async () => {
    const { socketPath, clients, dispatch } = await startServer('valid-token')
    const client = connectLines(socketPath)
    await client.ready
    client.send({ id: 1, method: 'auth', params: { token: 'valid-token' } })
    await vi.waitFor(() => expect(client.lines).toContainEqual({ id: 1, result: { ok: true } }))

    clients.publish({ event: 'exit', sessionId: 's1', exitCode: 0 })
    client.send({ id: 2, method: 'list', params: {} })
    await vi.waitFor(() => expect(client.lines).toContainEqual({ id: 2, result: { sessions: [] } }))
    expect(client.lines).toContainEqual({ event: 'exit', sessionId: 's1', exitCode: 0 })
    expect(dispatch).toHaveBeenCalledWith('list', {})
  })

  it('verifies tokens in constant time, generates unpredictable Windows pipes, and parses Windows SIDs', () => {
    expect(verifyDaemonToken('abc', 'abc')).toBe(true)
    expect(verifyDaemonToken('abc', 'abd')).toBe(false)
    expect(verifyDaemonToken('abc', 'abcd')).toBe(false)
    expect(windowsDaemonPipePath('\\\\.\\pipe\\antumi-daemon-v4-1234')).toMatch(/^\\\\\.\\pipe\\antumi-daemon-v4-1234-[0-9a-f]{32}$/)
    expect(parseWhoamiSid('"DESKTOP\\user","S-1-5-21-123-456-789-1001"\r\n')).toBe('S-1-5-21-123-456-789-1001')
  })

  it.skipIf(process.platform === 'win32')('refuses symlinked socket parent directories', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'antumi-dir-check-'))
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))
    const target = path.join(root, 'real')
    const link = path.join(root, 'link')
    await ensurePrivateSocketDir(target)
    symlinkSync(target, link, 'dir')
    await expect(ensurePrivateSocketDir(link)).rejects.toThrow(/symlink/)
  })
})
