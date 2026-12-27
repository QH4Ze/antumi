import { useEffect, useState, type CSSProperties } from 'react'
import { PROJECT_GITHUB_URL } from '@antumi/protocol'
import { useCore } from '../core-store'
import { useDueLetter } from '../due-letter'
import { t } from '../i18n'
import { usePreferences } from '../preferences'
import { askForStar, finishStarPrompt, type StarAsk } from '../star-prompt'
import { StarIcon } from './icons'
import './star-prompt.css'

type Answer = 'starring' | 'thanked' | 'failed'

// Where each piece of the burst lands: turned by the golden angle so they never bunch, and lifted,
// for the line sits near the bottom of the window.
const BURST = Array.from({ length: 28 }, (_, i) => {
  const angle = i * 2.4
  const reach = 36 + (i % 4) * 18
  return {
    star: i % 3 !== 2,
    style: { '--x': `${Math.round(Math.cos(angle) * reach * 1.7)}px`, '--y': `${Math.round(Math.sin(angle) * reach - 34)}px`, '--turn': `${(i % 2 ? 1 : -1) * (90 + i % 5 * 45)}deg`, animationDelay: `${(i % 4) * 30}ms` } as CSSProperties
  }
})

// Asks once, under a new conversation's input, for a star on GitHub. Whatever is clicked, it is not
// asked again.
export function StarPrompt() {
  const rpc = useCore((state) => state.connection === 'connected' && state.rpc?.features.includes('project-star') && state.rpc.features.includes('milestones') ? state.rpc : null)
  const done = usePreferences((s) => s.starPrompt.done)
  const askOn = usePreferences((s) => s.starPrompt.askOn)
  // Not beside an unopened letter: a thank-you is not the moment to ask for something.
  const letter = useDueLetter()
  const [ask, setAsk] = useState<StarAsk | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const may = letter === null && !window.antumi?.web

  useEffect(() => {
    if (!rpc || !may || done) return
    let live = true
    void askForStar(rpc).then((found) => { if (live) setAsk(found) })
    return () => { live = false }
  }, [rpc, may, done, askOn])

  // Once answered it says how that went until the page is left; an answer given elsewhere takes it away.
  if (!ask || (answer === null && (done || !may))) return null

  const star = async () => {
    if (!rpc || ask === 'web') return
    setAnswer('starring')
    finishStarPrompt()
    try {
      const result = await rpc.call('support.star', { identity: ask })
      setAnswer(result.ok ? 'thanked' : 'failed')
    } catch {
      setAnswer('failed')
    }
  }
  // Put away a turn later, so the link is still on the page while it opens.
  const openGithub = <a className="button" href={PROJECT_GITHUB_URL} target="_blank" rel="noreferrer" onClick={() => setTimeout(finishStarPrompt)}>{t('ProjectStar.openGithub')}</a>

  return (
    <div className="star-prompt" role="status" data-thanked={answer === 'thanked' || undefined}>
      {answer === 'thanked' ? <span className="star-prompt-thanks">
          <span className="star-burst" aria-hidden="true">
            <StarIcon />
            {BURST.map((piece, i) => <i key={i} data-star={piece.star || undefined} style={piece.style} />)}
          </span>
          {t('ProjectStar.thanks')}
        </span>
        : answer === 'failed' ? <><span>{t('StarPrompt.failed')}</span>{openGithub}</>
        : <>
          <span>{t('StarPrompt.ask')}</span>
          {ask === 'web' ? openGithub : (
            <button type="button" className="button" disabled={answer !== null} data-tooltip={t('StarPrompt.account', { account: ask.account })} data-tooltip-side="top" onClick={() => void star()}>
              <StarIcon />{t(answer ? 'ProjectStar.starring' : 'ProjectStar.star')}
            </button>
          )}
          <button type="button" className="star-prompt-dismiss" disabled={answer !== null} onClick={finishStarPrompt}>{t('StarPrompt.dismiss')}</button>
        </>}
    </div>
  )
}
