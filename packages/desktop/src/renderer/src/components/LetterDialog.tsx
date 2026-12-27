import { useEffect, useRef } from 'react'
import { useOccludesBrowser } from '../browser-occlusion'
import type { DueLetter } from '../due-letter'
import { getLanguage, t } from '../i18n'
import { dayOfUse } from '../letters'
import { ArrowRightIcon } from './icons'

const AUTHOR = 'flyhero'

export function LetterDialog({ due, onClose, onReview }: { due: DueLetter; onClose: () => void; onReview?: (year: number) => void }) {
  useOccludesBrowser()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const { letter, use, today } = due
  const day = dayOfUse(use.startedAt, today)
  const year = typeof letter === 'number' ? null : letter.year
  const over = year !== null && today > `${year}-12-31`
  // Not in the year's letter: its review has the numbers.
  const counted = year === null && letter !== 7
  const language = getLanguage()
  const date = new Date(`${today}T12:00:00`)
  const stampDay = t('Letters.stampDay', { day })
  return (
    <dialog ref={dialog} className="letter" aria-label={stampDay}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <article className="letter-sheet">
        <Postmark day={stampDay} date={today.split('-').map(Number).join('.')} />
        <div className="letter-lines" data-indent={language.startsWith('zh') || undefined}>
          <p className="letter-hello">{t('Letters.hello')}</p>
          <p className="letter-blank" aria-hidden="true" />
          <p>{year === null ? t('Letters.today', { day }) : t(over ? 'Letters.yearOver' : 'Letters.yearEnds', { year: String(year) })}</p>
          {counted && <p>{sinceThen(due, language)}</p>}
          {letter === 7 && <><p>{t('Letters.weekAwkward')}</p><p>{t('Letters.weekThanks')}</p></>}
          {letter === 30 && <p>{t('Letters.monthThanks')}</p>}
          {letter === 100 && <><p>{t('Letters.hundredThanks')}</p><p>{t('Letters.noReply')}</p></>}
          {year !== null && <><p>{t('Letters.yearThanks')}</p><p>{t(over ? 'Letters.yearNew' : 'Letters.yearRest')}</p></>}
          <p className="letter-end">{AUTHOR}</p>
          <p className="letter-end letter-role">{t('Letters.author')}</p>
          <p className="letter-end">{date.toLocaleDateString(language, { dateStyle: 'long' })}</p>
        </div>
      </article>
      <footer className="letter-under">
        {year !== null && onReview && <button type="button" className="letter-review" onClick={() => onReview(year)}>{t('Letters.yearReview', { year: String(year) })}<ArrowRightIcon /></button>}
        {counted && <span>{t('Letters.countedHere')}</span>}
        <button type="button" onClick={onClose}>{t('Letters.putAway')}</button>
      </footer>
    </dialog>
  )
}

function sinceThen({ use }: DueLetter, language: string): string {
  const did = t('Letters.did', { turns: use.turns, tasks: use.tasksDone })
  if (use.latestNightTurnAt === null) return did
  const at = new Date(use.latestNightTurnAt)
  const night = t('Letters.night', {
    date: at.toLocaleDateString(language, { month: 'long', day: 'numeric' }),
    time: at.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
  })
  return language.startsWith('zh') ? did + night : `${did} ${night}`
}

function Postmark({ day, date }: { day: string; date: string }) {
  return (
    <svg className="letter-postmark" viewBox="0 0 104 104" aria-hidden="true">
      <defs>
        <path id="letter-postmark-arc" d="M16 52a36 36 0 0 1 72 0" />
        <filter id="letter-postmark-ink">
          <feTurbulence type="fractalNoise" baseFrequency=".35" numOctaves="2" seed="3" result="noise" />
          <feDisplacementMap in="SourceGraphic" in2="noise" scale="1.3" result="rough" />
          <feColorMatrix in="noise" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -5 3.6" result="worn" />
          <feComposite in="rough" in2="worn" operator="in" />
        </filter>
      </defs>
      <g filter="url(#letter-postmark-ink)">
        <circle cx="52" cy="52" r="47" strokeWidth="2" /><circle cx="52" cy="52" r="31" />
        <path d="M36 88.500c5 2.500 10.500 3.500 16 3.500s11-1 16-3.500" />
        <text className="letter-postmark-name"><textPath href="#letter-postmark-arc" startOffset="50%">ANTUMI</textPath></text>
        <text x="52" y="50" className="letter-postmark-day">{day}</text><text x="52" y="65" className="letter-postmark-date">{date}</text>
      </g>
    </svg>
  )
}
