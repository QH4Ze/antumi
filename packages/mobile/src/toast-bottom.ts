const GAP = 8
// A toast of two lines, which must end below the status bar.
const TOAST_ROOM = 56

type Place = {
  // Where the toast sits with the keyboard away.
  rest: number
  // How much of the window the keyboard covers, the bottom inset included; 0 while it is away or floats.
  keyboard: number
  // The height of what the page keeps right above the keyboard (its composer).
  footer?: number
  // How much of the window lies below the view the toast is placed in.
  below?: number
  window: number
  top: number
}

// How far above its view's bottom edge a toast sits: over a docked keyboard and the composer on it.
export function toastBottom({ rest, keyboard, footer = 0, below = 0, window, top }: Place): number {
  if (keyboard <= 0) return rest
  const lifted = Math.min(keyboard + footer + GAP, window - top - TOAST_ROOM) - below
  return Math.max(rest, lifted)
}
