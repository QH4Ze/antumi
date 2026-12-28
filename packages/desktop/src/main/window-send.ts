export type SendableWindow = {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, ...args: unknown[]): void
  }
}

// Safely delivers a main -> renderer message only when both the BrowserWindow and its
// WebContents are still alive, avoiding "Object has been destroyed" throws during teardown.
export function sendIfAlive(window: SendableWindow | null | undefined, channel: string, ...args: unknown[]): boolean {
  if (!window || window.isDestroyed() || window.webContents.isDestroyed()) return false
  window.webContents.send(channel, ...args)
  return true
}
