import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { t } from './i18n'
import type { HostRow, Overview } from './overview'
import { rowId, rowMark, streamRows, type AnsweredRow, type AnsweredRows, type StreamSection } from './overview-stream'
import { showError, useWindow } from './window-store'

// How long a row says what was done, folds away (overview-view.css has the same), and stays away
// while the data has yet to move it on; after that, it is still there to be answered.
const SAID_MS = 900
const FOLD_MS = 200
const STAY_AWAY_MS = 5000

const NONE: AnsweredRows = new Map()

export type RowAnswer = { sending(): void; done(text: string): void; failed(): void }

const still = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

// The rows answered on this visit, from the click until they have left. The data usually moves an
// item on by itself, before the answer returns or after it: either way the row goes once, saying what
// was done.
export function useAnsweredRows(data: Overview<HostRow>): { answered: AnsweredRows; answerOf: (row: HostRow, section: StreamSection) => RowAnswer } {
  const [answered, setAnswered] = useState<AnsweredRows>(NONE)
  const latest = useRef({ data, answered })
  latest.current = { data, answered }
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const running = timers.current
    return () => running.forEach((timer) => clearTimeout(timer))
  }, [])

  const set = useCallback((id: string, next: AnsweredRow | null) => setAnswered((rows) => {
    const changed = new Map(rows)
    if (next) changed.set(id, next)
    else changed.delete(id)
    return changed
  }), [])
  const later = useCallback((id: string, wait: number, run: () => void) => {
    clearTimeout(timers.current.get(id))
    timers.current.set(id, setTimeout(run, wait))
  }, [])

  const answerOf = useCallback((row: HostRow, section: StreamSection): RowAnswer => {
    const id = rowId(row)
    const mark = rowMark(row)
    const now = () => latest.current.data[section].find((each) => rowId(each) === id)
    const asksSame = () => {
      const current = now()
      return current !== undefined && rowMark(current) === mark
    }
    const kept = (phase: AnsweredRow['phase'], text = ''): AnsweredRow => {
      const { data, answered } = latest.current
      const index = answered.get(id)?.index ?? Math.max(0, streamRows(data[section], answered, section).findIndex((each) => rowId(each.row) === id))
      return { row, section, index, mark, phase, text }
    }
    return {
      sending: () => {
        clearTimeout(timers.current.get(id))
        set(id, kept('sending'))
      },
      failed: () => {
        set(id, null)
        // The row that would say so has moved on meanwhile.
        if (!now() && !useWindow.getState().error) showError(t('ChatDelivery.notSent'))
      },
      done: (text) => {
        const own = kept('done', text)
        const leave = () => {
          if (!asksSame()) return set(id, null)
          set(id, { ...own, phase: 'gone' })
          later(id, STAY_AWAY_MS, () => set(id, null))
        }
        set(id, own)
        later(id, SAID_MS, () => {
          // It asks something else already: what it asks now takes the place of what was done.
          if (now() && !asksSame()) return set(id, null)
          if (still()) return leave()
          set(id, { ...own, phase: 'leaving' })
          later(id, FOLD_MS, leave)
        })
      }
    }
  }, [set, later])

  return useMemo(() => ({ answered, answerOf }), [answered, answerOf])
}
