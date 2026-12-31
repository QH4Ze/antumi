import { z } from 'zod'
import { ShortcutAction } from '../../shared/keyboard-shortcuts'
import { FilesSnapshot, PanelWindowsMessage, panelKindFromHash, type PanelCommand, type PanelDelivery, type PanelKind } from '../../shared/panel-window'
import { dockScope, dockTabs, focusBrowserTab, openFileInBrowser, useBrowserDetour, useBrowserTabs } from './browser-state'
import { addQuote } from './chat-quotes'
import { focusPanelWindow, onPanelShortcut, onPanelWindows, openPanelWindow, panelHostReady, panelReceipt, sendPanelCommand } from './desktop-bridge'
import { exportFileTabs, importFileTabs } from './file-tabs'
import { runForwardedShortcut } from './panel-shortcuts'
import { openConversationDraft } from './core-store'
import { hiddenUtilityPanel, showError, showTerminal, shownUtilityPanel, useWindow, type WindowState } from './window-store'
import { panelContext } from './panel-window-context'
import { insertBrowserContext } from './browser-context'
import { t } from './i18n'
import { frontHost } from './front-host'
import { coreOf, followCores, hostInFront, hostKeys, hostOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

function isOpen(state: WindowState, kind: PanelKind): boolean {
  if (kind === 'browser') return state.browserPanelOpen
  if (kind === 'files') return state.filesPanelOpen
  if (kind === 'git') return state.gitPanelOpen
  return state.terminalPanelOpen
}

function selectionContext(state: WindowState): PanelCommand {
  return { type: 'context', ...panelContext(state), host: frontHost() }
}

function filesSnapshot(host: HostKey): z.infer<typeof FilesSnapshot> {
  return FilesSnapshot.parse({ ...exportFileTabs(host), filesFolders: useWindow.getState().filesFolders })
}

function commandsFor(host: HostKey, kind: PanelKind): PanelCommand[] {
  const state = useWindow.getState()
  const commands: PanelCommand[] = [selectionContext(state)]
  if (kind === 'git') commands.push({ type: 'show-git', location: state.gitLocation && { project: state.gitLocation.project, workspace: state.gitLocation.workspace }, host: state.gitLocation?.host ?? host })
  if (kind === 'files') commands.push({ type: 'files-state', snapshot: filesSnapshot(host), host })
  if (kind === 'terminal') commands.push({ type: 'select-terminal', id: state.activeTerminalId, host })
  if (kind === 'browser') {
    const tabId = dockTabs(useBrowserTabs.of(host).getState(), dockScope(state, coreOf(host).getState(), useBrowserDetour.of(host).getState().detour)).selectedId
    if (tabId) commands.push({ type: 'focus-tab', tabId, host })
  }
  return commands
}

// Moves a docked panel into a window. Asking again brings that window forward.
export async function detachPanel(host: HostKey, kind: PanelKind): Promise<void> {
  if (useWindow.getState().panelWindows.includes(kind)) {
    focusPanelWindow(kind)
    return
  }
  const commands = commandsFor(host, kind)
  useWindow.setState((state) => ({
    ...hiddenUtilityPanel(state, kind),
    panelWindows: state.panelWindows.includes(kind) ? state.panelWindows : [...state.panelWindows, kind],
    panelWindowHosts: { ...state.panelWindowHosts, [kind]: host }
  }))
  try {
    if (await openPanelWindow(kind, commands)) return
    throw new Error(t('PanelWindow.openFailed'))
  } catch (error) {
    useWindow.setState((state) => ({ panelWindows: state.panelWindows.filter((each) => each !== kind), ...shownUtilityPanel(state, kind) }))
    showError(error instanceof Error ? error.message : String(error))
  }
}

function applyPanelWindows(message: PanelWindowsMessage): void {
  useWindow.setState((state) => {
    let next: WindowState = { ...state, panelWindows: message.open }
    for (const kind of message.open) {
      if (isOpen(next, kind)) next = { ...next, ...hiddenUtilityPanel(next, kind) }
    }
    return next
  })
}

function applyDelivery(action: PanelDelivery['action']): boolean {
  if (action.type === 'quote') return addQuote(action.conversationId, null, action.text, action.note) !== null
  if (action.type === 'browser-context') return insertBrowserContext(frontHost(), action.tab, action.text, action.images, action)
  if (action.type === 'open-page') {
    void openFileInBrowser(action.host ?? hostOf(action.conversationId) ?? frontHost(), action.path, action.conversationId)
    return true
  }
  const { handoff, kind, docked } = action
  const told = handoff.host && hostKeys().includes(handoff.host) ? handoff.host : null
  const host = told ?? hostOf(handoff.terminalId) ?? hostInFront({ ...useWindow.getState(), ...handoff.context }) ?? frontHost()
  if (handoff.files) importFileTabs(host, handoff.files)
  useWindow.setState((state) => {
    const next = {
      ...state,
      ...(docked ? handoff.context : {}),
      ...(kind === 'git' && handoff.gitLocation !== undefined ? { gitLocation: handoff.gitLocation && { ...handoff.gitLocation, host } } : {}),
      ...(handoff.files ? { filesFolders: handoff.files.filesFolders && { ...handoff.files.filesFolders, host } } : {}),
      ...(kind === 'terminal' ? { activeTerminalId: handoff.terminalId } : {})
    }
    return docked && !state.panelWindows.includes(kind) ? { ...next, ...shownUtilityPanel(next, kind) } : next
  })
  if (handoff.browserTabId) focusBrowserTab(host, handoff.browserTabId)
  if (kind === 'git' && docked && handoff.gitNavigation) {
    const navigation = handoff.gitNavigation
    if (navigation.type === 'terminal') showTerminal(navigation.id)
    else {
      openConversationDraft(host, [navigation.project])
      useWindow.setState({ conversationDraftCarry: { text: navigation.text, projects: [navigation.project], agent: null, model: null } })
    }
  }
  return true
}

// What is for a conversation waits until its host is there. One no host lists yet may be on a host still
// to connect; once none is on its way it is refused.
function reached(action: Exclude<PanelDelivery['action'], { type: 'handoff' }>): boolean {
  const host = action.type === 'quote' ? hostOf(action.conversationId) : action.type === 'open-page' ? action.host ?? frontHost() : frontHost()
  if (host) return coreOf(host).getState().connection === 'connected'
  return hostKeys().every((key) => coreOf(key).getState().attentionSummaryMode !== null)
}

const Forwarded = z.object({ action: ShortcutAction, addressFocused: z.boolean() })

// The main window's half: which panels are out, and the selection those windows follow.
export function startPanelWindowHost(): () => void {
  if (panelKindFromHash(location.hash)) return () => {}
  const pending = new Map<number, PanelDelivery>()
  const received = new Map<number, boolean>()
  let draining = false
  const drain = () => {
    if (draining) return
    draining = true
    try {
      for (const [id, delivery] of pending) {
        if (delivery.action.type !== 'handoff' && !reached(delivery.action)) continue
        pending.delete(id)
        let accepted = false
        try { accepted = applyDelivery(delivery.action) } catch (error) { showError(error instanceof Error ? error.message : String(error)) }
        received.set(id, accepted)
        panelReceipt(id, accepted)
      }
    } finally { draining = false }
  }
  const offWindows = onPanelWindows((raw) => {
    const parsed = PanelWindowsMessage.safeParse(raw)
    if (!parsed.success) return
    applyPanelWindows(parsed.data)
    for (const delivery of parsed.data.deliveries) {
      const accepted = received.get(delivery.id)
      if (accepted !== undefined) panelReceipt(delivery.id, accepted)
      else pending.set(delivery.id, delivery)
    }
    drain()
  })
  const offShortcuts = onPanelShortcut((raw) => {
    const parsed = Forwarded.safeParse(raw)
    if (parsed.success) runForwardedShortcut(frontHost(), parsed.data.action, parsed.data.addressFocused)
  })
  let last = ''
  // What arrived before core was there waits for it.
  const offCore = followCores(drain, drain)
  const offWindow = useWindow.subscribe((state) => {
    const watching = state.panelWindows
    if (watching.length === 0) return
    const command = selectionContext(state)
    const key = JSON.stringify(command)
    if (key === last) return
    last = key
    for (const kind of watching) sendPanelCommand(kind, command)
  })
  panelHostReady()
  return () => { offWindows(); offShortcuts(); offCore(); offWindow() }
}
