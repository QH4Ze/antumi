import { MAX_FILE_CHUNK_BYTES, MAX_FILE_VIEW_BYTES, type FileBytes, type PluginPageFile } from '@antumi/protocol'
import { base64ToBytes } from './base64'

// Hands a file viewer's frame its file: read in pieces, again only when it changed on disk.

export type FileProblem = Extract<FileBytes, { kind: 'unavailable' }>['reason'] | 'changing'
type Read = (offset: number, length: number) => Promise<FileBytes>
type Version = { size: number; mtimeMs: number }
type Whole = Version & { kind: 'file'; bytes: ArrayBuffer }

const same = (a: Version, b: Version) => a.size === b.size && a.mtimeMs === b.mtimeMs
const ATTEMPTS = 3

// The whole file, from pieces of one version of it: it starts over when the file changes meanwhile,
// and gives up on one that will not hold still. Null once `wanted` says nobody waits for it.
export async function readWholeFile(read: Read, wanted: () => boolean, limit = MAX_FILE_VIEW_BYTES): Promise<Whole | { kind: 'unavailable'; reason: FileProblem } | null> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    let whole: { version: Version; bytes: Uint8Array<ArrayBuffer> } | null = null
    let at = 0
    while (true) {
      const piece = await read(at, MAX_FILE_CHUNK_BYTES)
      if (!wanted()) return null
      if (piece.kind === 'unavailable') return piece
      if (piece.size > limit) return { kind: 'unavailable', reason: 'too-large' }
      whole ??= { version: { size: piece.size, mtimeMs: piece.mtimeMs }, bytes: new Uint8Array(piece.size) }
      const { version, bytes } = whole
      const part = base64ToBytes(piece.base64)
      if (!same(piece, version) || part.length > version.size - at) break
      bytes.set(part, at)
      at += part.length
      if (at === version.size) return { kind: 'file', ...version, bytes: bytes.buffer }
      if (part.length === 0) break
    }
  }
  return { kind: 'unavailable', reason: 'changing' }
}

// What a frame hears of its file (PluginPageHostMessage).
export type FileMessage = { kind: 'file'; file: PluginPageFile } | { kind: 'fileGone' }

export class FileFeed {
  private post: ((message: FileMessage) => void) | null = null
  // The version the frame has; null once told it is gone, undefined before anything.
  private given: Version | null | undefined
  private running = false
  private again = false

  // onProblem: why the file cannot be shown now, null when it is or was deleted, which the frame says.
  constructor(private readonly file: { name: string; extension: string }, private readonly read: Read, private readonly onProblem: (reason: FileProblem | null) => void) {}

  // A frame ready for its file. Returns the way to let go of it: nothing is posted to it after that.
  attach(post: (message: FileMessage) => void): () => void {
    this.post = post
    this.given = undefined
    void this.refresh()
    return () => { if (this.post === post) this.post = null }
  }

  // The file may have changed. Asked while a read runs, it looks once more after it rather than
  // dropping it, so a file refreshed often still gets through.
  async refresh(): Promise<void> {
    if (this.running) { this.again = true; return }
    this.running = true
    try {
      do {
        this.again = false
        if (this.post) await this.pass(this.post)
      } while (this.again)
    } finally { this.running = false }
  }

  private async pass(post: (message: FileMessage) => void): Promise<void> {
    const wanted = () => this.post === post
    const read: Read = (offset, length) => this.read(offset, length).catch(() => ({ kind: 'unavailable', reason: 'unreadable' }))
    if (this.given) {
      const now = await read(0, 0)
      if (!wanted()) return
      if (now.kind === 'bytes' && same(now, this.given)) { this.onProblem(null); return }
    }
    const found = await readWholeFile(read, wanted)
    if (!found) return
    if (found.kind === 'file') {
      this.given = { size: found.size, mtimeMs: found.mtimeMs }
      this.onProblem(null)
      post({ kind: 'file', file: { ...this.file, size: found.size, modifiedAt: found.mtimeMs, bytes: found.bytes } })
    } else if (found.reason === 'not-found') {
      if (this.given !== null) post({ kind: 'fileGone' })
      this.given = null
      this.onProblem(null)
    } else this.onProblem(found.reason)
  }
}
