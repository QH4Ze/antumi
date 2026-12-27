import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import {
  endFeatureTour,
  featureTourTargetFound,
  nextFeatureTour,
  passFeatureTourStep,
  previousFeatureTour,
  useFeatureTour
} from '../feature-tour-controller'
import {
  TOUR_RING,
  TOUR_STEPS,
  findTourTargets,
  inflateTourRect,
  placeTourCard,
  sameTourPlacement,
  sameTourRect,
  tourRectOf,
  tourStep,
  type TourPlacement,
  type TourRect
} from '../feature-tour'
import { t, useLocale } from '../i18n'
import { modalOverlayOpen } from '../panel-shortcuts'
import { ArrowLeftIcon, ArrowRightIcon, CloseIcon } from './icons'
import './feature-tour.css'
import { useHostKey } from '../core-store'

// Frames a step waits for its target: a page's content mounts a frame or two after it is opened.
const TARGET_WAIT_FRAMES = 30
// Frames the ring keeps following a target once something moved, before it rests until the next
// scroll, resize or change.
const SETTLE_FRAMES = 30

// The ring's targets and where they are, for the step they were found for.
type Spot = { step: number; targets: readonly HTMLElement[]; rect: TourRect }
type Size = { width: number; height: number }
type CardStyle = CSSProperties & { '--tour-arrow'?: string }

export function FeatureTour() {
  const host = useHostKey()
  useLocale((state) => state.language)
  const step = useFeatureTour((state) => state.step)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [placement, setPlacement] = useState<(TourPlacement & { step: number }) | null>(null)
  const [size, setSize] = useState<Size | null>(null)
  // The step whose target went off the page after it showed, the user having gone elsewhere.
  const [lost, setLost] = useState<number | null>(null)
  const card = useRef<HTMLElement>(null)
  const restore = useRef<{ from: HTMLElement | null } | null>(null)
  const current = step === null ? undefined : tourStep(step)
  const shown = spot && spot.step === step ? spot : null
  const adrift = !shown && lost !== null && lost === step
  const ready = placement !== null && placement.step === step

  // The step's target, looked for each frame until it shows; a step whose target never shows is passed over.
  useEffect(() => {
    const target = current?.target
    if (step === null || !target) return
    let frame = 0
    let waited = 0
    setLost(null)
    const look = () => {
      const targets = findTourTargets(target)
      if (targets.length > 0) {
        featureTourTargetFound()
        setSpot({ step, targets, rect: tourRectOf(targets) })
        return
      }
      if (++waited < TARGET_WAIT_FRAMES) frame = requestAnimationFrame(look)
      else passFeatureTourStep(host)
    }
    frame = requestAnimationFrame(look)
    return () => cancelAnimationFrame(frame)
  }, [step, current?.target, host])

  // A target that went off the page is looked for again as the page changes; it shows once more
  // when the user goes back to it, and the step is not passed over meanwhile.
  useEffect(() => {
    const target = current?.target
    if (!adrift || step === null || !target) return
    let frame = 0
    const look = () => {
      frame = 0
      const targets = findTourTargets(target)
      if (targets.length === 0) return
      setLost(null)
      setSpot({ step, targets, rect: tourRectOf(targets) })
    }
    const wake = () => { if (!frame) frame = requestAnimationFrame(look) }
    const changed = new MutationObserver((records) => {
      if (records.some((record) => !(record.target instanceof Element) || !record.target.closest('.feature-tour'))) wake()
    })
    changed.observe(document.body, { childList: true, subtree: true, attributes: true })
    window.addEventListener('resize', wake)
    wake()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      changed.disconnect()
      window.removeEventListener('resize', wake)
    }
  }, [adrift, step, current?.target])

  // The ring follows its target. Scroll, resize and change wake a watch that goes frame by frame
  // while things move and rests once they are still, so an idle tour costs nothing.
  useEffect(() => {
    const watched = shown?.targets
    const watchedStep = shown?.step ?? null
    if (!watched) return
    const sizeOf = (): Size => ({ width: card.current?.offsetWidth ?? 0, height: card.current?.offsetHeight ?? 0 })
    const sameSize = (a: Size, b: Size): boolean => a.width === b.width && a.height === b.height
    let frame = 0
    let still = SETTLE_FRAMES
    let rect = tourRectOf(watched)
    let cardSize = sizeOf()
    const track = () => {
      frame = 0
      const nextRect = tourRectOf(watched)
      // Gone from the page, or hidden: what it measures is nothing, so ring and card let go of it.
      if (watched.some((element) => !element.isConnected) || (nextRect.width === 0 && nextRect.height === 0)) {
        setSpot(null)
        setLost(watchedStep)
        return
      }
      const nextSize = sizeOf()
      if (!sameTourRect(nextRect, rect) || !sameSize(nextSize, cardSize)) {
        rect = nextRect
        cardSize = nextSize
        still = 0
        setSpot((previous) => (previous ? { ...previous, rect: nextRect } : previous))
        setSize(nextSize)
      }
      if (++still < SETTLE_FRAMES) frame = requestAnimationFrame(track)
    }
    const wake = () => {
      still = 0
      if (!frame) frame = requestAnimationFrame(track)
    }
    const resized = new ResizeObserver(wake)
    for (const element of watched) resized.observe(element)
    if (card.current) resized.observe(card.current)
    // What the tour itself writes is no reason to look again.
    const changed = new MutationObserver((records) => {
      if (records.some((record) => !(record.target instanceof Element) || !record.target.closest('.feature-tour'))) wake()
    })
    changed.observe(document.body, { childList: true, subtree: true, attributes: true })
    window.addEventListener('resize', wake)
    window.addEventListener('scroll', wake, true)
    wake()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resized.disconnect()
      changed.disconnect()
      window.removeEventListener('resize', wake)
      window.removeEventListener('scroll', wake, true)
    }
  }, [shown?.targets])

  // What the ring is around goes without an accent of its own meanwhile, so every step is ringed
  // the same way (feature-tour.css).
  useEffect(() => {
    const watched = shown?.targets
    if (!watched) return
    for (const element of watched) element.setAttribute('data-tour-ring', '')
    return () => { for (const element of watched) element.removeAttribute('data-tour-ring') }
  }, [shown?.targets])

  useLayoutEffect(() => {
    const element = card.current
    if (!shown || !element) return
    const next = placeTourCard(
      inflateTourRect(shown.rect, TOUR_RING),
      { width: element.offsetWidth, height: element.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      current?.side ?? 'right'
    )
    setPlacement((previous) => (previous && previous.step === shown.step && sameTourPlacement(previous, next) ? previous : { ...next, step: shown.step }))
  }, [shown, size, current?.side])

  // Each step's card takes focus, so it is read and its keys work; focus goes back to what had it
  // once the tour ends.
  useEffect(() => {
    if (step === null) {
      const from = restore.current?.from
      restore.current = null
      if (from?.isConnected) from.focus({ preventScroll: true })
      return
    }
    if (!restore.current) restore.current = { from: document.activeElement instanceof HTMLElement ? document.activeElement : null }
    if (ready) card.current?.focus({ preventScroll: true })
  }, [step, ready])

  // Esc leaves the tour, unless a menu or dialog opened meanwhile takes Esc first.
  useEffect(() => {
    if (step === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || modalOverlayOpen()) return
      event.preventDefault()
      event.stopPropagation()
      endFeatureTour(host)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [step, host])

  if (step === null || !current) return null
  const placed = ready && !adrift ? placement : null
  const ring = shown ? inflateTourRect(shown.rect, TOUR_RING) : null
  const last = step === TOUR_STEPS.length - 1
  const cardStyle: CardStyle | undefined = placed ? { left: placed.left, top: placed.top, '--tour-arrow': `${placed.arrow}px` } : undefined
  return (
    <div className="feature-tour">
      {ring && <div className="feature-tour-spot" data-pet-avoid aria-hidden="true"
        style={{ left: ring.left, top: ring.top, width: ring.width, height: ring.height }} />}
      <aside
        ref={card}
        className="feature-tour-card"
        data-side={adrift ? 'none' : placed?.side}
        data-pet-avoid
        tabIndex={-1}
        aria-live="polite"
        aria-label={t(current.title)}
        style={cardStyle}
      >
        <button type="button" className="tool-button feature-tour-close" aria-label={t('FeatureTour.skip')} onClick={() => endFeatureTour(host)}><CloseIcon /></button>
        <div className="feature-tour-step" key={step}>
          <h2>{t(current.title)}</h2>
          <p>{t(current.body)}</p>
          {step === 0 && <p className="feature-tour-hint">{t('FeatureTour.escapeHint')}</p>}
        </div>
        <div className="feature-tour-actions">
          <span className="feature-tour-progress">{t('FeatureTour.stepOf', { current: step + 1, total: TOUR_STEPS.length })}</span>
          {step > 0 && <button type="button" className="button ghost" onClick={() => previousFeatureTour(host)}><ArrowLeftIcon />{t('FeatureTour.back')}</button>}
          <button type="button" className="button primary" onClick={() => last ? endFeatureTour(host) : nextFeatureTour(host)}>
            {t(last ? 'FeatureTour.finish' : 'FeatureTour.next')}{!last && <ArrowRightIcon />}
          </button>
        </div>
      </aside>
    </div>
  )
}
