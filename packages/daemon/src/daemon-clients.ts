import type { Writable } from 'node:stream'
import type { DaemonEvent } from '@antumi/protocol/node'

// A session's replay buffer does not bound the serialized events waiting on a socket.
const HIGH_WATER = 1024 * 1024
const UNPAUSABLE_LIMIT = 8 * 1024 * 1024
const STALL_MS = 30_000

export type OutputSource = { pause(): void; resume(): void }
// unpausable: how much output nothing could pause was queued since the socket last drained.
type Client = { held: Set<OutputSource>; unpausable: number; deadline?: NodeJS.Timeout }

export class DaemonClients {
  private readonly clients = new Map<Writable, Client>()

  private held(source: OutputSource): boolean {
    for (const client of this.clients.values()) if (client.held.has(source)) return true
    return false
  }

  add(socket: Writable): void {
    const client: Client = { held: new Set(), unpausable: 0 }
    this.clients.set(socket, client)
    const release = () => {
      clearTimeout(client.deadline)
      client.deadline = undefined
      client.unpausable = 0
      for (const source of client.held) {
        client.held.delete(source)
        if (!this.held(source)) source.resume()
      }
    }
    const remove = () => {
      this.clients.delete(socket)
      release()
    }
    socket.on('drain', release)
    socket.on('close', remove)
    socket.on('error', remove)
  }

  publish(event: DaemonEvent, source?: OutputSource): void {
    if (!this.clients.size) return
    const line = `${JSON.stringify(event)}\n`
    for (const [socket, client] of this.clients) {
      if (socket.destroyed || socket.write(line)) continue
      if (!source) {
        // Allow a pipe's exit drain to finish, but cap output from inherited pipes and PTYs without pause.
        // Only that output counts: a replay core asked for is as large as the limit by itself, and
        // dropping the connection over it would have core ask for it again.
        client.unpausable += line.length
        if (event.event !== 'exit' && client.unpausable >= UNPAUSABLE_LIMIT && socket.writableLength >= UNPAUSABLE_LIMIT) socket.destroy()
        continue
      }
      if (socket.writableLength < HIGH_WATER) continue
      // A reader that never comes back must not strand a running agent.
      client.deadline ??= setTimeout(() => socket.destroy(), STALL_MS).unref()
      if (!this.held(source)) source.pause()
      client.held.add(source)
    }
  }

  destroy(): void {
    for (const socket of this.clients.keys()) socket.destroy()
  }
}
