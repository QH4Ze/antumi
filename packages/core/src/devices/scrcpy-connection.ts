import { spawn, type ChildProcess } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { connect, type Socket } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { commandFailure, type AdbDevice } from './android-adb'
import { SCRCPY_VERSION } from './scrcpy-protocol'

// scrcpy's server on one emulator, reached over an adb forward: a video socket when the screen is
// wanted, and a control socket. Nothing is installed: the server is a file on the device while it
// runs, and removes itself.

const CONNECT_TIMEOUT_MS = 20_000
const RETRY_MS = 60
// Longest side of the picture: sharp in a panel on a dense screen, light on the encoder.
const MAX_SIZE = 1920

export type ConnectionEvents = {
  video(chunk: Buffer): void
  control(chunk: Buffer): void
  // Once, unless it was closed from here.
  ended(message: string | null): void
}

export type ScrcpyConnection = { send(message: Buffer): void; close(): Promise<void> }

export function serverCommand(file: string, socket: string, options: { video: boolean; clipboard: boolean }): string {
  return [
    `CLASSPATH=${file}`, 'app_process', '/', 'com.genymobile.scrcpy.Server', SCRCPY_VERSION, `scid=${socket}`,
    'log_level=warn', 'tunnel_forward=true', 'send_device_meta=false', 'audio=false', `video=${options.video}`,
    ...(options.video ? ['video_codec=h264', `max_size=${MAX_SIZE}`, 'video_bit_rate=8000000', 'max_fps=60'] : []),
    `clipboard_autosync=${options.clipboard}`
  ].join(' ')
}

// A socket of the server's. The forward takes a connection before the server listens and drops it
// again; the byte the server sends first is what tells them apart.
function dial(port: number, firstByte: boolean, signal: AbortSignal): Promise<{ socket: Socket; rest: Buffer } | null> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: '127.0.0.1', noDelay: true })
    const settle = (result: { socket: Socket; rest: Buffer } | null) => {
      socket.removeAllListeners()
      signal.removeEventListener('abort', refuse)
      // Until its owner listens; without one an error would end the process.
      socket.on('error', () => {})
      socket.pause()
      if (!result) socket.destroy()
      resolve(result)
    }
    const refuse = () => settle(null)
    signal.addEventListener('abort', refuse)
    socket.once('error', refuse)
    socket.once('close', refuse)
    if (firstByte) socket.once('data', (chunk: Buffer) => settle({ socket, rest: chunk.subarray(1) }))
    else socket.once('connect', () => settle({ socket, rest: Buffer.alloc(0) }))
  })
}

export async function connectScrcpy(device: AdbDevice, server: string, options: { video: boolean; clipboard: boolean }, events: ConnectionEvents): Promise<ScrcpyConnection> {
  const id = randomInt(1, 0x7fffffff).toString(16).padStart(8, '0')
  const file = `/data/local/tmp/antumi-scrcpy-${id}.jar`
  await device.run(['push', server, file], { timeout: 60_000 })
  // adb chooses the port, and says which.
  const port = Number((await device.run(['forward', 'tcp:0', `localabstract:scrcpy_${id}`])).trim())
  if (!Number.isInteger(port) || port <= 0) throw new Error('adb gave no port')

  const sockets: Socket[] = []
  const gone = new AbortController()
  let said = ''
  let closed = false
  let ready = false
  let child: ChildProcess | null = null

  const close = async () => {
    if (closed) return
    closed = true
    gone.abort()
    sockets.forEach((socket) => socket.destroy())
    child?.kill()
    await device.run(['forward', '--remove', `tcp:${port}`]).catch(() => {})
  }
  const end = (message: string | null) => {
    if (closed) return
    void close()
    if (ready) events.ended(message)
  }

  try {
    child = spawn(device.adb.file, ['-s', device.serial, 'shell', serverCommand(file, id, options)], { env: device.adb.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    for (const output of [child.stdout, child.stderr]) output?.on('data', (chunk: Buffer) => { said = (said + chunk.toString('utf8')).slice(-1_000) })
    child.once('error', (error) => {
      said = commandFailure(error)
      gone.abort()
      end(said)
    })
    child.once('exit', () => {
      gone.abort()
      end(said.trim() || null)
    })

    const deadline = AbortSignal.any([gone.signal, AbortSignal.timeout(CONNECT_TIMEOUT_MS)])
    let first = await dial(port, true, deadline)
    while (!first && !deadline.aborted) {
      await delay(RETRY_MS)
      first = await dial(port, true, deadline)
    }
    if (first) sockets.push(first.socket)
    const control = options.video && first ? await dial(port, false, deadline) : first
    if (control && control !== first) sockets.push(control.socket)
    if (!first || !control || closed) throw new Error(said.trim() || '连不上模拟器的画面')

    const listen = (socket: Socket, rest: Buffer, hear: (chunk: Buffer) => void) => {
      const take = (chunk: Buffer) => {
        try {
          hear(chunk)
        } catch (error) {
          end(error instanceof Error ? error.message : String(error))
        }
      }
      socket.on('error', () => end(null))
      socket.on('close', () => end(null))
      if (rest.length) take(rest)
      socket.on('data', take)
      socket.resume()
    }
    ready = true
    listen(control.socket, control === first ? first.rest : control.rest, (chunk) => events.control(chunk))
    if (control !== first) listen(first.socket, first.rest, (chunk) => events.video(chunk))
    return {
      send: (message) => {
        if (!closed) control.socket.write(message)
      },
      close
    }
  } catch (error) {
    await close()
    throw error
  }
}
