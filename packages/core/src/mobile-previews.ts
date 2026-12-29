import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { MAX_MOBILE_PREVIEW_BYTES, previewPages, writtenDocuments, type ChatItem, type MobilePreview, type MobilePreviewRef } from '@antumi/protocol'
import type { ConversationPreviews } from './conversation-previews'
import { bundlePreview } from './preview-bundle'
import { Rejection } from './rejection'
import type { Connection } from './rpc-server'

export type PreviewReader = Pick<Connection, 'onClose'>

type Open = { id: string; bytes: Buffer; timer: ReturnType<typeof setTimeout> }

const IDLE_MS = 60_000

// The page a phone is reading, as one document put together when it opened it, so a file written
// meanwhile cannot mix into it. One for each connection: a phone looks at one at a time.
export class MobilePreviews {
  private readonly pages = new Map<PreviewReader, Open>()
  private readonly watched = new WeakSet<PreviewReader>()

  constructor(
    private readonly previews: Pick<ConversationPreviews, 'read' | 'readDocument'>,
    private readonly item: (ref: MobilePreviewRef) => ChatItem | null,
    private readonly idleMs: number = IDLE_MS
  ) {}

  async open(reader: PreviewReader, ref: MobilePreviewRef): Promise<MobilePreview> {
    const call = this.item(ref)
    const written = call?.kind === 'tool' && writtenDocuments(call).includes(ref.path)
    if (!written && (call?.kind !== 'tool' || !previewPages(call).some((page) => page.path === ref.path))) throw new Rejection('preview-not-shown', 'the conversation did not show this file')
    const { page, omitted } = written ? await this.document(ref) : await this.shown(ref)
    if (page.byteLength > MAX_MOBILE_PREVIEW_BYTES) throw new Rejection('visualization-too-large')
    if (!this.watched.has(reader)) {
      this.watched.add(reader)
      reader.onClose(() => this.drop(reader))
    }
    this.drop(reader)
    const id = randomUUID()
    this.pages.set(reader, { id, bytes: page, timer: this.idle(reader) })
    return { id, size: page.byteLength, omitted }
  }

  private async shown(ref: MobilePreviewRef): Promise<{ page: Buffer; omitted: number }> {
    // Written as core's machine writes it: a page's own files are looked up beside it.
    const entry = path.normalize(ref.path)
    const bytes = await this.previews.read(ref.conversationId, entry, undefined, MAX_MOBILE_PREVIEW_BYTES)
    if (!bytes) throw new Rejection('visualization-unreadable', 'the file is gone')
    const bundle = await bundlePreview(entry, bytes, (file, limit) => this.previews.read(ref.conversationId, entry, file, limit).catch(() => null), MAX_MOBILE_PREVIEW_BYTES)
    return { page: Buffer.from(bundle.html), omitted: bundle.omitted }
  }

  // A Markdown document goes as it is written: the phone lays it out itself.
  private async document(ref: MobilePreviewRef): Promise<{ page: Buffer; omitted: number }> {
    const bytes = await this.previews.readDocument(ref.conversationId, ref.path, MAX_MOBILE_PREVIEW_BYTES)
    if (!bytes) throw new Rejection('visualization-unreadable', 'the file is gone')
    // An empty one still has to be a page to send.
    return { page: bytes.byteLength > 0 ? bytes : Buffer.from('\n'), omitted: 0 }
  }

  read(reader: PreviewReader, id: string, offset: number, length: number): Buffer {
    const page = this.pages.get(reader)
    if (page?.id !== id || offset >= page.bytes.byteLength) throw new Rejection('preview-not-open', 'no such preview is open')
    clearTimeout(page.timer)
    const chunk = page.bytes.subarray(offset, offset + length)
    if (offset + chunk.byteLength >= page.bytes.byteLength) this.pages.delete(reader)
    else page.timer = this.idle(reader)
    return chunk
  }

  private idle(reader: PreviewReader): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => this.pages.delete(reader), this.idleMs)
    timer.unref()
    return timer
  }

  private drop(reader: PreviewReader): void {
    clearTimeout(this.pages.get(reader)?.timer)
    this.pages.delete(reader)
  }
}
