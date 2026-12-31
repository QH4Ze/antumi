import { Component, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react'
import {
  dragDesktopPet,
  layoutDesktopPetOverlay,
  layoutRequestPopup,
  onDesktopPetGeometry,
  onRequestPopupGeometry,
  onRequestPopupWanted,
  setDesktopPetInteractive,
  setRequestPopupInteractive
} from '../desktop-bridge'
import { t } from '../i18n'

export type CrashWindowKind = 'desktop-pet' | 'request-popup' | 'default'

export interface CrashWindowController {
  restore: () => void
  enableInteraction: () => void
  dismiss: () => void
  stop: () => void
}

// Room for the message and its buttons, however small the window was when the page crashed.
const FALLBACK_PET_OVERLAY = { kind: 'speech', width: 284, height: 180, peekExpanded: true } as const
const END_STALE_DRAG = { phase: 'end', screenX: 0, screenY: 0 } as const
const FALLBACK_POPUP_HEIGHT = 200

export function currentCrashWindowKind(): CrashWindowKind {
  if (typeof document === 'undefined') return 'default'
  const kind = document.documentElement.dataset.window
  if (kind === 'desktop-pet' || kind === 'request-popup') return kind
  return 'default'
}

function enableOverlayInteraction(kind: CrashWindowKind): void {
  if (kind === 'desktop-pet') {
    setDesktopPetInteractive(true)
    return
  }
  if (kind === 'request-popup') setRequestPopupInteractive(true)
}

export function dismissCrashWindow(kind: CrashWindowKind): void {
  if (kind === 'desktop-pet') {
    window.close()
    return
  }
  if (kind === 'request-popup') layoutRequestPopup(false, 0)
}

export function createCrashWindowController(kind: CrashWindowKind): CrashWindowController {
  if (kind === 'default') {
    return { restore: () => {}, enableInteraction: () => {}, dismiss: () => {}, stop: () => {} }
  }
  let active = true
  let dismissed = false
  const enableInteraction = () => {
    if (!active || dismissed) return
    enableOverlayInteraction(kind)
  }
  const restore = () => {
    if (!active || dismissed) return
    if (kind === 'desktop-pet') {
      // Main ignores a new layout while it holds a drag the crashed page can no longer end.
      dragDesktopPet(END_STALE_DRAG)
      layoutDesktopPetOverlay(FALLBACK_PET_OVERLAY)
    } else {
      layoutRequestPopup(true, FALLBACK_POPUP_HEIGHT)
    }
    enableOverlayInteraction(kind)
  }
  restore()
  const unsubGeometry = kind === 'desktop-pet'
    ? onDesktopPetGeometry(enableInteraction)
    : onRequestPopupGeometry(enableInteraction)
  // Main keeps this window for the next request, which a crashed page would never show: one put
  // away starts over, one that crashed out of sight says so. Never reload one still up, or a crash
  // that comes back on every load would loop.
  const unsubWanted = kind === 'request-popup'
    ? onRequestPopupWanted((wanted) => {
        if (!wanted) return
        if (dismissed) location.reload()
        else restore()
      })
    : () => {}
  const hasWindow = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  if (hasWindow) window.addEventListener('load', restore)
  const stop = () => {
    if (!active) return
    active = false
    unsubGeometry()
    unsubWanted()
    if (hasWindow) window.removeEventListener('load', restore)
  }
  const dismiss = () => {
    dismissed = true
    dismissCrashWindow(kind)
  }
  return { restore, enableInteraction, dismiss, stop }
}

function CrashFallback({ kind }: { kind: CrashWindowKind }) {
  const controllerRef = useRef<CrashWindowController | null>(null)
  useEffect(() => {
    const controller = createCrashWindowController(kind)
    controllerRef.current = controller
    return () => {
      controller.stop()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [kind])
  const dismissible = kind === 'desktop-pet' || kind === 'request-popup'
  const handleDismiss = () => {
    if (controllerRef.current) controllerRef.current.dismiss()
    else dismissCrashWindow(kind)
  }
  return (
    <div className="app window-error-boundary" onPointerEnter={() => controllerRef.current?.enableInteraction()}>
      <section className="detail-empty" role="alert">
        <div className="detail-empty-body window-error-boundary-body">
          <h2>Antumi</h2>
          <p>{t('ContactAuthor.crashed')}</p>
          <div className="window-error-boundary-actions">
            <button type="button" className="button" onClick={() => location.reload()}>{t('ContactAuthor.reload')}</button>
            {dismissible && (
              <button type="button" className="button ghost" onClick={handleDismiss}>{t('ContactAuthor.close')}</button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}

export class WindowErrorBoundary extends Component<{ children: ReactNode; windowKind?: CrashWindowKind }, { error: string | null }> {
  override state: { error: string | null } = { error: null }

  static getDerivedStateFromError(error: unknown): { error: string } {
    return { error: error instanceof Error ? error.message : String(error) }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[WindowErrorBoundary]', error, info.componentStack)
  }

  override render() {
    if (this.state.error === null) return this.props.children
    return <CrashFallback kind={this.props.windowKind ?? currentCrashWindowKind()} />
  }
}
