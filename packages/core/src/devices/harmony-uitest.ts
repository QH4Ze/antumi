import { connect as openSocket, createServer, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import type { HdcDevice } from './harmony-hdc'

// The emulator's test service as DevEco Studio speaks to it: each message is a mark, the caller's
// number, its length, JSON, and a mark. Only this one number is answered in the same way; with any
// other the answers come bare. A picture asked for comes as JPEGs in the same wrapping.

const HEAD = Buffer.from('_uitestkit_rpc_message_head_')
const TAIL = Buffer.from('_uitestkit_rpc_message_tail_')
const CALLER = 1145141919
const BEFORE = HEAD.length + 8
const MAX_MESSAGE = 32 * 1024 * 1024
const REQUEST_MS = 10_000
const CONNECT_TRIES = 20
const CONNECT_MS = 150

export function wrap(body: string): Buffer {
  const bytes = Buffer.from(body)
  const numbers = Buffer.alloc(8)
  numbers.writeInt32BE(CALLER, 0)
  numbers.writeInt32BE(bytes.length, 4)
  return Buffer.concat([HEAD, numbers, bytes, TAIL])
}

// Bytes as they arrive, out as whole messages.
export class MessageReader {
  private chunks: Buffer[] = []
  private held = 0
  // Of the message being read, once its length is known.
  private needed = BEFORE

  push(chunk: Buffer): Buffer[] {
    this.chunks.push(chunk)
    this.held += chunk.length
    const messages: Buffer[] = []
    // Joined only when there is something to read: a picture comes in many pieces.
    while (this.held >= this.needed) {
      const data = this.chunks.length === 1 && this.chunks[0] ? this.chunks[0] : Buffer.concat(this.chunks)
      this.chunks = [data]
      if (!data.subarray(0, HEAD.length).equals(HEAD)) throw new Error('not a message of the test service')
      const length = data.readInt32BE(HEAD.length + 4)
      if (length < 0 || length > MAX_MESSAGE) throw new Error('a message too long')
      const end = BEFORE + length
      if (data.length < end + TAIL.length) {
        this.needed = end + TAIL.length
        break
      }
      if (!data.subarray(end, end + TAIL.length).equals(TAIL)) throw new Error('a message without an end')
      messages.push(data.subarray(BEFORE, end))
      const rest = data.subarray(end + TAIL.length)
      this.chunks = rest.length ? [rest] : []
      this.held = rest.length
      this.needed = BEFORE
    }
    return messages
  }
}

export const isJpeg = (data: Uint8Array) => data[0] === 0xff && data[1] === 0xd8

// A JPEG's size, from its frame header.
export function jpegSize(data: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let at = 2; at + 9 < data.length;) {
    if (view.getUint8(at) !== 0xff) return null
    const marker = view.getUint8(at + 1)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
    at += 2 + view.getUint16(at + 2)
  }
  return null
}

type Reply = { result?: unknown; exception?: unknown }
type Waiting = { resolve(reply: Reply): void; reject(error: Error): void }

function problemIn(reply: Reply): string | null {
  const { exception } = reply
  if (exception === undefined || exception === null) return null
  if (typeof exception === 'object' && 'message' in exception) return String(exception.message)
  return String(exception) || 'the test service refused'
}

export type Pictures = (jpeg: Buffer) => void

// One connection. Requests are answered in the order they were made.
export class UitestConnection {
  private readonly reader = new MessageReader()
  private readonly waiting: Waiting[] = []
  private pictures: Pictures | null = null
  private ending: Error | null = null
  ended: (() => void) | null = null

  constructor(private readonly socket: Socket) {
    socket.setNoDelay(true)
    socket.on('data', (chunk) => this.read(typeof chunk === 'string' ? Buffer.from(chunk) : chunk))
    socket.on('error', (error) => { this.ending ??= error })
    socket.on('close', () => this.finish())
  }

  get open(): boolean {
    return this.ending === null && !this.socket.destroyed
  }

  async request(method: 'callHypiumApi' | 'Gestures' | 'Captures', params: Record<string, unknown>): Promise<unknown> {
    if (!this.open) throw this.ending ?? new Error('disconnected')
    let timer: NodeJS.Timeout | undefined
    try {
      const reply = await new Promise<Reply>((resolve, reject) => {
        this.waiting.push({ resolve, reject })
        timer = setTimeout(() => this.close(new Error('the test service does not answer')), REQUEST_MS)
        this.socket.write(wrap(JSON.stringify({ module: 'com.ohos.devicetest.hypiumApiHelper', method, params })))
      })
      const problem = problemIn(reply)
      if (problem !== null) throw new Error(problem)
      return reply.result
    } finally {
      clearTimeout(timer)
    }
  }

  driver(api: string, args: unknown[]): Promise<unknown> {
    return this.request('callHypiumApi', { api: `Driver.${api}`, this: api === 'create' ? null : 'Driver#0', args, message_type: 'hypium' })
  }

  // From here on every change of the screen is a picture. The service makes them for one asker at
  // a time, and may not have noticed yet that the last one went.
  async capture(scale: number, pictures: Pictures): Promise<void> {
    this.pictures = pictures
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.request('Captures', { api: 'startCaptureScreen', args: { options: { displayId: 0, scale } } })
        return
      } catch (error) {
        if (!this.open || attempt === 6) throw error
        await this.request('Captures', { api: 'stopCaptureScreen', args: [] }).catch(() => {})
        await delay(200)
      }
    }
  }

  async layout(): Promise<unknown> {
    return this.request('Captures', { api: 'captureLayout', args: [] })
  }

  close(reason: Error = new Error('disconnected')): void {
    this.ending ??= reason
    this.socket.destroy()
  }

  private read(chunk: Buffer): void {
    let messages: Buffer[]
    try {
      messages = this.reader.push(chunk)
    } catch (error) {
      return this.close(error instanceof Error ? error : new Error(String(error)))
    }
    let latest: Buffer | null = null
    for (const message of messages) {
      if (isJpeg(message)) latest = message
      else this.answer(message)
    }
    // Of several that waited, only the last is still what the screen shows.
    if (latest) this.pictures?.(latest)
  }

  private answer(message: Buffer): void {
    const waiting = this.waiting.shift()
    try {
      const reply: unknown = JSON.parse(message.toString('utf8'))
      waiting?.resolve(typeof reply === 'object' && reply ? reply : {})
    } catch {
      waiting?.reject(new Error('an answer that cannot be read'))
    }
  }

  private finish(): void {
    const reason = this.ending ??= new Error('disconnected')
    this.waiting.splice(0).forEach(({ reject }) => reject(reason))
    this.ended?.()
  }
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  if (!address || typeof address === 'string') throw new Error('no free port')
  return address.port
}

function dial(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = openSocket(port, '127.0.0.1')
    socket.once('error', reject)
    socket.once('connect', () => {
      socket.off('error', reject)
      resolve(socket)
    })
  })
}

export type Forward = { connect(): Promise<UitestConnection>; remove(): Promise<void> }

// A port of this computer's leading to the service. hdc gives up listening there once the service
// was not found at the other end, so it is laid anew until the service answers.
export async function forwardToService(device: HdcDevice, remote: string): Promise<Forward> {
  let rule: string[] = []
  let port = 0
  const lay = async () => {
    port = await freePort()
    rule = [`tcp:${port}`, remote]
    await device.run(['fport', ...rule])
  }
  const remove = async () => {
    const [local, far] = rule
    rule = []
    if (local && far) await device.run(['fport', 'rm', local, far], { timeout: 5_000 }).catch(() => {})
  }
  const connect = async () => {
    const connection = new UitestConnection(await dial(port))
    try {
      await connection.driver('create', [])
      return connection
    } catch (error) {
      connection.close()
      throw error
    }
  }
  for (let attempt = 1; ; attempt += 1) {
    try {
      await lay()
      ;(await connect()).close()
      return { connect, remove }
    } catch (error) {
      await remove()
      if (attempt === CONNECT_TRIES) throw error
      await delay(CONNECT_MS)
    }
  }
}
