import { useEffect, useRef } from 'react'
import type { Preferences } from '../preferences'
import { t } from '../i18n'
import { BrainIcon } from './icons'

export type EffortStyle = { skin: Exclude<Preferences['effortSkin'], 'default'>; fast: boolean }

// Integrate speed instead of changing animation duration, so Fast never jumps to a different phase.
export function EffortTrack({ skin, fast, count, position, label }: EffortStyle & {
  count: number
  position: number
  label?: string
}) {
  const empty = label === undefined
  const pattern = useRef<HTMLSpanElement>(null)
  const target = useRef(1)
  useEffect(() => {
    target.current = fast ? (skin === 'stars' ? 10 : 6) : 1
  }, [skin, fast])

  useEffect(() => {
    const layer = pattern.current
    if (!layer) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let frame = 0
    let last = 0
    let offset = 0
    let speed = target.current
    const tick = (now: number) => {
      const dt = last ? Math.min(64, now - last) : 0
      last = now
      speed += (target.current - speed) * (1 - Math.exp(-dt / 100))
      offset = (offset + dt * speed * (skin === 'stars' ? 0.008 : 0.03)) % 180
      layer.style.transform = `translateX(${offset}px)`
      frame = requestAnimationFrame(tick)
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      last = 0
      if (!reduced.matches && !document.hidden) frame = requestAnimationFrame(tick)
    }
    sync()
    reduced.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      cancelAnimationFrame(frame)
      reduced.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [skin, empty])

  return (
    <span className="effort-track" aria-hidden="true">
      <span className="effort-heading" style={{ opacity: Math.min(1, Math.max(0, (position - 0.36) * 8)) }}>
        <BrainIcon />{t('ChatPicker.reasoningEffort_373')}
      </span>
      <span className="effort-path">
        {label !== undefined && (
          <span className="effort-fill" style={{ width: `calc(${position * 100}% + 28px)` }}>
            <span ref={pattern} className="effort-pattern" />
          </span>
        )}
        {Array.from({ length: count }, (_, i) => <i key={i} data-filled={(!empty && i <= position * (count - 1)) || undefined} />)}
        <span className="effort-knob" data-empty={label === undefined || undefined} style={{ left: `${position * 100}%` }} />
      </span>
      <span className="effort-hint" style={{ left: `${position * 100}%`, transform: `translateX(-${position * 100}%)` }}>{label ?? t('ChatOptionsBar.defaultEffort')}</span>
    </span>
  )
}
