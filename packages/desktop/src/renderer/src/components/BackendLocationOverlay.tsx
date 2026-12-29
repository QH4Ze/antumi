import { lazy, Suspense, type ReactElement } from 'react'
import type { ConnectedHost, HostKey } from '../../../shared/backend-location'
import { hostLabel, hostLevel, hostStatus } from '../backend-location-labels'
import { switchHost, useBackendLocation } from '../backend-location-state'
import { useReducedMotion } from '../reduced-motion'
import { t } from '../i18n'
import { setSettingsOpen, useWindow } from '../window-store'
import { StatusDot } from './RowStatus'
import './backend-location-overlay.css'

const PetSprite = lazy(() => import('./PetSprite').then((m) => ({ default: m.PetSprite })))

// The hosts the window is waiting for, while there is none to show anything of: each on its way or
// failed. One out of reach was there before, and what it said is still worth reading. This machine
// starts in a moment, as it always has, under a page that says it is connecting.
export function waitingFor(hosts: readonly ConnectedHost[]): readonly ConnectedHost[] {
  const on = hosts.filter((host) => host.on)
  const waits = on.every((host) => host.state === 'failed' || (host.state === 'starting' && host.key !== 'local'))
  return waits && on.some(({ key }) => key !== 'local') ? on : []
}

// Covers the page while no host is there yet, or while the one it shows gives way to another where the
// app has one at a time (HarmonyOS): what it draws is about to be another place's. The settings page
// is above it, as that is where a host is looked into.
// The scene — 软陶 on a swing strung from a bar between two trees, swinging toward the viewer and
// back — is the wait; under it, what is waited for.

export function BackendLocationOverlay(): ReactElement | null {
  const hosts = useBackendLocation((s) => s.hosts)
  const movingTo = useBackendLocation((s) => s.movingTo)
  const settings = useWindow((s) => s.settingsOpen)
  const reduced = useReducedMotion()
  const waiting = movingTo === null ? waitingFor(hosts) : []
  if (movingTo === null && (waiting.length === 0 || settings)) return null
  const title = movingTo !== null || waiting.some(({ state }) => state === 'starting') ? t('BackendLocation.waiting') : t('BackendLocation.noneUp')
  const openSettings = (host: HostKey) => {
    useBackendLocation.setState({ open: host })
    setSettingsOpen(true, 'backend-location')
  }
  return (
    <div className="backend-location-overlay" role="status" aria-label={title}>
      <div className="backend-location-overlay-body">
        <div className="backend-location-overlay-scene" aria-hidden="true">
          <span className="backend-location-overlay-branch" />
          <span className="backend-location-overlay-tree backend-location-overlay-tree-left">
            <span className="backend-location-overlay-crown" />
            <span className="backend-location-overlay-canopy" />
            <span className="backend-location-overlay-trunk" />
          </span>
          <span className="backend-location-overlay-tree backend-location-overlay-tree-right">
            <span className="backend-location-overlay-crown" />
            <span className="backend-location-overlay-canopy" />
            <span className="backend-location-overlay-trunk" />
          </span>
          <span className="backend-location-overlay-ground" />
          <span className="backend-location-overlay-swing">
            <span className="backend-location-overlay-rope backend-location-overlay-rope-left" />
            <span className="backend-location-overlay-rope backend-location-overlay-rope-right" />
            <span className="backend-location-overlay-seat" />
            <Suspense fallback={null}><PetSprite pose="sit" walking={false} lookX={0} lookY={0} reduced={reduced} size={72} /></Suspense>
          </span>
        </div>
        <div className="backend-location-overlay-title">{title}</div>
        {waiting.map((host) => (
          <div key={host.key} className="backend-location-overlay-host">
            <span>{hostLabel(host)}</span>
            <StatusDot status={{ text: hostStatus(host), level: hostLevel(host) }} />
            {host.state === 'failed' && <button type="button" className="button" onClick={() => void switchHost(host.key, true)}>{t('BackendLocation.retry')}</button>}
            <button type="button" className="button ghost" onClick={() => openSettings(host.key)}>{t('BackendLocation.see')}</button>
          </div>
        ))}
      </div>
    </div>
  )
}
