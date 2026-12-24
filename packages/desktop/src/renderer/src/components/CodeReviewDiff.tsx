import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { CodeReviewDraftComment, CodeReviewFile, CodeReviewSide, CodeReviewThreadComment } from '@antumi/protocol'
import { timeAgo } from '../conversation-state'
import { useDiffHighlight, type HighlightedDiffRow } from '../diff-highlight'
import { t } from '../i18n'
import { splitRows } from '../split-diff'
import { ChatMarkdown } from './ChatMarkdown'
import { DiffCode } from './DiffCode'
import { ActorAvatar } from './CodeReviewSidebar'
import { ChevronDownIcon, CloseIcon } from './icons'

type DraftPayload = {
  id?: string
  path: string
  side: CodeReviewSide
  line: number
  startLine?: number | null
  startSide?: CodeReviewSide | null
  body: string
}

type Props = {
  files: readonly CodeReviewFile[]
  filesTruncated: boolean
  comments: readonly CodeReviewThreadComment[]
  drafts: readonly CodeReviewDraftComment[]
  split: boolean
  focusTarget: { path: string; line?: number; nonce: number } | null
  onSaveDraft: (draft: DraftPayload) => Promise<void>
  onDeleteDraft: (id: string) => Promise<void>
  onReplyThread: (commentId: string, body: string) => Promise<void>
}

export function CodeReviewDiff({
  files,
  filesTruncated,
  comments,
  drafts,
  split,
  focusTarget,
  onSaveDraft,
  onDeleteDraft,
  onReplyThread
}: Props) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    if (files.length > 30) {
      files.forEach((file, index) => {
        if (index >= 15 || file.changes > 400) initial[file.filename] = true
      })
    } else {
      files.forEach((file) => {
        if (file.changes > 400) initial[file.filename] = true
      })
    }
    return initial
  })
  const fileRefs = useRef<Map<string, HTMLElement>>(new Map())

  useEffect(() => {
    if (!focusTarget) return
    setCollapsed((prev) => (prev[focusTarget.path] ? { ...prev, [focusTarget.path]: false } : prev))
    const timer = window.setTimeout(() => {
      const node = fileRefs.current.get(focusTarget.path)
      if (!node) return
      if (focusTarget.line) {
        const lineNode = node.querySelector<HTMLElement>(`[data-diff-line="${focusTarget.line}"]`)
        if (lineNode) {
          lineNode.scrollIntoView({ behavior: 'smooth', block: 'center' })
          return
        }
      }
      node.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [focusTarget])

  const diffCommentsByFile = useMemo(() => {
    const map = new Map<string, CodeReviewThreadComment[]>()
    for (const comment of comments) {
      if (!comment.path) continue
      const list = map.get(comment.path) ?? []
      list.push(comment)
      map.set(comment.path, list)
    }
    return map
  }, [comments])

  const draftsByFile = useMemo(() => {
    const map = new Map<string, CodeReviewDraftComment[]>()
    for (const draft of drafts) {
      const list = map.get(draft.path) ?? []
      list.push(draft)
      map.set(draft.path, list)
    }
    return map
  }, [drafts])

  const jumpToFile = (filename: string) => {
    setCollapsed((prev) => ({ ...prev, [filename]: false }))
    window.setTimeout(() => {
      fileRefs.current.get(filename)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 20)
  }

  return (
    <div className="cr-diff-layout">
      <nav className="cr-file-nav" aria-label={t('CodeReview.diffFiles', { count: files.length })}>
        <div className="cr-file-nav-head">{t('CodeReview.diffFiles', { count: files.length })}</div>
        <ul className="cr-file-nav-list">
          {files.map((file) => {
            const count = (draftsByFile.get(file.filename)?.length ?? 0) + (diffCommentsByFile.get(file.filename)?.length ?? 0)
            const parts = file.filename.split('/')
            const base = parts.pop() ?? file.filename
            const dir = parts.join('/')
            return (
              <li key={file.filename}>
                <button type="button" className="cr-file-nav-item" onClick={() => jumpToFile(file.filename)} title={file.filename}>
                  <span className="cr-file-status" data-status={file.status}>{statusLetter(file.status)}</span>
                  <span className="cr-file-name-wrap">
                    <span className="cr-file-base">{base}</span>
                    {dir && <span className="cr-file-dir">{dir}</span>}
                  </span>
                  <span className="cr-file-counts">
                    {file.additions > 0 && <span className="cr-stat-add">+{file.additions}</span>}
                    {file.deletions > 0 && <span className="cr-stat-del">-{file.deletions}</span>}
                    {count > 0 && <span className="cr-file-note-dot">{count}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </nav>

      <div className="cr-diff-files">
        {filesTruncated && <p className="cr-banner-note">{t('CodeReview.filesTruncated')}</p>}
        {files.map((file) => {
          const isCollapsed = Boolean(collapsed[file.filename])
          return (
            <section
              key={file.filename}
              ref={(node) => {
                if (node) fileRefs.current.set(file.filename, node)
                else fileRefs.current.delete(file.filename)
              }}
              className="cr-diff-file"
            >
              <header className="cr-diff-file-head">
                <button
                  type="button"
                  className="cr-diff-file-toggle"
                  aria-expanded={!isCollapsed}
                  title={t(isCollapsed ? 'CodeReview.expandFile' : 'CodeReview.collapseFile')}
                  onClick={() => setCollapsed((prev) => ({ ...prev, [file.filename]: !prev[file.filename] }))}
                >
                  <span className="cr-group-chevron" data-open={!isCollapsed || undefined}><ChevronDownIcon /></span>
                  <span className="cr-file-status" data-status={file.status}>{statusLetter(file.status)}</span>
                  <span className="cr-diff-file-path mono">
                    {file.previousFilename ? `${file.previousFilename} → ${file.filename}` : file.filename}
                  </span>
                </button>
                <span className="cr-diff-file-stats mono">
                  <span className="cr-stat-add">+{file.additions}</span>
                  <span className="cr-stat-del">-{file.deletions}</span>
                </span>
              </header>
              {!isCollapsed && (
                file.patch ? (
                  <ReviewFilePatch
                    file={file}
                    split={split}
                    comments={diffCommentsByFile.get(file.filename) ?? []}
                    drafts={draftsByFile.get(file.filename) ?? []}
                    highlightLine={focusTarget?.path === file.filename ? focusTarget.line ?? null : null}
                    onSaveDraft={onSaveDraft}
                    onDeleteDraft={onDeleteDraft}
                    onReplyThread={onReplyThread}
                  />
                ) : (
                  <p className="cr-diff-nopatch">{t('CodeReview.noPatch')}</p>
                )
              )}
            </section>
          )
        })}
      </div>
    </div>
  )
}

type LineAnchor = { side: CodeReviewSide; line: number; hunk: number }

function ReviewFilePatch({
  file,
  split,
  comments,
  drafts,
  highlightLine,
  onSaveDraft,
  onDeleteDraft,
  onReplyThread
}: {
  file: CodeReviewFile
  split: boolean
  comments: readonly CodeReviewThreadComment[]
  drafts: readonly CodeReviewDraftComment[]
  highlightLine: number | null
  onSaveDraft: (draft: DraftPayload) => Promise<void>
  onDeleteDraft: (id: string) => Promise<void>
  onReplyThread: (commentId: string, body: string) => Promise<void>
}) {
  const rows = useDiffHighlight(file.patch ?? '', file.filename)
  const [selection, setSelection] = useState<{ start: LineAnchor; end: LineAnchor } | null>(null)
  const [composerText, setComposerText] = useState('')
  const [saving, setSaving] = useState(false)
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null)
  const [editingText, setEditingText] = useState('')
  const [replyOpenId, setReplyOpenId] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [replying, setReplying] = useState(false)

  const threadsByAnchor = useMemo(() => {
    const roots = new Map<string, CodeReviewThreadComment[]>()
    const byId = new Map(comments.map((comment) => [comment.id, comment]))
    for (const comment of comments) {
      let root = comment
      while (root.inReplyToId && byId.has(root.inReplyToId)) {
        root = byId.get(root.inReplyToId)!
      }
      const list = roots.get(root.id) ?? []
      list.push(comment)
      roots.set(root.id, list)
    }
    const anchored = new Map<string, CodeReviewThreadComment[][]>()
    for (const thread of roots.values()) {
      thread.sort((a, b) => a.createdAt - b.createdAt)
      const head = thread[0]
      if (!head || head.line == null) continue
      const key = `${head.side ?? 'RIGHT'}:${head.line}`
      const list = anchored.get(key) ?? []
      list.push(thread)
      anchored.set(key, list)
    }
    return anchored
  }, [comments])

  const draftsByAnchor = useMemo(() => {
    const map = new Map<string, CodeReviewDraftComment[]>()
    for (const draft of drafts) {
      const key = `${draft.side}:${draft.line}`
      const list = map.get(key) ?? []
      list.push(draft)
      map.set(key, list)
    }
    return map
  }, [drafts])

  const pickLine = (row: HighlightedDiffRow, side: CodeReviewSide, line: number, shift: boolean) => {
    if (row.hunk == null) return
    const next: LineAnchor = { side, line, hunk: row.hunk }
    if (shift && selection && selection.start.hunk === row.hunk && selection.start.side === side) {
      setSelection({ start: selection.start, end: next })
    } else {
      setSelection({ start: next, end: next })
      setComposerText('')
    }
  }

  const rangeBounds = useMemo(() => {
    if (!selection) return null
    const min = Math.min(selection.start.line, selection.end.line)
    const max = Math.max(selection.start.line, selection.end.line)
    return { side: selection.end.side, startLine: min === max ? null : min, line: max }
  }, [selection])

  const saveNewDraft = async () => {
    if (!rangeBounds || !composerText.trim() || saving) return
    setSaving(true)
    try {
      await onSaveDraft({
        path: file.filename,
        side: rangeBounds.side,
        line: rangeBounds.line,
        startLine: rangeBounds.startLine,
        startSide: rangeBounds.startLine ? rangeBounds.side : null,
        body: composerText.trim()
      })
      setSelection(null)
      setComposerText('')
    } finally {
      setSaving(false)
    }
  }

  const saveEditedDraft = async (draft: CodeReviewDraftComment) => {
    if (!editingText.trim() || saving) return
    setSaving(true)
    try {
      await onSaveDraft({
        id: draft.id,
        path: draft.path,
        side: draft.side,
        line: draft.line,
        startLine: draft.startLine,
        startSide: draft.startSide,
        body: editingText.trim()
      })
      setEditingDraftId(null)
      setEditingText('')
    } finally {
      setSaving(false)
    }
  }

  const sendReply = async (rootId: string) => {
    if (!replyText.trim() || replying) return
    setReplying(true)
    try {
      await onReplyThread(rootId, replyText.trim())
      setReplyOpenId(null)
      setReplyText('')
    } finally {
      setReplying(false)
    }
  }

  const renderBelow = (anchors: readonly string[]) => {
    const unique = [...new Set(anchors)]
    const threads = unique.flatMap((key) => threadsByAnchor.get(key) ?? [])
    const cellDrafts = unique.flatMap((key) => draftsByAnchor.get(key) ?? [])
    const showEditor = rangeBounds !== null && unique.includes(`${rangeBounds.side}:${rangeBounds.line}`)
    if (threads.length === 0 && cellDrafts.length === 0 && !showEditor) return null
    return (
      <div className="cr-inline-slot">
        {threads.map((thread) => {
          const root = thread[0]!
          const isReplying = replyOpenId === root.id
          return (
            <div key={root.id} className="cr-inline-thread">
              {thread.map((comment) => (
                <div key={comment.id} className="cr-inline-comment">
                  <div className="cr-inline-comment-head">
                    <ActorAvatar actor={{ login: comment.author || 'reviewer', avatarUrl: comment.avatarUrl }} size={18} />
                    <strong>{comment.author}</strong>
                    <span className="muted">{timeAgo(comment.createdAt, Date.now())}</span>
                  </div>
                  <div className="cr-inline-comment-body">
                    <ChatMarkdown text={comment.body} />
                  </div>
                </div>
              ))}
              {isReplying ? (
                <div className="cr-inline-reply-box">
                  <textarea
                    className="input cr-inline-textarea"
                    rows={2}
                    value={replyText}
                    placeholder={t('CodeReview.replyInlinePlaceholder')}
                    onChange={(event) => setReplyText(event.target.value)}
                  />
                  <div className="cr-inline-actions">
                    <button type="button" className="button" onClick={() => { setReplyOpenId(null); setReplyText('') }}>{t('CodeReview.cancel')}</button>
                    <button type="button" className="button primary" disabled={replying || !replyText.trim()} onClick={() => void sendReply(root.id)}>
                      {t(replying ? 'CodeReview.sending' : 'CodeReview.reply')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="cr-inline-thread-foot">
                  <button type="button" className="link-button" onClick={() => { setReplyOpenId(root.id); setReplyText('') }}>
                    {t('CodeReview.reply')}
                  </button>
                </div>
              )}
            </div>
          )
        })}

        {cellDrafts.map((draft) => {
          const editing = editingDraftId === draft.id
          return (
            <div key={draft.id} className="cr-inline-draft">
              <div className="cr-inline-draft-head">
                <span className="cr-draft-pill">{t('CodeReview.draftBadge')}</span>
                {draft.source === 'ai' && <span className="cr-draft-ai-pill">{t('CodeReview.draftAiBadge')}</span>}
                <span className="mono muted">
                  {draft.startLine ? `L${draft.startLine}-L${draft.line}` : `L${draft.line}`} ({draft.side})
                </span>
                <div className="cr-inline-draft-btns">
                  {!editing && (
                    <button type="button" className="link-button" onClick={() => { setEditingDraftId(draft.id); setEditingText(draft.body) }}>
                      {t('CodeReview.editDraft')}
                    </button>
                  )}
                  <button type="button" className="tool-button" title={t('CodeReview.deleteDraft')} onClick={() => void onDeleteDraft(draft.id)}>
                    <CloseIcon />
                  </button>
                </div>
              </div>
              {editing ? (
                <div className="cr-inline-editor">
                  <textarea
                    className="input cr-inline-textarea"
                    rows={3}
                    value={editingText}
                    onChange={(event) => setEditingText(event.target.value)}
                  />
                  <div className="cr-inline-actions">
                    <button type="button" className="button" onClick={() => setEditingDraftId(null)}>{t('CodeReview.cancel')}</button>
                    <button type="button" className="button primary" disabled={saving || !editingText.trim()} onClick={() => void saveEditedDraft(draft)}>
                      {t('CodeReview.saveDraft')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="cr-inline-comment-body">
                  <ChatMarkdown text={draft.body} />
                </div>
              )}
            </div>
          )
        })}

        {showEditor && rangeBounds && (
          <div className="cr-inline-draft cr-inline-draft-new">
            <textarea
              className="input cr-inline-textarea"
              rows={3}
              autoFocus
              value={composerText}
              placeholder={rangeBounds.startLine
                ? t('CodeReview.commentRangePlaceholder', { start: rangeBounds.startLine, end: rangeBounds.line })
                : t('CodeReview.commentLinePlaceholder', { line: rangeBounds.line })}
              onChange={(event) => setComposerText(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault()
                  void saveNewDraft()
                } else if (event.key === 'Escape') {
                  setSelection(null)
                }
              }}
            />
            <div className="cr-inline-actions">
              <button type="button" className="button" onClick={() => setSelection(null)}>{t('CodeReview.cancel')}</button>
              <button type="button" className="button primary" disabled={saving || !composerText.trim()} onClick={() => void saveNewDraft()}>
                {t('CodeReview.saveDraft')}
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const isPicked = (side: CodeReviewSide, line: number | null) => {
    if (!rangeBounds || line == null || rangeBounds.side !== side) return false
    const min = rangeBounds.startLine ?? rangeBounds.line
    return line >= min && line <= rangeBounds.line
  }

  if (split) {
    return (
      <div className="diff-view diff-view-split cr-diff-table">
        {splitRows(rows).map((pair, idx) => {
          if (pair.kind === 'full') {
            return (
              <div key={idx} className={`diff-split-full ${pair.cell.row.kind}`}>
                <DiffCode row={pair.cell.row} />
              </div>
            )
          }
          const anchors: string[] = []
          if (pair.left?.row.oldLine != null) anchors.push(`LEFT:${pair.left.row.oldLine}`)
          if (pair.right?.row.newLine != null) anchors.push(`RIGHT:${pair.right.row.newLine}`)
          return (
            <Fragment key={idx}>
              <div className="diff-split-pair">
                {[pair.left, pair.right].map((cell, sideIndex) => {
                  const side: CodeReviewSide = sideIndex === 0 ? 'LEFT' : 'RIGHT'
                  const line = side === 'LEFT' ? cell?.row.oldLine ?? null : cell?.row.newLine ?? null
                  return cell ? (
                    <div
                      key={sideIndex}
                      className={`diff-split-cell ${cell.row.kind}`}
                      data-diff-line={line ?? undefined}
                      data-picked={isPicked(side, line) || undefined}
                      data-highlighted={(highlightLine != null && line === highlightLine) || undefined}
                    >
                      <span className="diff-gutter">
                        {line != null && cell.row.hunk != null ? (
                          <button
                            type="button"
                            className="diff-line-number"
                            onMouseDown={(event) => event.shiftKey && event.preventDefault()}
                            onClick={(event) => pickLine(cell.row, side, line, event.shiftKey)}
                          >
                            {line}
                          </button>
                        ) : <span className="diff-line-label">{line}</span>}
                      </span>
                      <span className="diff-split-code"><DiffCode row={cell.row} bare /></span>
                    </div>
                  ) : <div key={sideIndex} className="diff-split-cell diff-split-empty" />
                })}
              </div>
              {renderBelow(anchors)}
            </Fragment>
          )
        })}
      </div>
    )
  }

  return (
    <div className="diff-view cr-diff-table">
      {rows.map((row, idx) => {
        const side: CodeReviewSide = row.newLine != null ? 'RIGHT' : 'LEFT'
        const line = row.newLine ?? row.oldLine
        const anchors = [
          ...(row.oldLine != null && row.newLine == null ? [`LEFT:${row.oldLine}`] : []),
          ...(row.newLine != null ? [`RIGHT:${row.newLine}`] : [])
        ]
        return (
          <Fragment key={idx}>
            <div
              className={`cr-diff-row ${row.kind}`}
              data-diff-line={line ?? undefined}
              data-picked={isPicked(side, line) || undefined}
              data-highlighted={(highlightLine != null && line === highlightLine) || undefined}
            >
              <span className="cr-diff-gutter">
                <span className="cr-diff-old-num">{row.oldLine ?? ''}</span>
                {line != null && row.hunk != null ? (
                  <button
                    type="button"
                    className="diff-line-number cr-diff-num-btn"
                    onMouseDown={(event) => event.shiftKey && event.preventDefault()}
                    onClick={(event) => pickLine(row, side, line, event.shiftKey)}
                  >
                    {row.newLine ?? row.oldLine}
                  </button>
                ) : <span className="cr-diff-new-num">{row.newLine ?? ''}</span>}
              </span>
              <span className="cr-diff-code"><DiffCode row={row} /></span>
            </div>
            {renderBelow(anchors)}
          </Fragment>
        )
      })}
    </div>
  )
}

function statusLetter(status: CodeReviewFile['status']): string {
  switch (status) {
    case 'added': return 'A'
    case 'removed': return 'D'
    case 'renamed': return 'R'
    case 'copied': return 'C'
    default: return 'M'
  }
}
