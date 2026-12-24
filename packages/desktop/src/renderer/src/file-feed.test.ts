import { describe, expect, it, vi } from 'vitest'
import { MAX_FILE_CHUNK_BYTES, type FileBytes } from '@antumi/protocol'
import { FileFeed, readWholeFile, type FileMessage } from './file-feed'

// A file on disk, read as core reads it.
class Disk {
  file: { bytes: Buffer; mtimeMs: number } | null
  refusal: 'too-large' | 'unreadable' | null = null
  reads: number[] = []
  // Runs before each answer, for a file that changes while it is read.
  before = async () => {}
  constructor(text: string | Buffer) { this.file = { bytes: Buffer.from(text), mtimeMs: 1 } }
  write(text: string | Buffer) { this.file = { bytes: Buffer.from(text), mtimeMs: (this.file?.mtimeMs ?? 1) + 1 } }
  read = async (offset: number, length: number): Promise<FileBytes> => {
    this.reads.push(length)
    await this.before()
    if (this.refusal) return { kind: 'unavailable', reason: this.refusal }
    if (!this.file) return { kind: 'unavailable', reason: 'not-found' }
    return { kind: 'bytes', base64: this.file.bytes.subarray(offset, offset + length).toString('base64'), size: this.file.bytes.length, mtimeMs: this.file.mtimeMs }
  }
}
const heard = (messages: FileMessage[]) => messages.map((message) => message.kind === 'file' ? Buffer.from(message.file.bytes).toString() : null)
const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('reading a whole file', () => {
  it('joins its pieces, an empty file having one', async () => {
    const big = Buffer.alloc(MAX_FILE_CHUNK_BYTES * 2 + 3, 'ab')
    const disk = new Disk(big)
    const read = await readWholeFile(disk.read, () => true)
    expect(read?.kind === 'file' && big.equals(Buffer.from(read.bytes))).toBe(true)
    expect(disk.reads).toHaveLength(3)
    expect(await readWholeFile(new Disk('').read, () => true)).toMatchObject({ kind: 'file', size: 0 })
  })

  it('starts over when the file changes between pieces, and gives up on one that keeps changing', async () => {
    const disk = new Disk(Buffer.alloc(MAX_FILE_CHUNK_BYTES + 1, 'a'))
    disk.before = async () => { if (disk.reads.length === 2) disk.write(Buffer.alloc(MAX_FILE_CHUNK_BYTES + 1, 'b')) }
    const read = await readWholeFile(disk.read, () => true)
    expect(read?.kind === 'file' && Buffer.from(read.bytes).equals(Buffer.alloc(MAX_FILE_CHUNK_BYTES + 1, 'b'))).toBe(true)
    disk.before = async () => disk.write(Buffer.alloc(MAX_FILE_CHUNK_BYTES + 1, 'c'))
    expect(await readWholeFile(disk.read, () => true)).toEqual({ kind: 'unavailable', reason: 'changing' })
  })

  it('stops between pieces once nobody waits for it', async () => {
    const disk = new Disk(Buffer.alloc(MAX_FILE_CHUNK_BYTES * 3))
    expect(await readWholeFile(disk.read, () => disk.reads.length < 2)).toBeNull()
    expect(disk.reads).toHaveLength(2)
  })
})

describe('the file a viewer is fed', () => {
  const start = (disk: Disk) => {
    const messages: FileMessage[] = []
    const problems = vi.fn()
    const feed = new FileFeed({ name: 'A.DOCX', extension: 'docx' }, disk.read, problems)
    return { feed, messages, problems, detach: feed.attach((message) => messages.push(message)) }
  }

  it('is read again only when it changed on disk', async () => {
    const disk = new Disk('one')
    const { feed, messages } = start(disk)
    await settled()
    expect(messages[0]).toMatchObject({ kind: 'file', file: { name: 'A.DOCX', extension: 'docx', size: 3, modifiedAt: 1 } })
    await feed.refresh()
    expect(disk.reads).toEqual([MAX_FILE_CHUNK_BYTES, 0])
    disk.write('second')
    await feed.refresh()
    expect(heard(messages)).toEqual(['one', 'second'])
  })

  it('says once that it is gone, and hands it over again when it is back', async () => {
    const disk = new Disk('one')
    const { feed, messages } = start(disk)
    await settled()
    const { file } = disk
    disk.file = null
    await feed.refresh()
    await feed.refresh()
    disk.file = file
    await feed.refresh()
    expect(heard(messages)).toEqual(['one', null, 'one'])
  })

  it('reports what keeps it from being shown, leaving the frame the version it has', async () => {
    const disk = new Disk('one')
    const { feed, messages, problems } = start(disk)
    await settled()
    disk.refusal = 'too-large'
    await feed.refresh()
    expect(problems).toHaveBeenLastCalledWith('too-large')
    disk.refusal = null
    await feed.refresh()
    expect(problems).toHaveBeenLastCalledWith(null)
    expect(heard(messages)).toEqual(['one'])
  })

  it('posts nothing to a frame let go of, and starts afresh for the next one', async () => {
    const disk = new Disk('one')
    const { feed, messages, detach } = start(disk)
    detach()
    await settled()
    expect(messages).toEqual([])
    const next: FileMessage[] = []
    const old = feed.attach(() => { throw new Error('dead frame') })
    feed.attach((message) => next.push(message))
    old()
    await settled()
    expect(heard(next)).toEqual(['one'])
  })

  it('looks once more after a read it was refreshed during, rather than dropping that read', async () => {
    const disk = new Disk('one')
    const { feed, messages } = start(disk)
    for (let index = 0; index < 5; index += 1) void feed.refresh()
    await settled()
    expect(disk.reads).toEqual([MAX_FILE_CHUNK_BYTES, 0])
    expect(heard(messages)).toEqual(['one'])
  })

  it('takes a failed read for an unreadable file', async () => {
    const problems = vi.fn()
    new FileFeed({ name: 'a', extension: '' }, () => Promise.reject(new Error('closed')), problems).attach(() => {})
    await settled()
    expect(problems).toHaveBeenLastCalledWith('unreadable')
  })
})
