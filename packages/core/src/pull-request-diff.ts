import type { HostDiffSide, HostPullFiles, SubmitReviewComment } from './pull-request-host'

type LinePosition = { hunk: number; order: number }
export type PatchLineIndex = { left: Map<number, LinePosition>; right: Map<number, LinePosition> }
export type DiffCommentValidationError = {
  index: number
  path: string
  reason: 'file-not-in-diff' | 'no-patch' | 'line-not-in-diff' | 'range-invalid'
  message: string
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

// Indexes every commentable LEFT/RIGHT line in a unified patch with its hunk and sequential order.
export function indexPatchLines(patch: string): PatchLineIndex {
  const left = new Map<number, LinePosition>()
  const right = new Map<number, LinePosition>()
  const lines = patch.split(/\r?\n/)
  let hunk = -1
  let order = 0
  let oldLine = 0
  let newLine = 0
  let remainingOld = 0
  let remainingNew = 0
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? ''
    const header = HUNK_HEADER.exec(raw)
    if (header) {
      hunk += 1
      order = 0
      oldLine = Number(header[1])
      remainingOld = header[2] === undefined ? 1 : Number(header[2])
      newLine = Number(header[3])
      remainingNew = header[4] === undefined ? 1 : Number(header[4])
      continue
    }
    if (hunk < 0 || raw.startsWith('\\')) continue
    if (raw.startsWith('-')) {
      left.set(oldLine, { hunk, order: ++order })
      oldLine += 1
      remainingOld = Math.max(0, remainingOld - 1)
    } else if (raw.startsWith('+')) {
      right.set(newLine, { hunk, order: ++order })
      newLine += 1
      remainingNew = Math.max(0, remainingNew - 1)
    } else if (raw.startsWith(' ') || (raw === '' && remainingOld > 0 && remainingNew > 0 && i < lines.length - 1)) {
      order += 1
      left.set(oldLine, { hunk, order })
      right.set(newLine, { hunk, order })
      oldLine += 1
      newLine += 1
      remainingOld = Math.max(0, remainingOld - 1)
      remainingNew = Math.max(0, remainingNew - 1)
    }
  }
  return { left, right }
}

const locate = (index: PatchLineIndex, side: HostDiffSide, line: number): LinePosition | undefined =>
  (side === 'LEFT' ? index.left : index.right).get(line)

// Rejects inline comments that point outside the pull request diff before sending a batch review
// that the host would reject whole. When the file list was truncated, unseen files are deferred to
// the host rather than falsely rejected.
export function validateReviewComments(files: HostPullFiles, comments: readonly SubmitReviewComment[]): DiffCommentValidationError | null {
  const byPath = new Map(files.files.map((file) => [file.filename, file]))
  const parsed = new Map<string, PatchLineIndex>()
  for (let index = 0; index < comments.length; index++) {
    const comment = comments[index]!
    const file = byPath.get(comment.path)
    if (!file) {
      if (files.truncated) continue
      return { index, path: comment.path, reason: 'file-not-in-diff', message: `文件 ${comment.path} 不在本次 PR 的变更差异中` }
    }
    if (!file.patch) {
      return { index, path: comment.path, reason: 'no-patch', message: `文件 ${comment.path} 没有可批注的文本差异` }
    }
    let patchIndex = parsed.get(comment.path)
    if (!patchIndex) {
      patchIndex = indexPatchLines(file.patch)
      parsed.set(comment.path, patchIndex)
    }
    const end = locate(patchIndex, comment.side, comment.line)
    if (!end) {
      return { index, path: comment.path, reason: 'line-not-in-diff', message: `${comment.path} 第 ${comment.line} 行（${comment.side}）不在当前差异块内` }
    }
    const startSide = comment.startSide ?? comment.side
    const isRange = comment.startLine != null && (comment.startLine !== comment.line || startSide !== comment.side)
    if (isRange) {
      const start = locate(patchIndex, startSide, comment.startLine!)
      if (!start || start.hunk !== end.hunk || start.order >= end.order) {
        return { index, path: comment.path, reason: 'range-invalid', message: `${comment.path} 的多行批注范围（${startSide}:${comment.startLine} → ${comment.side}:${comment.line}）无效或跨差异块` }
      }
    }
  }
  return null
}
