import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from '@codemirror/view'
import { useOccludesBrowser } from '../browser-occlusion'
import { fileQuoteText, quoteFileInChat, selectedFilePassage } from '../file-quotes'
import { placeCommentBox, type Bounds } from '../plan-comment-place'
import { pressedScrollbar } from '../scrollbar-press'
import { selectedTextIn } from '../text-selection'
import { t } from '../i18n'
import { ChatIcon } from './icons'

// bounds: where the passage lies now, which a scroll changes.
type Passage = { text: string; line?: number; endLine?: number; anchorX: number; bounds: () => Bounds }

export function FileSelectionComment({ conversationId, path, source, editor, preview, rendered, hidden }: {
  conversationId: string; path: string; source: RefObject<HTMLElement | null>; editor: RefObject<EditorView | null>
  preview: boolean; rendered: RefObject<HTMLElement | null>; hidden: boolean
}) {
  const [draft, setDraft] = useState<Passage | null>(null)
  const [comment, setComment] = useState('')
  const [sending, setSending] = useState(false)
  // Bumped when the file scrolls under a box being written in, which then follows its passage.
  const [, setMoved] = useState(0)
  const box = useRef<HTMLFormElement>(null)
  const container = preview ? rendered : source

  useEffect(() => {
    setDraft(null)
    const element = container.current
    if (!element) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let scrolling = false
    const press = (event: MouseEvent) => { scrolling = pressedScrollbar(event, element) }
    const pick = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof MouseEvent && event.button !== 0) return
      // The end of a scrollbar drag picks nothing: a box still up takes the typing back.
      if (event instanceof MouseEvent && scrolling) {
        box.current?.querySelector('input')?.focus({ preventScroll: true })
        return
      }
      if (event instanceof KeyboardEvent && (event.key === 'Escape' || event.isComposing)) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (box.current?.contains(document.activeElement)) return
        let passage: Passage | null = null
        if (preview) {
          const picked = selectedTextIn(element, '.file-markdown')
          if (picked) {
            const first = picked.range.getBoundingClientRect()
            // A file read afresh can take the text away, leaving an empty rect.
            const bounds = () => { const now = picked.range.getBoundingClientRect(); return now.height ? now : first }
            passage = { text: picked.text, anchorX: (first.left + first.right) / 2, bounds }
          }
        } else {
          const view = editor.current
          const picked = view && selectedFilePassage(view.state)
          if (view && picked) {
            const { head } = view.state.selection.main
            const first = view.coordsAtPos(head)
            const bounds = () => {
              const at = Math.min(head, view.state.doc.length)
              const now = view.coordsAtPos(at)
              if (now) return now
              // Scrolled past what the editor draws: its line heights still say where the line is.
              const line = view.lineBlockAt(at)
              return { left: 0, right: 0, top: view.documentTop + line.top, bottom: view.documentTop + line.bottom }
            }
            if (first) passage = { ...picked, anchorX: first.left, bounds }
          }
        }
        setDraft(passage)
        setComment('')
      }, 0)
    }
    element.addEventListener('mousedown', press)
    element.addEventListener('mouseup', pick)
    element.addEventListener('keyup', pick)
    return () => {
      clearTimeout(timer)
      element.removeEventListener('mousedown', press)
      element.removeEventListener('mouseup', pick)
      element.removeEventListener('keyup', pick)
    }
  }, [container, editor, preview, conversationId, path])

  useEffect(() => {
    if (!draft) return
    const close = () => setDraft(null)
    const outside = (event: PointerEvent) => {
      const { target } = event
      if (target instanceof Node && box.current?.contains(target)) return
      // Its scrollbar is a way of scrolling, which a box being written in stays through.
      if (comment && pressedScrollbar(event, container.current)) return
      close()
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing) close() }
    // Only a scroll that moves the passage: the input scrolls itself once the comment outgrows it, and a chat beside follows its reply.
    const scrolled = ({ target }: Event) => {
      const element = container.current
      if (!(element && target instanceof Node && (target.contains(element) || element.contains(target)))) return
      // As in the chat: a box with nothing written goes with a scroll, one being written follows.
      if (comment) setMoved((count) => count + 1)
      else close()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('scroll', scrolled, true)
    document.addEventListener('keydown', escape)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('scroll', scrolled, true)
      document.removeEventListener('keydown', escape)
      window.removeEventListener('resize', close)
    }
  }, [draft, container, comment])

  useOccludesBrowser(Boolean(draft && !hidden))
  if (!draft || hidden) return null
  const panel = container.current?.closest('.side-panel')?.getBoundingClientRect()
  const place = placeCommentBox({ passage: draft.bounds(), anchorX: draft.anchorX, panel: panel ?? null, viewport: { width: window.innerWidth, height: window.innerHeight } })
  const add = async () => {
    if (sending) return
    setSending(true)
    const accepted = await quoteFileInChat(conversationId, fileQuoteText(path, draft), comment)
    setSending(false)
    if (accepted) { setDraft(null); document.getSelection()?.removeAllRanges() }
  }
  return createPortal(<form ref={box} className="selection-comment-box file-selection-comment" style={place} aria-label={t('FileQuotes.commentOnSelection')} onSubmit={(event) => { event.preventDefault(); void add() }}>
    <ChatIcon />
    <input className="selection-comment-input" value={comment} disabled={sending} placeholder={t('FileQuotes.optionalComment')} aria-label={t('FileQuotes.commentOnSelection')} onChange={(event) => setComment(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
    <button type="submit" className="file-selection-send" disabled={sending} onMouseDown={(event) => event.preventDefault()}>{t('FileQuotes.addToConversation')}</button>
  </form>, document.body)
}
