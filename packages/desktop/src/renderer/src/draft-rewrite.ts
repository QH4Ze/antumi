import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { EditorView } from '@codemirror/view'
import type { MentionedText } from './chat-mentions'

export type RewriteNotice = { tone: 'info' | 'warning'; text: string }
// What came of asking: the text to put in the input, or only something to say of the one there.
// said: a line to keep beside the way back to the original.
export type Rewriting = { value: MentionedText; said?: string } | { notice: RewriteNotice | null }

// Has something rewrite what the input holds, to read over before sending. Editing or sending
// meanwhile drops the answer; the original can be put back until the text is changed.
export function useDraftRewrite({ value, setValue, input, unchanged }: {
  value: MentionedText
  setValue: (value: MentionedText) => void
  input: RefObject<EditorView | null>
  // What to say of an answer that is the text as it was.
  unchanged: () => string
}) {
  const [asked, setAsked] = useState<string | null>(null)
  const [replaced, setReplaced] = useState<{ before: MentionedText; after: string; said?: string } | null>(null)
  const [notice, setNotice] = useState<RewriteNotice | null>(null)
  const attempt = useRef(0)
  const { text } = value
  const cancel = useCallback(() => {
    attempt.current++
    setAsked(null)
  }, [])
  // A page settings covers comes back with its state: left as asked, it would wait for good.
  useEffect(() => cancel, [cancel])
  useEffect(() => {
    if (asked !== null && asked !== text) cancel()
  }, [asked, text, cancel])
  // What was said of a text goes once it changes.
  useEffect(() => setNotice(null), [text])

  const put = (next: MentionedText) => {
    setValue(next)
    requestAnimationFrame(() => {
      const view = input.current
      if (!view) return
      view.focus()
      view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true })
    })
  }
  const undoable = replaced !== null && replaced.after === text
  return {
    asking: asked !== null,
    undoable,
    said: undoable ? replaced.said ?? null : null,
    notice,
    say: setNotice,
    cancel,
    ask: async (rewrite: () => Promise<Rewriting>) => {
      if (asked !== null) return
      const mine = ++attempt.current
      setAsked(text)
      setNotice(null)
      const answer = await rewrite()
      if (mine !== attempt.current) return
      if ('notice' in answer) setNotice(answer.notice)
      else if (answer.value.text.trim() === text.trim()) setNotice({ tone: 'info', text: unchanged() })
      else {
        setReplaced({ before: value, after: answer.value.text, ...(answer.said ? { said: answer.said } : {}) })
        put(answer.value)
      }
      setAsked(null)
    },
    restore: () => {
      if (undoable) put(replaced.before)
      setReplaced(null)
    },
    // Leaves the text as it is, and the way back to the original goes.
    keep: () => setReplaced(null)
  }
}
