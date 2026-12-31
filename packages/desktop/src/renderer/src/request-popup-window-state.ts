import { create } from 'zustand'
import { onRequestPopupAttention, onRequestPopupGeometry, onRequestPopupWanted, type PopupGeometry } from './desktop-bridge'

// Whether the main window wants the card up. Followed from the page's start: main says so as soon
// as the page loads, which may be before React has mounted anything to hear it.
export const useWanted = create<boolean>()(() => false)
export const setWanted = (wanted: boolean) => useWanted.setState(wanted, true)
// How main placed the window: an island over the menu bar, or a plain card under it.
export const useGeometry = create<PopupGeometry>()(() => ({ island: false, notch: null, maxHeight: 0 }))
// The chats with a reply the user has not looked at, as the main window says: it alone knows.
export const useUnseen = create<ReadonlySet<string>>()(() => new Set())

export function followRequestPopup(): void {
  onRequestPopupWanted(setWanted)
  onRequestPopupAttention((unseen) => useUnseen.setState(new Set(unseen), true))
  // How the card is drawn (styles.css): an island, joined to the notch when there is one.
  onRequestPopupGeometry((geometry) => {
    const { island, notch, maxHeight } = geometry
    const root = document.documentElement
    if (island) root.dataset.island = notch ? 'notch' : 'floating'
    else delete root.dataset.island
    root.style.setProperty('--notch-width', `${notch?.width ?? 0}px`)
    root.style.setProperty('--notch-height', `${notch?.height ?? 0}px`)
    root.style.setProperty('--popup-max-height', `${maxHeight}px`)
    useGeometry.setState(geometry, true)
  })
}
