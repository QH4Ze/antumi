import { appendFileSync, mkdirSync, openSync, closeSync, fstatSync, ftruncateSync, readSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { z } from 'zod'
import { ChatReference, ChatImage, ChatItem, ChatModelRequest, ChatOption } from '@antumi/protocol'
import type { ChatRecord } from './chat-driver'

const CHUNK_BYTES = 256 * 1024
const MAX_LINE_BYTES = 128 * 1024 * 1024
const WRITE_CHARS = 1024 * 1024
const INCOMING = Buffer.from('{"dir":"in",')
const Level = z.enum(['info', 'warning', 'error']).catch('info')
const Images = z.array(ChatImage).optional()
const LogLine = z.discriminatedUnion('dir', [
  z.object({ dir: z.literal('receipt'), at: z.number(), ref: z.string() }),
  z.object({ dir: z.literal('undelivered'), at: z.number(), ref: z.string(), requeued: z.boolean().optional() }),
  z.object({ dir: z.literal('retry'), at: z.number(), noticeId: z.string(), ref: z.string() }),
  // end: the output offset just past this frame's line, so a restart knows where to pick up.
  z.object({ dir: z.literal('in'), at: z.number(), frame: z.unknown(), end: z.number().optional() }),
  z.object({ dir: z.literal('out'), at: z.number(), frame: z.unknown(), ref: z.string().optional(), images: Images, references: z.array(ChatReference).optional(), strict: z.boolean().optional(), deliveryAttempt: z.string().optional(), literalSlashPrompt: z.boolean().optional() }),
  z.object({
    dir: z.literal('note'),
    at: z.number(),
    level: Level,
    text: z.string(),
    id: z.string().optional(),
    // retryCursorTurn is what logs written before the action was renamed carry.
    action: z.object({ kind: z.enum(['retryTurn', 'retryCursorTurn']).transform(() => 'retryTurn' as const), userItemId: z.string(), stop: z.boolean().optional(), sync: z.boolean().optional() }).nullable().optional()
  }),
  z.object({ dir: z.literal('option'), at: z.number(), option: ChatOption, value: z.string() }),
  z.object({ dir: z.literal('queue'), at: z.number(), text: z.string().nullable(), ref: z.string().optional(), images: Images, references: z.array(ChatReference).optional(), release: z.boolean().optional(), held: z.boolean().optional(), before: z.string().optional(), move: z.enum(['up', 'down']).optional(), edit: z.boolean().optional(), deliveryAttempt: z.string().optional(), literalSlashPrompt: z.boolean().optional() }),
  z.object({ dir: z.literal('reply'), at: z.number(), requestId: z.string(), answers: z.record(z.string(), z.array(z.string())).nullable() }),
  z.object({ dir: z.literal('exit'), at: z.number(), code: z.number().nullable(), stderr: z.string() }),
  z.object({ dir: z.literal('requests'), at: z.number(), turn: z.string(), requests: z.array(ChatModelRequest) }),
  z.object({ dir: z.literal('item'), at: z.number(), item: ChatItem }),
  z.object({
    dir: z.literal('ask'),
    at: z.number(),
    requestId: z.string(),
    ask: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('browser-host'), host: z.string(), url: z.string() }),
      z.object({ kind: z.literal('browser-upload'), site: z.string(), files: z.array(z.string()) }),
      z.object({ kind: z.literal('terminal-run'), command: z.string(), cwd: z.string() }),
      z.object({ kind: z.enum(['pull-request', 'device-app']), title: z.string(), detail: z.string() })
    ])
  }),
  z.object({
    dir: z.literal('answer'),
    at: z.number(),
    requestId: z.string(),
    resolution: z.enum(['allowed', 'allowedForSession', 'denied', 'cancelled']).catch('cancelled'),
    message: z.string().optional(),
    chosen: z.string().optional()
  })
])

export type LoggedRecord = ChatRecord & { end?: number }

export function parseChatRecord(line: string): LoggedRecord | null {
  try {
    const parsed = LogLine.safeParse(JSON.parse(line))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

// A chat stage's record of what passed between Antumi and the agent, one JSON line each. It is
// the stage's history: the chat view is rebuilt from it, so it is written before anything acts on it.
export class ChatLog {
  private ready = false

  constructor(readonly file: string) {}

  static of(sessionsRoot: string, conversationId: string, stageId: string): ChatLog {
    return new ChatLog(path.join(sessionsRoot, conversationId, 'stages', `${stageId}.jsonl`))
  }

  // Rebuild a stage one record at a time. Older logs can hold gigabytes of tool data.
  *records(options: { deliveryOnly?: boolean } = {}): Generator<LoggedRecord> {
    let fd: number
    try {
      fd = openSync(this.file, 'r')
    } catch {
      return
    }
    try {
      let buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, fstatSync(fd).size))
      let pending = 0
      let skipping = false
      while (buffer.length) {
        const count = readSync(fd, buffer, pending, buffer.length - pending, null)
        const end = pending + count
        let start = 0
        // Split on bytes so a read through a UTF-8 character never corrupts a line.
        const block = buffer.subarray(0, end)
        for (let newline = block.indexOf(10, pending); newline !== -1; newline = block.indexOf(10, start)) {
          // For a receipt check, avoid decoding even one multi-megabyte tool notification.
          if (!skipping && !(options.deliveryOnly && block.subarray(start, start + INCOMING.length).equals(INCOMING))) {
            const record = parseChatRecord(block.toString('utf8', start, newline))
            if (record) yield record
          }
          skipping = false
          start = newline + 1
        }
        if (!count) {
          const last = !skipping && start < end ? parseChatRecord(block.toString('utf8', start)) : null
          if (last) yield last
          break
        }
        pending = end - start
        // A damaged line without a newline must not grow the buffer to the size of the log.
        if (!skipping && pending >= MAX_LINE_BYTES) {
          console.warn('[antumi-core] skipping oversized chat log line')
          skipping = true
        }
        if (skipping) pending = 0
        else if (pending === buffer.length) {
          const larger = Buffer.allocUnsafe(buffer.length * 2)
          buffer.copy(larger)
          buffer = larger
        } else if (pending) buffer.copyWithin(0, start, end)
      }
    } finally {
      closeSync(fd)
    }
  }

  // Delivery, retries and the queue never need the agent's output.
  deliveryRecords(): LoggedRecord[] {
    const records: LoggedRecord[] = []
    for (const record of this.records({ deliveryOnly: true })) {
      if (record.dir !== 'in' && record.dir !== 'item' && record.dir !== 'requests') records.push(record)
    }
    return records
  }

  // Taken one at a time and written in bounded pieces, so a whole log can be copied into another.
  append(records: Iterable<LoggedRecord>): void {
    let lines = ''
    for (const record of records) {
      lines += `${JSON.stringify(record)}\n`
      if (lines.length < WRITE_CHARS) continue
      this.write(lines)
      lines = ''
    }
    if (lines) this.write(lines)
  }

  private write(lines: string): void {
    if (!this.ready) {
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
      this.dropTornLine()
      this.ready = true
    }
    appendFileSync(this.file, lines, { mode: 0o600 })
  }

  // Imported stages have no process or output offset; their ordered snapshot can be replaced.
  replaceImported(records: readonly LoggedRecord[]): void {
    if (records.some((record) => record.dir !== 'item')) throw new Error('an imported snapshot contains only items')
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, records.map((record) => `${JSON.stringify(record)}\n`).join(''), { mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.file)
    } finally { rmSync(temporary, { force: true }) }
  }

  // A crash mid-write leaves half a line; appending after it would glue two records together.
  private dropTornLine(): void {
    let fd: number
    try {
      fd = openSync(this.file, 'r+')
    } catch {
      return
    }
    try {
      const size = fstatSync(fd).size
      const block = Buffer.allocUnsafe(Math.min(size, CHUNK_BYTES))
      for (let end = size; end > 0;) {
        const start = Math.max(0, end - block.length)
        const length = readSync(fd, block, 0, end - start, start)
        if (length !== end - start) throw new Error('short read while repairing chat log')
        const newline = block.subarray(0, length).lastIndexOf(10)
        if (newline >= 0 || start === 0) {
          const complete = start + newline + 1
          if (complete !== size) ftruncateSync(fd, complete)
          break
        }
        end = start
      }
    } finally {
      closeSync(fd)
    }
  }
}
