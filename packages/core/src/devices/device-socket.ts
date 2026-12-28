import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { WebSocketServer, type RawData, type WebSocket } from 'ws'
import { DeviceInput } from '@antumi/protocol'
import type { Viewer } from './device-stream'

// The device process' own socket, which a panel connects to for one device's screen. It is bound to
// 127.0.0.1, and since any web page could open that, an address names a random token and a page of
// another origin than the app's is refused.

export type DeviceDoor = {
  // Takes the viewer in and answers how it leaves; null when the device's session is over.
  enter(viewer: Viewer): (() => void) | null
  input(input: DeviceInput): void
}

// Of the largest input, pasted text, with room for its escapes.
const MAX_MESSAGE = 256 * 1024

// The packaged interface is read from a file; in development it comes from a server on localhost.
// A program that is no browser sends none, and has the token.
export function allowedOrigin(origin: string | undefined): boolean {
  return origin === undefined || origin === 'file://' || /^http:\/\/localhost:\d{1,5}$/.test(origin)
}

function readInput(data: RawData, binary: boolean): DeviceInput | null {
  if (binary) return null
  try {
    return DeviceInput.safeParse(JSON.parse(data.toString())).data ?? null
  } catch {
    return null
  }
}

export class DeviceSocket {
  private readonly doors = new Map<string, DeviceDoor>()
  private readonly sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MAX_MESSAGE })
  private listening: Promise<{ server: Server; port: number }> | null = null

  // The address for one device's session, good until it is withdrawn.
  async address(door: DeviceDoor): Promise<{ url: string; withdraw(): void }> {
    const { port } = await this.listen()
    const token = randomBytes(32).toString('base64url')
    this.doors.set(token, door)
    return { url: `ws://127.0.0.1:${port}/${token}`, withdraw: () => void this.doors.delete(token) }
  }

  async close(): Promise<void> {
    this.doors.clear()
    this.sockets.clients.forEach((client) => client.terminate())
    const listening = await this.listening?.catch(() => null)
    listening?.server.close()
  }

  private listen(): Promise<{ server: Server; port: number }> {
    this.listening ??= new Promise((resolve, reject) => {
      const server = createServer((_request, response) => response.writeHead(404).end())
      server.on('upgrade', (request, socket, head) => {
        const door = this.doorFor(request)
        if (!door) {
          // Nobody else listens on a socket taken for an upgrade: a caller that hangs up on the answer
          // would end this process, and every device's screen with it.
          socket.on('error', () => socket.destroy())
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
          return
        }
        this.sockets.handleUpgrade(request, socket, head, (client) => this.enter(client, door))
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (typeof address === 'object' && address) resolve({ server, port: address.port })
      })
    })
    return this.listening
  }

  private doorFor(request: IncomingMessage): DeviceDoor | null {
    if (!allowedOrigin(request.headers.origin)) return null
    return this.doors.get((request.url ?? '').slice(1)) ?? null
  }

  private enter(client: WebSocket, door: DeviceDoor): void {
    client.on('error', () => client.terminate())
    const leave = door.enter({
      send: (data) => {
        if (client.readyState === client.OPEN) client.send(data)
      },
      get bufferedAmount() {
        return client.bufferedAmount
      },
      close: () => client.close()
    })
    if (!leave) {
      client.close()
      return
    }
    client.on('message', (data, binary) => {
      const input = readInput(data, binary)
      if (input) door.input(input)
    })
    client.on('close', leave)
  }
}
