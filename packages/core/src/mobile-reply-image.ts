import path from 'node:path'
import { marked } from 'marked'
import { MAX_ATTACHMENT_BYTES, replyImagePath, type AttachmentInfo, type ChatItem } from '@antumi/protocol'
import type { AttachmentStore } from './attachment-store'
import { previewFile, type PreviewRoot } from './preview-files'
import { Rejection } from './rejection'

// The phone names a link, never an arbitrary file. Check the original reply, including Markdown
// reference links, before resolving the destination against the conversation's own folders.
export async function mobileReplyImage(href: string, item: ChatItem | null, roots: PreviewRoot[], store: AttachmentStore): Promise<AttachmentInfo> {
  const file = replyImagePath(href)
  const [cwd] = roots
  if (!file || !cwd || item?.kind !== 'assistant' || item.streaming || item.quiet) throw new Rejection('preview-not-shown')
  let linked = false
  marked.walkTokens(marked.lexer(item.text), (token) => {
    if ((token.type === 'link' || token.type === 'image') && token.href === href) linked = true
  })
  if (!linked) throw new Rejection('preview-not-shown')
  const found = await previewFile(path.resolve(cwd.path, file), roots, MAX_ATTACHMENT_BYTES, true)
  if (!found) throw new Rejection('visualization-unreadable')
  return store.hold(found.bytes)
}
