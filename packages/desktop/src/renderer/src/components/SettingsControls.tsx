import { EffortTrack, type EffortStyle } from './EffortTrack'
import { t } from '../i18n'
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { RotateLeftIcon } from './icons'
import { RowHeading, RowMark, RowsUnderTitle, useMarkedRows } from './ThisComputersRows'

const bringIntoView = (row: HTMLElement | null) => row?.scrollIntoView({ block: 'nearest' })

export function SettingsRow({
  label,
  description,
  control,
  revealed
}: {
  label: ReactNode
  description?: ReactNode
  control: (labelId: string) => ReactNode
  // One a link led here for.
  revealed?: boolean
}) {
  const labelId = useId()
  return (
    <div className="settings-row" data-revealed={revealed || undefined} ref={revealed ? bringIntoView : undefined}>
      <div className="settings-row-text">
        <RowHeading>
          <div id={labelId} className="settings-row-label">
            {label}
          </div>
        </RowHeading>
        {description && <p className="settings-row-description">{description}</p>}
      </div>
      <div className="settings-row-control">{control(labelId)}</div>
    </div>
  )
}

// A card of rows, for a section that splits its settings by what they shape; untitled where the
// card heads itself.
export function SettingsGroup({ title, icon, children }: { title?: string; icon?: ReactNode; children: ReactNode }) {
  const titleId = useId()
  const marked = useMarkedRows()
  return (
    <section className="settings-subsection" aria-labelledby={title ? titleId : undefined}>
      {title && <h3 id={titleId} className="settings-subsection-title">{icon}{title}<RowMark /></h3>}
      <div className="settings-card">{title && marked ? <RowsUnderTitle>{children}</RowsUnderTitle> : children}</div>
    </section>
  )
}

export function Segmented<T extends string>({
  labelId,
  value,
  options,
  onChange,
  disabled = false,
  slide = false,
  track
}: {
  labelId: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
  disabled?: boolean
  // A sliding mark that can also be dragged across the choices.
  slide?: boolean
  track?: EffortStyle
}) {
  const [drag, setDrag] = useState<{ pointer: number; value: T; moved: boolean; position?: number } | null>(null)
  const shown = drag?.value ?? value
  const selected = options.findIndex((option) => option.value === shown)
  const group = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  // The first place is taken without gliding there; the choices may wrap, so it is measured, and again on resize.
  const [placed, setPlaced] = useState(false)
  useLayoutEffect(() => {
    const element = group.current
    if (!slide || track || !element) return
    const measure = () => {
      const button = element.querySelectorAll<HTMLButtonElement>('button[role="radio"]')[selected]
      setThumb(button ? { left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight } : null)
    }
    measure()
    const frame = requestAnimationFrame(() => setPlaced(true))
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [slide, Boolean(track), selected, options.length])

  function positionAt(element: HTMLDivElement, x: number) {
    const { left, width } = element.getBoundingClientRect()
    return Math.max(0, Math.min(1, (x - left - 14) / Math.max(1, width - 28)))
  }

  // Choices can wrap and differ in width. In a gap or beyond an end, keep the nearest one.
  function nearest(event: PointerEvent<HTMLDivElement>) {
    let distance = Infinity
    let index = -1
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
    if (track) {
      const position = positionAt(event.currentTarget, event.clientX)
      const i = Math.round(position * (options.length - 1))
      return { button: buttons[i], option: options[i], position }
    }
    buttons.forEach((button, i) => {
      const rect = button.getBoundingClientRect()
      const dx = Math.max(0, rect.left - event.clientX, event.clientX - rect.right)
      const dy = Math.max(0, rect.top - event.clientY, event.clientY - rect.bottom)
      const next = dx * dx + dy * dy
      if (next < distance) {
        distance = next
        index = i
      }
    })
    return { button: buttons[index], option: options[index], position: undefined }
  }

  function moveSelection(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (disabled) return
    let next: number
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        next = (index + options.length - 1) % options.length
        break
      case 'ArrowRight':
      case 'ArrowDown':
        next = (index + 1) % options.length
        break
      default:
        return
    }
    event.preventDefault()
    const option = options[next]
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button[role="radio"]')
    buttons?.[next]?.focus()
    if (option && next !== selected) onChange(option.value)
  }

  return (
    <div
      ref={group}
      className="segmented"
      data-track={track?.skin}
      data-dragging={drag !== null || undefined}
      data-slide={slide || undefined}
      data-placed={placed || undefined}
      role="radiogroup"
      aria-labelledby={labelId}
      aria-disabled={disabled || undefined}
      onPointerMove={(event) => {
        if (drag?.pointer !== event.pointerId || disabled) return
        const { option, position } = nearest(event)
        if (option && (option.value !== drag.value || position !== drag.position)) {
          setDrag({ ...drag, value: option.value, position, moved: drag.moved || option.value !== drag.value })
        }
      }}
      onPointerUp={(event) => {
        if (drag?.pointer !== event.pointerId) return
        setDrag(null)
        if (disabled) return
        const { button, option } = nearest(event)
        button?.focus({ preventScroll: true })
        // A press that stayed on its choice is a click, which also picks the one already shown: it may
        // only be followed from a default. Dragging away and back picks nothing.
        const clicked = !drag.moved && option?.value === drag.value
        if (option && (clicked || option.value !== value)) onChange(option.value)
      }}
      onLostPointerCapture={(event) => { if (drag?.pointer === event.pointerId) setDrag(null) }}
      onPointerCancel={(event) => { if (drag?.pointer === event.pointerId) setDrag(null) }}
    >
      {track ? (
        <EffortTrack {...track} count={options.length} label={options[selected]?.label}
          position={drag?.position ?? Math.max(0, selected) / (options.length - 1)} />
      ) : slide && thumb && <span className="segmented-thumb" aria-hidden="true" style={thumb} />}
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === shown}
          onPointerDown={(event) => {
            if (!slide || disabled || drag || !event.isPrimary || event.button !== 0 || options.length < 2) return
            // Capture on the group so the click following pointerup cannot also activate a button.
            group.current?.setPointerCapture(event.pointerId)
            const position = track && group.current ? positionAt(group.current, event.clientX) : undefined
            const start = position === undefined ? option : options[Math.round(position * (options.length - 1))]
            setDrag({ pointer: event.pointerId, value: start?.value ?? option.value, moved: false, position })
          }}
          tabIndex={index === Math.max(0, selected) ? 0 : -1}
          disabled={disabled}
          onKeyDown={(event) => moveSelection(event, index)}
          onClick={() => { if (!disabled) onChange(option.value) }}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({
  labelId,
  checked,
  onChange,
  disabled = false,
  title
}: {
  labelId: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  title?: string
}) {
  return (
    <label className="switch" title={title}>
      <input
        type="checkbox"
        role="switch"
        aria-labelledby={labelId}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true" />
    </label>
  )
}

export function Stepper({
  labelId,
  value,
  min,
  max,
  unit,
  step = 1,
  onChange
}: {
  labelId: string
  value: number
  min: number
  max: number
  unit: string
  step?: number
  onChange: (value: number) => void
}) {
  return (
    <div className="stepper" role="group" aria-labelledby={labelId}>
      <button type="button" aria-label={t('SettingsControls.decrease')} disabled={value <= min} onClick={() => onChange(Math.max(min, Number((value - step).toFixed(2))))}>
        −
      </button>
      <output aria-live="polite">
        {value} {unit}
      </output>
      <button type="button" aria-label={t('SettingsControls.increase')} disabled={value >= max} onClick={() => onChange(Math.min(max, Number((value + step).toFixed(2))))}>
        +
      </button>
    </div>
  )
}

// A control with a way back to its default beside it, shown once it is off the default; its room is
// kept meanwhile, so the control does not shift as it comes and goes.
export function Resettable({ changed, label, onReset, children }: { changed: boolean; label: string; onReset: () => void; children: ReactNode }) {
  return (
    <span className="settings-resettable">
      <button
        type="button"
        className="icon-button settings-reset"
        aria-label={t('SettingsControls.resetToDefault', { label: label })}
        data-tooltip={t('SettingsControls.resetToDefault_1523')}
        hidden={!changed}
        onClick={onReset}
      >
        <RotateLeftIcon />
      </button>
      {children}
    </span>
  )
}
