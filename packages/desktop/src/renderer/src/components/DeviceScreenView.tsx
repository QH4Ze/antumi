import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent, type ReactElement, type RefObject } from 'react'
import { RpcError, type Device, type DeviceButton, type DeviceInput, type DevicesStatus } from '@antumi/protocol'
import { canCopyImages } from '../attachment-images'
import { askConfirm } from '../confirm-dialog'
import { useCore, useHostKey, usePerform } from '../core-store'
import { browserStreamSystem, connectDeviceStream, createPointerInput, pointIn, screenKey, textInputs, wheelNotches, type BrowserPicture, type DeviceScreen } from '../device-stream'
import { receiveDevices } from '../devices'
import { localized, t } from '../i18n'
import { reasonText } from '../labels'
import { showError } from '../window-store'
import { ComponentControl } from './DeviceSettings'
import { Popover } from './Popover'
import { ArrowLeftIcon, CameraIcon, HomeKeyIcon, LockIcon, PowerIcon, RecentsKeyIcon, RotateRightIcon, VolumeDownIcon, VolumeUpIcon } from './icons'

// One emulator's screen in the panel: connected while it can be seen, and driven from here.

type Phase = { kind: 'starting' } | { kind: 'live' } | { kind: 'ended' | 'failed'; message: string | null } | { kind: 'shutdown' }

type Tap = { key: number; x: number; y: number }

const BUTTONS: Record<DeviceButton, { label: string; Icon: () => ReactElement }> = localized(() => ({
  back: { label: t('DevicePanel.back'), Icon: ArrowLeftIcon },
  home: { label: t('DevicePanel.home'), Icon: HomeKeyIcon },
  recents: { label: t('DevicePanel.recents'), Icon: RecentsKeyIcon },
  power: { label: t('DevicePanel.power'), Icon: LockIcon },
  'volume-up': { label: t('DevicePanel.volumeUp'), Icon: VolumeUpIcon },
  'volume-down': { label: t('DevicePanel.volumeDown'), Icon: VolumeDownIcon }
}))

export function DeviceScreenView({ device, status, shown }: { device: Device; status: DevicesStatus; shown: boolean }) {
  const host = useHostKey()
  const rpc = useCore((s) => s.rpc)
  const perform = usePerform()
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' })
  const [screen, setScreen] = useState<DeviceScreen | null>(null)
  const [taps, setTaps] = useState<Tap[]>([])
  const [attempt, setAttempt] = useState(0)
  const [surface, setSurface] = useState<HTMLDivElement | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const keys = useRef<HTMLTextAreaElement>(null)
  const stream = useRef<ReturnType<typeof connectDeviceStream> | null>(null)
  // Once ended it stays so until asked again: coming back into view must not start an emulator anew.
  const halted = useRef(false)
  const seen = useRef(false)
  const state = useRef(device.state)
  state.current = device.state
  const clipboard = useRef(status.settings.androidClipboard)
  clipboard.current = status.settings.androidClipboard
  const send = (input: DeviceInput) => stream.current?.send(input)
  const [pointer] = useState(() => createPointerInput(send, browserStreamSystem().schedule))

  const platform = status.platforms.find((each) => each.platform === device.platform)
  const component = platform?.component.state
  const blocked = component === 'needed' || component === 'downloading' || component === 'failed'

  useEffect(() => {
    if (!rpc || !shown || blocked || halted.current) return
    // Shut down while out of view.
    if (seen.current && state.current === 'shutdown') {
      halted.current = true
      setPhase({ kind: 'shutdown' })
      return
    }
    let cancelled = false
    let tap = 0
    let live = false
    let turn: DeviceScreen['turn']
    setPhase({ kind: 'starting' })
    const draw = (picture: BrowserPicture) => {
      const target = canvas.current
      if (!target) return
      const width = 'displayWidth' in picture ? picture.displayWidth : picture.width
      const height = 'displayHeight' in picture ? picture.displayHeight : picture.height
      const across = turn === 90 || turn === 270
      const shown = across ? { width: height, height: width } : { width, height }
      if (target.width !== shown.width || target.height !== shown.height) Object.assign(target, shown)
      const context = target.getContext('2d')
      context?.setTransform(1, 0, 0, 1, shown.width / 2, shown.height / 2)
      if (turn) context?.rotate(turn * Math.PI / 180)
      context?.drawImage(picture, -width / 2, -height / 2, width, height)
      if (!live) {
        live = true
        seen.current = true
        setPhase({ kind: 'live' })
      }
    }
    rpc.call('devices.open', { id: device.id }).then(({ url }) => {
      if (cancelled) return
      stream.current = connectDeviceStream({
        url,
        system: browserStreamSystem(),
        draw,
        onEvent: (event) => {
          if (event.type === 'screen') {
            turn = event.turn
            setScreen(event)
          } else if (event.type === 'clipboard') {
            if (clipboard.current) void navigator.clipboard.writeText(event.text).catch(() => {})
          } else if (event.x !== null && event.y !== null) {
            const mark = { key: ++tap, x: event.x, y: event.y }
            setTaps((all) => [...all.slice(-4), mark])
          }
        },
        onEnd: (message) => {
          halted.current = true
          setPhase({ kind: 'ended', message })
        }
      })
    }, (error: unknown) => {
      if (cancelled) return
      const reason = error instanceof RpcError ? error.reason : undefined
      // Fetching it changes what this waits on, which opens again by itself.
      if (reason !== 'device-component-needed') halted.current = true
      const message = error instanceof Error ? error.message : String(error)
      setPhase({ kind: 'failed', message: reason ? reasonText(reason, message) : message })
    })
    return () => {
      cancelled = true
      pointer.cancel()
      stream.current?.close()
      stream.current = null
      setTaps([])
    }
  }, [rpc, device.id, shown, blocked, attempt, pointer])

  const retry = () => {
    halted.current = false
    seen.current = false
    setPhase({ kind: 'starting' })
    setAttempt((n) => n + 1)
  }

  // React's wheel listeners are passive, and this one has to keep the page still.
  useEffect(() => {
    if (!surface) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      pointer.scroll(pointIn(surface.getBoundingClientRect(), event.clientX, event.clientY), wheelNotches(event.deltaX, event.deltaMode), wheelNotches(event.deltaY, event.deltaMode))
    }
    surface.addEventListener('wheel', onWheel, { passive: false })
    return () => surface.removeEventListener('wheel', onWheel)
  }, [surface, pointer])

  const at = (event: PointerEvent<HTMLDivElement>) => pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = at(event)
    const field = keys.current
    if (field) {
      field.style.left = `${point.x * 100}%`
      field.style.top = `${point.y * 100}%`
      field.focus({ preventScroll: true })
    }
    pointer.down(point)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = screenKey({
      key: event.key, code: event.code, shiftKey: event.shiftKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey,
      isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode, defaultPrevented: event.defaultPrevented
    })
    if (!action) return
    event.preventDefault()
    if (action === 'leave') event.currentTarget.blur()
    else send(action)
  }
  const flushText = () => {
    const field = keys.current
    if (!field) return
    textInputs(field.value).forEach(send)
    field.value = ''
  }
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    event.preventDefault()
    textInputs(event.clipboardData.getData('text/plain')).forEach(send)
  }

  const shutDown = async () => {
    if (!device.startedHere && !(await askConfirm({ message: t('DevicePanel.shutdownConfirm', { name: device.name }), confirm: t('DevicePanel.shutdown') }))) return
    const next = await perform((client) => client.call('devices.shutdown', { id: device.id }))
    if (!next) return
    halted.current = true
    stream.current?.close()
    stream.current = null
    setPhase({ kind: 'shutdown' })
    receiveDevices(host, next)
  }

  const live = phase.kind === 'live' && !blocked
  return (
    <>
      {live && screen && (
        <div className="device-toolbar" role="toolbar" aria-label={t('DevicePanel.toolbar')}>
          {screen.buttons.map((button) => {
            const { label, Icon } = BUTTONS[button]
            return <button key={button} type="button" className="tool-button" aria-label={label} data-tooltip={label} onClick={() => send({ type: 'button', button })}><Icon /></button>
          })}
          {screen.rotates && <button type="button" className="tool-button" aria-label={t('DevicePanel.rotate')} data-tooltip={t('DevicePanel.rotate')} onClick={() => send({ type: 'rotate' })}><RotateRightIcon /></button>}
          <ScreenshotButton canvas={canvas} name={device.name} />
          <button type="button" className="tool-button" aria-label={t('DevicePanel.shutdown')} data-tooltip={t('DevicePanel.shutdown')} onClick={() => void shutDown()}><PowerIcon /></button>
        </div>
      )}
      <div className="device-stage">
        {/* Laid out before the first picture, which is drawn into it. */}
        <div className="device-fit" style={{ visibility: live ? undefined : 'hidden', '--device-ratio': screen ? screen.width / screen.height : 0.5 }}>
          <div
            ref={setSurface}
            className="device-screen"
            onPointerDown={onPointerDown}
            onPointerMove={(event) => pointer.move(at(event))}
            onPointerUp={(event) => pointer.up(at(event))}
            onPointerCancel={() => pointer.cancel()}
            onLostPointerCapture={() => pointer.cancel()}
          >
            <canvas ref={canvas} aria-hidden="true" />
            <textarea
              ref={keys}
              className="device-keys"
              aria-label={t('DevicePanel.screen', { name: device.name })}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              onKeyDown={onKeyDown}
              onInput={(event) => { if (!(event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing)) flushText() }}
              onCompositionEnd={flushText}
              onPaste={onPaste}
            />
            {taps.map((mark) => <span key={mark.key} className="device-tap" aria-hidden="true" style={{ left: `${mark.x * 100}%`, top: `${mark.y * 100}%` }} onAnimationEnd={() => setTaps((all) => all.filter((each) => each.key !== mark.key))} />)}
          </div>
        </div>
        {blocked && platform ? (
          <div className="device-state">
            <p>{t('DevicePanel.componentNeeded')}</p>
            <ComponentControl platform={platform} onStatus={(next) => receiveDevices(host, next)} />
          </div>
        ) : <PhaseMessage phase={phase} name={device.name} onRetry={retry} />}
      </div>
    </>
  )
}

export function PhaseMessage({ phase, name, onRetry }: { phase: Phase; name: string; onRetry: () => void }) {
  if (phase.kind === 'live') return null
  if (phase.kind === 'starting') {
    return <div className="device-state" role="status"><p>{t('DevicePanel.starting', { name })}</p><p className="muted">{t('DevicePanel.startingSlow')}</p></div>
  }
  return (
    <div className="device-state" role={phase.kind === 'failed' ? 'alert' : 'status'}>
      <p>{phase.kind === 'failed' ? t('DevicePanel.failed') : phase.kind === 'ended' ? t('DevicePanel.ended') : t('DevicePanel.wasShutDown')}</p>
      {phase.kind !== 'shutdown' && phase.message && phase.message !== t('DevicePanel.failed') && <p className="muted">{phase.message}</p>}
      <button type="button" className="button small" onClick={onRetry}>{phase.kind === 'ended' ? t('DevicePanel.reconnect') : phase.kind === 'failed' ? t('DevicePanel.retry') : t('DevicePanel.start')}</button>
    </div>
  )
}

function ScreenshotButton({ canvas, name }: { canvas: RefObject<HTMLCanvasElement | null>; name: string }) {
  const [open, setOpen] = useState(false)
  const picture = () => new Promise<Blob>((resolve, reject) => {
    const failed = () => reject(new Error('no picture'))
    if (canvas.current) canvas.current.toBlob((blob) => (blob ? resolve(blob) : failed()), 'image/png')
    else failed()
  })
  const failed = () => showError(t('DevicePanel.screenshotFailed'))
  const copy = () => {
    setOpen(false)
    // The write starts within the click, which the clipboard asks for, and waits for the picture.
    void navigator.clipboard.write([new ClipboardItem({ 'image/png': picture() })]).catch(failed)
  }
  const save = () => {
    setOpen(false)
    void picture().then((blob) => {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${name.replace(/[^\p{L}\p{N}_-]+/gu, '_')}-${Date.now()}.png`
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }, failed)
  }
  return (
    <span className="menu-anchor">
      <button type="button" className="tool-button" aria-haspopup="true" aria-expanded={open} aria-label={t('DevicePanel.screenshot')} data-tooltip={open ? undefined : t('DevicePanel.screenshot')} onClick={() => setOpen(!open)}><CameraIcon /></button>
      {open && (
        <Popover label={t('DevicePanel.screenshot')} align="end" onClose={() => setOpen(false)}>
          {canCopyImages() && <button type="button" className="menu-item" onClick={copy}>{t('ChatImages.copyImage')}</button>}
          <button type="button" className="menu-item" onClick={save}>{t('UsageShare.save')}</button>
        </Popover>
      )}
    </span>
  )
}
