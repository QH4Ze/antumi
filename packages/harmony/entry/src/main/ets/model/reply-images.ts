import type { Block, ListItem, Run } from './markdown'

// The local pictures a reply links or embeds (mobile-reply-images): which there are, and what core
// said of each.

// protocol's replyImagePath: the file a Markdown destination names on the computer, null for
// anything on the network or that is not a picture. Core is sent the destination as written.
export function replyImagePath(href: string): string | null {
  if (href.length > 32768 || !/\.(?:png|jpe?g|gif|webp)$/i.test(href)) return null
  let file: string
  try {
    file = decodeURIComponent(href.replace(/^file:\/\/(?=\/)/i, ''))
  } catch (error) {
    return null
  }
  if (/^[\\/]{2}|[\x00-\x1f\x7f?#]/.test(file)) return null
  file = file.replace(/^\/(?=[a-z]:\/)/i, '')
  return file.replace(/^[a-z]:[\\/]/i, '').indexOf(':') >= 0 ? null : file
}

// The destinations to show under some runs, each file once.
export function replyImages(runs: Run[]): string[] {
  const files: string[] = []
  const out: string[] = []
  for (const each of runs) {
    const file = each.image === undefined ? null : replyImagePath(each.image)
    if (file === null || each.image === undefined || files.indexOf(file) >= 0) continue
    files.push(file)
    out.push(each.image)
  }
  return out
}

function runsOf(block: Block): Run[] {
  let runs = block.runs
  for (const item of block.items) runs = runs.concat(item.runs)
  for (const row of block.rows) {
    for (const cell of row) runs = runs.concat(cell)
  }
  for (const child of block.children) runs = runs.concat(runsOf(child))
  return runs
}

// Under the whole block, but for a list: each of its items shows its own.
export function blockImages(block: Block): string[] {
  return block.kind === 'list' ? [] : replyImages(runsOf(block))
}

export function itemImages(item: ListItem): string[] {
  return replyImages(item.runs)
}

export interface ReplyImageRef {
  conversationId: string
  stageId: string
  itemId: string
  path: string
}

export function replyImageKey(ref: ReplyImageRef): string {
  return JSON.stringify([ref.conversationId, ref.stageId, ref.itemId, ref.path])
}

// Core's refusals another try does not change; a missing file may come back.
export function finalImageRefusal(reason: string | null): boolean {
  switch (reason) {
    case 'preview-not-shown':
    case 'visualization-outside-workspace':
    case 'visualization-path-invalid':
    case 'visualization-too-large':
    case 'attachment-not-image':
    case 'attachment-too-many-pixels':
      return true
    default:
      return false
  }
}
