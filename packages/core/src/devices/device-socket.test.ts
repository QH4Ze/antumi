import { createConnection } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WebSocket } from 'ws'
import type { DeviceInput } from '@antumi/protocol'
import { allowedOrigin, DeviceSocket, type DeviceDoor } from './device-socket'
import type { Viewer } from './device-stream'

describe('the device process\' socket', () => {
  const sockets: DeviceSocket[] = []
  const clients: WebSocket[] = []
  afterEach(async () => {
    clients.splice(0).forEach((client) => client.terminate())
    await Promise.all(sockets.splice(0).map((socket) => socket.close()))
  })
  const open = async () => {
    const socket = new DeviceSocket()
    sockets.push(socket)
    const inputs: DeviceInput[] = []
    const state: { viewer: Viewer | null; left: number; full: boolean } = { viewer: null, left: 0, full: false }
    const door: DeviceDoor = {
      enter: (viewer) => {
        if (state.full) return null
        state.viewer = viewer
        return () => { state.left += 1 }
      },
      input: (input) => inputs.push(input)
    }
    return { ...await socket.address(door), socket, inputs, state }
  }
  const connect = (url: string, origin?: string) => new Promise<WebSocket>((resolve, reject) => {
    const client = new WebSocket(url, origin === undefined ? {} : { origin })
    clients.push(client)
    client.once('open', () => resolve(client))
    client.once('error', reject)
  })

  it('takes the app\'s origins and no web page\'s', () => {
    expect([undefined, 'file://', 'http://localhost:5173'].map(allowedOrigin)).toEqual([true, true, true])
    expect(['', 'null', 'https://localhost:5173', 'http://localhost.evil.com:80', 'http://localhost', 'https://example.com', 'http://127.0.0.1:8080'].map(allowedOrigin)).not.toContain(true)
  })

  it('lets in only who has the address and comes from the app', async () => {
    const { url } = await open()
    expect(url).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\/[\w-]{43}$/)
    await expect(connect(url, 'https://example.com')).rejects.toThrow('403')
    await expect(connect(`${url}x`)).rejects.toThrow('403')
    await expect(connect(url.replace(/[^/]+$/, ''))).rejects.toThrow('403')
    await connect(url, 'file://')
    // Again, as after a decoder's failure.
    await connect(url)
  })

  it('outlives a caller that is refused and hangs up on it', async () => {
    const { url } = await open()
    const { port } = new URL(url)
    const failed = vi.fn()
    process.on('uncaughtException', failed)
    try {
      await Promise.all(Array.from({ length: 20 }, () => new Promise<void>((resolve) => {
        const caller = createConnection(Number(port), '127.0.0.1', () => {
          caller.write('GET /nobody HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n', () => caller.resetAndDestroy())
        })
        caller.on('error', () => {})
        caller.on('close', () => resolve())
      })))
      await connect(url)
      expect(failed).not.toHaveBeenCalled()
    } finally {
      process.off('uncaughtException', failed)
    }
  })

  it('carries pictures out and valid input in', async () => {
    const { url, state, inputs } = await open()
    const client = await connect(url)
    const heard = new Promise((resolve) => client.once('message', (data, binary) => resolve([binary, data.toString()])))
    state.viewer?.send(Buffer.from('frame'))
    expect(await heard).toEqual([true, 'frame'])
    for (const data of ['no json', '{"type":"touch","phase":"down","x":2,"y":0}', '{"type":"reboot"}', '{"type":"touch","phase":"down","x":0.5,"y":0}']) client.send(data)
    client.send(Buffer.from('{"type":"rotate"}'))
    client.send('{"type":"button","button":"home"}')
    await expect.poll(() => inputs).toEqual([{ type: 'touch', phase: 'down', x: 0.5, y: 0 }, { type: 'button', button: 'home' }])
    client.close()
    await expect.poll(() => state.left).toBe(1)
  })

  it('refuses an address that was withdrawn, and one whose session is over', async () => {
    const { url, withdraw, state } = await open()
    state.full = true
    const client = await connect(url)
    await expect.poll(() => client.readyState).toBe(WebSocket.CLOSED)
    withdraw()
    await expect(connect(url)).rejects.toThrow('403')
  })
})
