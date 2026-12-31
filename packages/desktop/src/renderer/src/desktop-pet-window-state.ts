import { create } from 'zustand'
import type { DesktopPetGeometry } from '../../shared/desktop-pet'
import {
  onDesktopPetAttention,
  onDesktopPetGeometry,
  onDesktopPetMainState,
  onDesktopPetMiniChanged,
  onDesktopPetPositionSaved,
  onDesktopPetViewing
} from './desktop-bridge'
import { coreOf, hostKeys } from './hosts'
import { setPreference, usePreferences } from './preferences'

export const useDesktopPetGeometry = create<DesktopPetGeometry | null>()(() => null)
export const useDesktopPetUnseen = create<Readonly<Record<string, true>>>()(() => ({}))
export const useDesktopPetViewing = create<ReadonlySet<string>>()(() => new Set())
export const useDesktopPetMainAlive = create<boolean>()(() => true)

export function followDesktopPet(): () => void {
  const unsubGeometry = onDesktopPetGeometry((geometry) => useDesktopPetGeometry.setState(geometry, true))
  const unsubAttention = onDesktopPetAttention((ids) => {
    const next: Record<string, true> = {}
    for (const id of ids) next[id] = true
    useDesktopPetUnseen.setState(next, true)
    // Authoritative unseen state from the main window supersedes any local fallback accumulated while main was closed.
    for (const host of hostKeys()) coreOf(host).setState({ unseen: {} })
  })
  const unsubViewing = onDesktopPetViewing((ids) => useDesktopPetViewing.setState(new Set(ids), true))
  const unsubMainState = onDesktopPetMainState((alive) => {
    useDesktopPetMainAlive.setState(alive, true)
    if (!alive) useDesktopPetViewing.setState(new Set(), true)
  })
  // When macOS closes the main window, main forwards saved drag/mini updates here so shared localStorage stays current.
  const unsubPosition = onDesktopPetPositionSaved((position) => {
    if (usePreferences.getState().petRememberPosition) setPreference('petSavedPosition', position)
  })
  const unsubMini = onDesktopPetMiniChanged((edge) => setPreference('petMiniEdge', edge))
  return () => {
    unsubGeometry()
    unsubAttention()
    unsubViewing()
    unsubMainState()
    unsubPosition()
    unsubMini()
  }
}
