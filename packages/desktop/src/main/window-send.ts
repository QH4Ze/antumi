export type SendableWindow = {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, ...args: unknown[]): void
  }
}

// Says whether it was sent. A closing window's contents go before the window does, and sending to
// either once gone throws. The window is asked first: a destroyed one throws on `webContents` itself.
export function sendIfAlive(window: SendableWindow | null | undefined, channel: string, ...args: unknown[]): boolean {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false
  window.webContents.send(channel, ...args)
  return true
}
