import { randomUUID } from 'node:crypto'
import {
  pluginPageType, previewPolicy, readPluginPageFiles, urlPath, validPluginPagePath, VISUALIZATION_POLICY,
  type AgentPreviewRef, type PluginPageBundle, type WebFrame, type WebFrameRequest
} from '@antumi/protocol'

// The pages shown inside the interface's sandboxed frames (docs/WEB.md, 预览怎么隔离): each belongs
// to the browser page that registered it, and goes with it.

const PAGE_BYTES = 32 * 1024 * 1024
const PAGE_FRAMES = 256
// Of every page together, so page IDs made up by the hundred cannot fill the gateway's memory.
const ALL_BYTES = 256 * 1024 * 1024
const ALL_FRAMES = 2048
// How long a page may be without a connection, reconnecting, before its frames go.
export const WEB_PAGE_GONE_MS = 5 * 60_000

export class FramesFull extends Error {}

type Content =
  | ({ kind: 'preview' } & AgentPreviewRef)
  | { kind: 'document'; document: string }
  | { kind: 'plugin'; bundle: PluginPageBundle<Buffer> }
type Frame = { deviceId: string; page: string; bytes: number; content: Content }

// What a frame answers for one path: ready content, or a file of the conversation for core to read.
export type FrameAnswer =
  | { kind: 'body'; type: string; body: string | Buffer; policy: string }
  | { kind: 'preview'; deviceId: string; reference: AgentPreviewRef; resource: string; policy: string }

export class WebFrames {
  private readonly frames = new Map<string, Frame>()
  private readonly pages = new Map<string, { sockets: number; since: number }>()

  constructor(private readonly now: () => number) {}

  add(deviceId: string, request: WebFrameRequest): WebFrame {
    const page = `${deviceId}:${request.pageId}`
    const { content, bytes, first } = contentOf(request)
    const all = [...this.frames.values()]
    const own = all.filter((frame) => frame.page === page)
    const sum = (frames: Frame[]) => frames.reduce((total, frame) => total + frame.bytes, bytes)
    if (own.length >= PAGE_FRAMES || all.length >= ALL_FRAMES || sum(own) > PAGE_BYTES || sum(all) > ALL_BYTES) throw new FramesFull('too many previews')
    if (!this.pages.has(page)) this.pages.set(page, { sockets: 0, since: this.now() })
    const id = randomUUID()
    this.frames.set(id, { deviceId, page, bytes, content })
    return { id, url: `/frame/${id}${first}` }
  }

  remove(deviceId: string, id: string): void {
    if (this.frames.get(id)?.deviceId === deviceId) this.frames.delete(id)
  }

  removeDevice(deviceId: string): void {
    for (const [id, frame] of this.frames) if (frame.deviceId === deviceId) this.frames.delete(id)
  }

  connected(deviceId: string, pageId: string): void {
    const page = `${deviceId}:${pageId}`
    this.pages.set(page, { sockets: (this.pages.get(page)?.sockets ?? 0) + 1, since: this.now() })
  }

  disconnected(deviceId: string, pageId: string): void {
    const page = this.pages.get(`${deviceId}:${pageId}`)
    if (!page) return
    page.sockets -= 1
    page.since = this.now()
  }

  sweep(): void {
    for (const [key, page] of this.pages) {
      if (page.sockets > 0 || this.now() - page.since < WEB_PAGE_GONE_MS) continue
      this.pages.delete(key)
      for (const [id, frame] of this.frames) if (frame.page === key) this.frames.delete(id)
    }
  }

  // `path` is what follows /frame/<id> in the URL, still escaped.
  open(id: string, path: string, origin: string): FrameAnswer | null {
    const frame = this.frames.get(id)
    if (!frame) return null
    let named: string
    try {
      named = decodeURIComponent(path)
    } catch {
      return null
    }
    const source = `${origin}/frame/${id}/`
    const { content } = frame
    if (content.kind === 'document') return path === '/' ? { kind: 'body', type: 'text/html; charset=utf-8', body: content.document, policy: VISUALIZATION_POLICY } : null
    if (content.kind === 'preview') {
      return { kind: 'preview', deviceId: frame.deviceId, reference: { conversationId: content.conversationId, path: content.path }, resource: named, policy: previewPolicy(source) }
    }
    const file = named.slice(1)
    const body = validPluginPagePath(file) ? content.bundle.files.get(file) : undefined
    const type = pluginPageType(file)
    return body && type ? { kind: 'body', type, body, policy: content.bundle.policy(source) } : null
  }
}

function contentOf(request: WebFrameRequest): { content: Content; bytes: number; first: string } {
  if (request.kind === 'preview') {
    return { content: { kind: 'preview', conversationId: request.conversationId, path: request.path }, bytes: 0, first: urlPath(request.path) }
  }
  if (request.kind === 'document') return { content: request, bytes: Buffer.byteLength(request.document), first: '/' }
  const bundle = readPluginPageFiles(request.page, (base64) => Buffer.from(base64, 'base64'))
  return { content: { kind: 'plugin', bundle }, bytes: bundle.bytes, first: urlPath(`/${request.page.entry}`) }
}
