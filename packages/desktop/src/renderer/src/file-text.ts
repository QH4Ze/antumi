import type { RpcConnection } from '@antumi/protocol'
import { base64ToBytes } from './base64'
import { readWholeFile, type FileProblem } from './file-feed'
import { fileScopeParams, type FileScope, type FileTab } from './file-tabs'
import { isMarkdownPath } from './file-links'

// `largeSize`: the bytes of a file over what the editor takes (MAX_FILE_PREVIEW_BYTES), which is only
// shown; null for one it takes. `size`: its bytes either way. A refused file says its size when core tells it.
export type FileText = { kind: 'text'; text: string; mtimeMs: number | null; size: number; largeSize: number | null }
export type FileTextRead = FileText | { kind: 'unavailable'; reason: FileProblem | 'binary'; size?: number | undefined }

// Rendering Markdown builds the whole document at once on the main thread, and long lists take far
// more than their share: 3 MB of them held the window for minutes. Longer than this it opens as source, and previews only its start.
export const MARKDOWN_START_CHARS = 200_000
// Past this the source goes without syntax colours.
export const MAX_HIGHLIGHT_BYTES = 10 * 1024 * 1024
const SAMPLE_BYTES = 64 * 1024

// The text of a file, a large one in pieces. `viewed`: a plugin's viewer shows it when it is large,
// so its text is not read. `shown` is what is on screen, given back when the file is still that.
export async function readFileText(rpc: RpcConnection, scope: FileScope, path: string, { viewed = false, shown = null, wanted = () => true }: {
  viewed?: boolean; shown?: FileTextRead | null; wanted?: () => boolean
} = {}): Promise<FileTextRead | null> {
  const place = fileScopeParams(scope)
  const small = await rpc.call('files.read', { ...place, path })
  if (small.kind === 'text') return { kind: 'text', text: small.text, mtimeMs: small.mtimeMs ?? null, size: new TextEncoder().encode(small.text).length, largeSize: null }
  if (small.reason !== 'too-large' || viewed || !rpc.features.includes('file-bytes')) return small
  if (!wanted()) return null
  const piece = (offset: number, length: number) => rpc.call('files.readBytes', { ...place, path, offset, length })
  // A large file that is not text shows itself in its first bytes.
  const sample = await piece(0, SAMPLE_BYTES)
  if (sample.kind === 'unavailable') return sample
  if (shown?.kind === 'text' && shown.largeSize === sample.size && shown.mtimeMs === sample.mtimeMs) return shown
  if (base64ToBytes(sample.base64).includes(0)) return { kind: 'unavailable', reason: 'binary' }
  const whole = await readWholeFile(piece, wanted)
  if (!whole || whole.kind === 'unavailable') return whole
  const bytes = new Uint8Array(whole.bytes)
  if (bytes.includes(0)) return { kind: 'unavailable', reason: 'binary' }
  try {
    return { kind: 'text', text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), mtimeMs: whole.mtimeMs, size: whole.size, largeSize: whole.size }
  } catch {
    return { kind: 'unavailable', reason: 'binary' }
  }
}

export function previewsStartOnly(path: string, text: string): boolean {
  return text.length > MARKDOWN_START_CHARS && isMarkdownPath(path)
}

// The start of a long Markdown text, ending between two blocks where it can.
export function markdownStart(text: string): string {
  if (text.length <= MARKDOWN_START_CHARS) return text
  const start = text.slice(0, MARKDOWN_START_CHARS)
  const end = Math.max(start.lastIndexOf('\n\n'), start.lastIndexOf('\n\r\n'))
  return end > MARKDOWN_START_CHARS / 2 ? start.slice(0, end) : start.slice(0, start.lastIndexOf('\n') + 1) || start
}

// Whether a file's preview is what shows. Long Markdown opens as source until the user asks.
export function showsPreview(tab: Pick<FileTab, 'preview' | 'largePreview'>, startOnly: boolean): boolean {
  return tab.preview && (tab.largePreview === true || !startOnly)
}

// Caps Markdown preview text by the actual content being rendered (including unsaved editor drafts),
// keeping the full source untouched while preventing multi-megabyte drafts from stalling the renderer.
export function markdownPreviewText(path: string, text: string, startOnly = false): { text: string; truncated: boolean } {
  const truncated = startOnly || previewsStartOnly(path, text)
  return truncated ? { text: markdownStart(text), truncated: true } : { text, truncated: false }
}
