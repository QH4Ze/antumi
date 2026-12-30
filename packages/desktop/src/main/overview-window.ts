interface PageWindow {
  isDestroyed(): boolean
  isMinimized(): boolean
  isFocused(): boolean
  restore(): void
  show(): void
  focus(): void
  close(): void
  once(event: 'closed', listener: () => void): void
  webContents: {
    isDestroyed(): boolean
    send(channel: string, payload?: unknown): void
    on(event: 'did-finish-load' | 'render-process-gone', listener: () => void): void
  }
}

// The overview in a window of its own, one at most. Its renderer is a client of core like any
// window's; main only holds the window and passes on what the two renderers tell each other.
// While it is open, the main window says so where its overview was.
export class OverviewWindow {
  private window: PageWindow | null = null
  private loaded = false
  // The chats with a reply not looked at, as the main window has them; null while there is none.
  private unseen: string[] | null = null

  // gone: its page is no more, closed or crashed, and has nothing open. changed: there is a window
  // now, or none any more.
  constructor(private readonly create: () => PageWindow, private readonly gone: () => void, private readonly changed: (open: boolean) => void = () => {}) {}

  isOpen(): boolean {
    return this.window !== null && !this.window.isDestroyed()
  }

  close(): void {
    if (this.isOpen()) this.window?.close()
  }

  open(): void {
    const existing = this.window
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
      return
    }
    const window = this.create()
    this.window = window
    this.loaded = false
    // Told again on every load: a page loaded anew knows nothing.
    window.webContents.on('did-finish-load', () => {
      this.loaded = true
      this.tell()
    })
    window.webContents.on('render-process-gone', () => {
      this.loaded = false
      this.gone()
    })
    window.once('closed', () => {
      if (this.window === window) this.window = null
      this.gone()
      if (!this.window) this.changed(false)
    })
    this.changed(true)
  }

  owns(contents: unknown): boolean {
    return this.window !== null && !this.window.isDestroyed() && this.window.webContents === contents
  }

  isFocused(): boolean {
    return this.window !== null && !this.window.isDestroyed() && this.window.isFocused()
  }

  setUnseen(unseen: string[] | null): void {
    this.unseen = unseen
    this.tell()
  }

  private tell(): void {
    const window = this.window
    if (!this.loaded || !window || window.isDestroyed() || window.webContents.isDestroyed()) return
    window.webContents.send('antumi:overview-unseen', this.unseen)
  }
}
