import { useEffect, useId, useRef, useState } from 'react'
import type { AnnualReview, AnnualReviewParams, AnnualWords, RpcConnection } from '@antumi/protocol'
import { annualCardKinds, storyScenes, type AnnualCardKind } from '../annual-review'
import { useOccludesBrowser } from '../browser-occlusion'
import { useCore, useHostKey } from '../core-store'
import { localized, t } from '../i18n'
import { ANNUAL_CARD, ANNUAL_VARIABLES, AnnualCard, type AnnualShown } from './AnnualCard'
import { AnnualScene, AnnualStory } from './AnnualStory'
import { AnnualReviewLoading } from './AnnualReviewLoading'
import './annual-review.css'
import { CloseIcon } from './icons'
import { Segmented, Toggle } from './SettingsControls'
import { SharePictureActions } from './SharePicture'
import { projectLabels } from './UsageTables'

const SCALE = 2
const VIEWS = localized(() => [{ value: 'cards', label: t('AnnualReview.cards') }, { value: 'story', label: t('AnnualReview.storyTab') }] as const)
const CARD_LABEL: Record<AnnualCardKind, string> = localized(() => ({
  overview: t('OverviewEntry.overview_1276'), days: t('AnnualReview.card.days'), models: t('AgentModelPicker.model'), agents: t('AnnualReview.card.agents'),
  antumi: 'Antumi', words: t('AnnualReview.card.words'), title: t('AnnualReview.card.title')
}))
// Words offered for hiding: those on the card, and a few to take the places of hidden ones.
const OFFERED_WORDS = 40

const askReview = (rpc: RpcConnection, params: AnnualReviewParams) => rpc.call('usage.annual', params)
const askWords = (rpc: RpcConnection, params: AnnualReviewParams) => rpc.call('usage.annualWords', params)

type Asked<T> = { answer: T | null; failed: boolean }
const NOT_YET = { answer: null, failed: false }

// Asks core once `wanted`; the answer is null until it is there.
function useAnnual<T>(ask: (rpc: RpcConnection, params: AnnualReviewParams) => Promise<T>, year: number, wanted: boolean): Asked<T> {
  const rpc = useCore((state) => state.connection === 'connected' && state.rpc?.features.includes('annual-review') ? state.rpc : null)
  const [state, setState] = useState<Asked<T>>(NOT_YET)
  useEffect(() => {
    if (!wanted) return
    if (!rpc) { setState((now) => now.answer ? now : { answer: null, failed: true }); return }
    let live = true
    setState((now) => now.failed ? NOT_YET : now)
    void ask(rpc, { year, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }).then(
      (answer) => { if (live) setState({ answer, failed: false }) },
      () => { if (live) setState((now) => now.answer ? now : { answer: null, failed: true }) }
    )
    return () => { live = false }
  }, [rpc, ask, year, wanted])
  return state
}

export function AnnualReviewDialog({ year, onClose }: { year: number; onClose: () => void }) {
  useOccludesBrowser()
  const host = useHostKey()
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  const { answer: review, failed } = useAnnual(askReview, year, true)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  return (
    <dialog ref={dialog} className="modal annual-dialog" aria-labelledby={`${id}-title`}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="modal-body">
        <header className="modal-header">
          <h2 id={`${id}-title`}>{t('AnnualReview.heading', { year: String(year) })}</h2>
          <button type="button" className="icon-button modal-close" aria-label={t('BackdropPicker.close')} onClick={onClose}><CloseIcon /></button>
        </header>
        {review && review.tokens > 0
          ? <Review review={review} nameProject={projectLabels(host, review.projects.map(({ project, tokens }) => ({ project, ...NOTHING, input: tokens })))} />
          : !review && !failed ? <AnnualReviewLoading year={year} />
            : <p className="annual-empty muted" role="status">{t(failed ? 'AnnualReview.failed' : 'AnnualReview.nothing')}</p>}
      </div>
    </dialog>
  )
}
const NOTHING = { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: null, reportedUsd: null, estimatedUsd: null, priced: 0 }

function Review({ review, nameProject }: { review: AnnualReview; nameProject: (project: string) => string }) {
  const picture = useRef<HTMLDivElement>(null)
  const id = useId()
  const [view, setView] = useState<'cards' | 'story'>('cards')
  const [chosen, setChosen] = useState<AnnualCardKind>('overview')
  const [money, setMoney] = useState(false)
  const [names, setNames] = useState(false)
  const [hiddenWords, setHiddenWords] = useState<ReadonlySet<string>>(new Set())
  const [counting, setCounting] = useState(false)
  const { answer: read, failed } = useAnnual(askWords, review.year, counting)
  const words: AnnualWords | null = counting ? read : null
  const kinds = annualCardKinds(review, words)
  const kind = kinds.includes(chosen) ? chosen : 'overview'
  const shown: AnnualShown = { money, projectName: names ? nameProject : null, hiddenWords }
  // Turned on to be seen: the card comes up once it is there.
  useEffect(() => { if (words) setChosen('words') }, [words])
  const scenes = storyScenes(review, words, hiddenWords)
  const [scrolled, setScrolled] = useState(0)
  const place = Math.min(scrolled, scenes.length - 1)
  const showScene = (index: number) => picture.current?.children[index + 1]?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  const move = (step: number) => { const next = kinds[(kinds.indexOf(kind) + step + kinds.length) % kinds.length]; if (next) setChosen(next) }
  return (
    <div className="annual-review" data-view={view}>
      <div className="annual-preview" data-view={view} tabIndex={0} role="group" aria-label={view === 'story' ? t('AnnualReview.storyTab') : CARD_LABEL[kind]}
        onScroll={({ currentTarget }) => setScrolled(Math.round(currentTarget.scrollTop / currentTarget.clientHeight))}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : view !== 'story' ? 0 : event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
          if (step === 0) return
          event.preventDefault()
          if (view === 'cards') move(step)
          else showScene(Math.max(0, Math.min(scenes.length - 1, place + step)))
        }}>
        {view === 'story' ? <AnnualStory ref={picture} review={review} words={words} hidden={hiddenWords} /> : <AnnualCard ref={picture} review={review} words={words} kind={kind} shown={shown} />}
      </div>
      <div className="usage-share-options">
        <Segmented labelId={`${id}-view`} value={view} options={VIEWS} onChange={setView} />
        <span id={`${id}-view`} hidden>{t('UsageShare.content')}</span>
            <div className="annual-thumbs">
              {view === 'story' ? scenes.map((scene, index) => (
                <button key={scene} type="button" aria-label={t(`AnnualReview.scene.${scene}`)} aria-current={index === place || undefined} data-tooltip={t(`AnnualReview.scene.${scene}`)} onClick={() => showScene(index)}>
                  <AnnualScene scene={scene} review={review} words={words} hidden={hiddenWords} />
                </button>
              )) : kinds.map((value) => (
                <button key={value} type="button" aria-label={CARD_LABEL[value]} aria-current={value === kind || undefined} data-tooltip={CARD_LABEL[value]} onClick={() => setChosen(value)}>
                  <AnnualCard review={review} words={words} kind={value} shown={shown} />
                </button>
              ))}
            </div>
            {view === 'cards' && kind === 'overview' && review.costUsd !== null && (
              <div className="usage-share-option" data-inline><span id={`${id}-money`}>{t('UsageShare.showCost')}</span><Toggle labelId={`${id}-money`} checked={money} onChange={setMoney} /></div>
            )}
            {view === 'cards' && kind === 'agents' && review.projects.length > 0 && (
              <div className="usage-share-option" data-inline><span id={`${id}-names`}>{t('UsageShare.showProjectNames')}</span><Toggle labelId={`${id}-names`} checked={names} onChange={setNames} /></div>
            )}
            <div className="usage-share-option" data-inline>
              <span id={`${id}-words`}>{t('AnnualReview.countWords')}</span>
              <Toggle labelId={`${id}-words`} checked={counting} onChange={setCounting} />
            </div>
            <p className="muted" role="status">
              {t(!counting ? 'AnnualReview.countWordsHint' : failed ? 'AnnualReview.failed' : !words ? 'AnnualReview.readingWords' : kinds.includes('words') ? 'AnnualReview.countWordsHint' : 'AnnualReview.fewWords')}
            </p>
            {(view === 'story' ? scenes[place] === 'said' : kind === 'words') && words && (
              <div className="usage-share-option">
                <span id={`${id}-hide`}>{t('AnnualReview.hideWords')}</span>
                <div className="annual-word-list" role="group" aria-labelledby={`${id}-hide`}>
                  {words.top.slice(0, OFFERED_WORDS).map(({ word }) => (
                    <button key={word} type="button" aria-pressed={!hiddenWords.has(word)} onClick={() => setHiddenWords((now) => { const next = new Set(now); if (!next.delete(word)) next.add(word); return next })}>{word}</button>
                  ))}
                </div>
              </div>
            )}
        <p className="muted">{t('AnnualReview.privacy')}</p>
        <SharePictureActions card={picture} image={{ ...ANNUAL_CARD, scale: SCALE, variables: ANNUAL_VARIABLES, ...(view === 'story' ? { height: 'whole' } : {}) }} fileName={`antumi-${review.year}-${view === 'story' ? 'story' : kind}.png`} />
      </div>
    </div>
  )
}
