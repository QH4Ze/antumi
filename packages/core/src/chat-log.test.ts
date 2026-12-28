import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ChatLog } from './chat-log'

describe('ChatLog', () => {
  let root: string
  let log: ChatLog

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'antumi-chat-log-'))
    log = new ChatLog(path.join(root, 'stage.jsonl'))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('streams records across reads, including a split UTF-8 character and a final line without a newline', () => {
    const prefix = '{"dir":"in","at":1,"frame":"'
    const frame = 'a'.repeat(256 * 1024 - prefix.length - 1) + '你好🌱' + 'b'.repeat(1024 * 1024)
    const incoming = { dir: 'in', at: 1, frame, end: 9_323_953_327 }
    const receipt = { dir: 'receipt', at: 2, ref: 'prompt' }
    writeFileSync(log.file, [JSON.stringify(incoming), '', 'broken', JSON.stringify(receipt)].join('\n'))
    expect([...log.records()]).toEqual([incoming, receipt])
    expect(log.deliveryRecords()).toEqual([receipt])
  })

  it('copies another log in bounded writes', () => {
    const records = Array.from({ length: 7 }, (_, at) => ({ dir: 'in' as const, at, frame: `${at}你好`.repeat(100_000) }))
    log.append(records)
    const copy = new ChatLog(path.join(root, 'copy', 'stage.jsonl'))
    copy.append(log.records())
    expect([...copy.records()]).toEqual(records)
    expect(readFileSync(copy.file).equals(readFileSync(log.file))).toBe(true)
    copy.append([])
    expect([...copy.records()]).toHaveLength(7)
  })

  it('repairs only the incomplete tail when appending after a crash', () => {
    const sent = { dir: 'out' as const, at: 1, frame: {}, ref: 'prompt' }
    const receipt = { dir: 'receipt' as const, at: 2, ref: 'prompt' }
    expect([...log.records()]).toEqual([])
    log.append([sent])
    appendFileSync(log.file, '{"dir":"in","at":2,"frame":"' + 'x'.repeat(800_000))
    expect([...log.records()]).toEqual([sent])
    new ChatLog(log.file).append([receipt])
    expect([...log.records()]).toEqual([sent, receipt])
  })
})
