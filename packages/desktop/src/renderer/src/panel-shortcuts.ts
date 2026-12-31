import { useEffect } from 'react'
import type { RpcConnection } from '@antumi/protocol'
import type { PanelShortcutAction } from '../../shared/panel-shortcuts'
import { ShortcutAction, SHORTCUTS, type ShortcutInput } from '../../shared/keyboard-shortcuts'
import { closePanelWindow, focusPanelWindow, forwardPanelShortcut, onBrowserShortcut, sendPanelCommand, syncPanelShortcuts } from './desktop-bridge'
import { panelKindFromHash, type PanelKind } from '../../shared/panel-window'
import { focusSplitPane, toggleSplit, toggleTerminalPanel } from './core-store'
import { closeMarket, openSearch, setMarketFocused, setSettingsOpen, toggleBrowserPanel, toggleFilesPanel, toggleGitPanel, useWindow } from './window-store'
import { toggleSidebar } from './components/WindowBrand'
import { toggleHelper } from './helper-conversations'
import { usePreferences } from './preferences'
import { canUseVoiceBridge } from './voice/voice-bridge'
import { isShortcut, recordingShortcut, SHORTCUT_PLATFORM, useShortcutLabel } from './keyboard-shortcuts'
import { frontHost } from './front-host'
import { startNewTask } from './new-task-start'
import { coreOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

export { SHORTCUT_PLATFORM } from './keyboard-shortcuts'

export function usePanelShortcut(action: PanelShortcutAction): string {
  return useShortcutLabel(action)
}

export function recordingPanelShortcut(): boolean {
  return recordingShortcut()
}

// A key for something this client does not have is left to the page, and is not offered in 设置.
export function canUseShortcut(action: ShortcutAction, rpc: Pick<RpcConnection, 'features'> | null): boolean {
  if (action === 'toggle-browser') return rpc?.features.includes('browser') ?? true
  if (action === 'toggle-voice-input') return canUseVoiceBridge()
  return true
}

// As ⌘L does in a browser: the panel opens on its address bar, and closes only from there.
function addressBarFocused(): boolean {
  return document.activeElement instanceof HTMLInputElement && document.activeElement.classList.contains('browser-url')
}

function browserKey(addressFocused?: boolean): void {
  if (useWindow.getState().panelWindows.includes('browser')) {
    if (addressFocused) closePanelWindow('browser')
    else {
      focusPanelWindow('browser')
      sendPanelCommand('browser', { type: 'focus-address' })
    }
    return
  }
  const address = document.querySelector<HTMLInputElement>('.browser-url')
  const open = useWindow.getState().browserPanelOpen
  const focused = addressFocused ?? addressBarFocused()
  if (open && (!address || address.disabled || focused)) { toggleBrowserPanel(); return }
  if (!open) toggleBrowserPanel()
  // The bar shows once the panel has its tabs, which may take a moment: look for it a few times,
  // by timer rather than by frame, which a window in the background never draws.
  const focus = (tries: number) => {
    const bar = document.querySelector<HTMLInputElement>('.browser-url')
    if (bar) bar.focus()
    else if (tries > 0) setTimeout(() => focus(tries - 1), 50)
  }
  setTimeout(() => focus(20), 0)
}

function runAppShortcut(host: HostKey, action: ShortcutAction, addressFocused?: boolean): boolean {
  const state = coreOf(host).getState()
  const view = useWindow.getState()
  if (action === 'open-settings') { setSettingsOpen(!view.settingsOpen); return true }
  if (view.settingsOpen) return false
  if (action === 'toggle-sidebar') { toggleSidebar(); return true }
  if (action === 'toggle-files') toggleFilesPanel()
  else if (action === 'toggle-terminal') void toggleTerminalPanel(host)
  else if (action === 'toggle-browser') {
    if (!canUseShortcut(action, state.rpc)) return false
    browserKey(addressFocused)
  }
  else if (action === 'toggle-git') { if (state.rpc?.features.includes('git-projects')) toggleGitPanel(); else return false }
  else if (action === 'new-task') startNewTask()
  else if (action === 'search') openSearch()
  else if (action === 'focus-left' || action === 'focus-right') return focusSplitPane(action === 'focus-left' ? 0 : 1)
  else if (action === 'toggle-split' && view.section === 'conversations') toggleSplit()
  else if (action === 'toggle-helper') return toggleHelper()
  else return false
  return true
}

export function runForwardedShortcut(host: HostKey, action: ShortcutAction, addressFocused: boolean): void {
  runAppShortcut(host, action, addressFocused)
}

// Modal dialogs and menus take the keys: non-modal floating boxes (selection quote, usage card) do not.
export const MODAL_OVERLAY_SELECTOR = 'dialog[open], [role="dialog"]:not([data-non-modal]), [role="menu"]'

export function modalOverlayOpen(): boolean {
  return typeof document !== 'undefined' && [...document.querySelectorAll(MODAL_OVERLAY_SELECTOR)].some((element) => element.getClientRects().length > 0)
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset'])

function isEditableField(target: Element): boolean {
  if (target.closest('textarea, select, [contenteditable="true"]')) return true
  const input = target.closest('input')
  if (!input) return false
  return !NON_TEXT_INPUTS.has(input.getAttribute('type')?.toLowerCase() ?? '')
}

// Esc closes settings only when no modal, menu or focused text field inside it takes Esc first.
export function closesSettings(event: Pick<KeyboardEvent, 'defaultPrevented' | 'target'>): boolean {
  const s = useWindow.getState()
  const w = useWindow.getState()
  if (event.defaultPrevented || !s.settingsOpen || w.newTaskOpen) return false
  return !escapeTaken(event.target)
}

function escapeTaken(target: EventTarget | null): boolean {
  const blocked = typeof Element !== 'undefined' && target instanceof Element
    && (isEditableField(target) || target.closest(MODAL_OVERLAY_SELECTOR) !== null)
  return blocked || modalOverlayOpen()
}

// Esc in the market first gives the window back, then leaves it for what is under it. A search with
// nothing in it has no use for the key.
export function escapesMarket(event: Pick<KeyboardEvent, 'defaultPrevented' | 'target'>): boolean {
  const w = useWindow.getState()
  if (event.defaultPrevented || !w.marketOpen || w.settingsOpen || w.newTaskOpen || w.taskLaunchId || w.search) return false
  const emptySearch = typeof HTMLInputElement !== 'undefined' && event.target instanceof HTMLInputElement && event.target.type === 'search' && event.target.value === ''
  if (emptySearch ? modalOverlayOpen() : escapeTaken(event.target)) return false
  if (w.marketFocused) setMarketFocused(false)
  else closeMarket()
  return true
}

// A visible reply selection owns ⌘L / Ctrl+L to quote the passage rather than opening the browser.
export function replyQuoteOwns(input: ShortcutInput): boolean {
  const mac = SHORTCUT_PLATFORM === 'darwin'
  const chord = input.key.toLowerCase() === 'l'
    && (mac ? input.metaKey && !input.ctrlKey : input.ctrlKey && !input.metaKey)
    && !input.altKey && !input.shiftKey
  if (!chord || typeof document === 'undefined') return false
  return [...document.querySelectorAll('[data-quote-chord]')].some((element) => element.getClientRects().length > 0)
}

// A chord pressed where the window cannot hear it, inside a plugin page's frame: the app shortcut it
// matches runs as if pressed here. False when it matches none.
export function runShortcutChord(host: HostKey, input: ShortcutInput): boolean {
  if (recordingShortcut() || modalOverlayOpen() || replyQuoteOwns(input)) return false
  const action = ShortcutAction.options.find((candidate) => SHORTCUTS[candidate].scope === 'app' && isShortcut(candidate, input))
  if (!action) return false
  const panel = panelKindFromHash(location.hash)
  if (!panel) return runAppShortcut(host, action)
  runPanelWindowShortcut(panel, action)
  return true
}

// Most of the app is in the main window, which a panel's own window hands the action to.
function runPanelWindowShortcut(kind: PanelKind, action: ShortcutAction): void {
  if (kind === 'files' && action === 'search') openSearch('files')
  else forwardPanelShortcut({ action, addressFocused: addressBarFocused() })
}

export function usePanelWindowShortcuts(kind: PanelKind): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (recordingShortcut()) return
      if (modalOverlayOpen()) return
      const action = ShortcutAction.options.find((candidate) => SHORTCUTS[candidate].scope === 'app' && isShortcut(candidate, event))
      if (!action || event.repeat) return
      const terminal = event.target instanceof Element && event.target.closest('.xterm') !== null
      if (terminal && event.ctrlKey && !event.metaKey && !event.shiftKey && /^[a-z]$/i.test(event.key)) return
      event.preventDefault()
      event.stopPropagation()
      runPanelWindowShortcut(kind, action)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [kind])
}

export function usePanelShortcuts(): void {
  const settings = usePreferences((state) => state.panelShortcuts)
  useEffect(() => { syncPanelShortcuts(settings) }, [settings])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (recordingShortcut()) return
      if (modalOverlayOpen() || replyQuoteOwns(event)) return
      const action = ShortcutAction.options.find((candidate) => SHORTCUTS[candidate].scope === 'app' && isShortcut(candidate, event))
      if (!action) return
      const terminal = event.target instanceof Element && event.target.closest('.xterm') !== null
      if (terminal && event.ctrlKey && !event.metaKey && !event.shiftKey && /^[a-z]$/i.test(event.key)) return
      if (!event.repeat && !runAppShortcut(frontHost(), action)) return
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  useEffect(() => onBrowserShortcut((kind) => {
    if (!recordingShortcut()) runAppShortcut(frontHost(), kind === 'settings' ? 'open-settings' : kind)
  }), [])
}
