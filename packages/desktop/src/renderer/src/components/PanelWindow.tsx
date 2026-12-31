import { lazy, Suspense } from 'react'
import type { PanelKind } from '../../../shared/panel-window'
import { useWindow } from '../window-store'
import { usePanelWindowShortcuts } from '../panel-shortcuts'
import { EachHost, FrontScope } from './HostScopes'
import { ErrorToast } from './ErrorToast'
import { ProjectTrustDialog } from './ProjectTrustDialog'
import { useOccludesBrowser } from '../browser-occlusion'

const BrowserSidePanel = lazy(() => import('./BrowserSidePanel').then((m) => ({ default: m.BrowserSidePanel })))
const FilesPanel = lazy(() => import('./FilesPanel').then((m) => ({ default: m.FilesPanel })))
const GitPanel = lazy(() => import('./GitPanel').then((m) => ({ default: m.GitPanel })))
const SearchPalette = lazy(() => import('./SearchPalette').then((m) => ({ default: m.SearchPalette })))
const TerminalPanel = lazy(() => import('./TerminalPanel').then((m) => ({ default: m.TerminalPanel })))

// One panel, filling a window that can move to another display or become its own desktop.
export function PanelWindow({ kind }: { kind: PanelKind }) {
  const search = useWindow((state) => state.search)
  const error = useWindow((state) => state.error)
  useOccludesBrowser(Boolean(error))
  usePanelWindowShortcuts(kind)
  return (
    <div className="app panel-window">
      {/* As in the dock: of the host in front, told by what main's window has selected. */}
      <FrontScope><Suspense fallback={null}>{kind === 'browser' ? <BrowserSidePanel windowed /> : kind === 'files' ? <FilesPanel windowed /> : kind === 'git' ? <GitPanel windowed /> : <TerminalPanel windowed />}</Suspense></FrontScope>
      {kind === 'files' && search && <Suspense fallback={null}><SearchPalette initial={search} /></Suspense>}
      <EachHost><ProjectTrustDialog /></EachHost>
      {error && <ErrorToast message={error} />}
    </div>
  )
}
