import { ALL_TABS, focusBrowserConversation, focusBrowserTab, useBrowserTabs } from './browser-state'
import { dockPanelWindow, hidePanelWindow, onPanelCommand, onPanelRequestClose, sendPanelQuote } from './desktop-bridge'
import { exportFileTabs, fileScopeKey, importFileTabs, revealedFolder, updateFileTabs } from './file-tabs'
import { showResolvedFile } from './file-actions'
import { showFilesPanel } from './core-store'
import { useWindow } from './window-store'
import { FilesSnapshot, PanelCommand, panelKindFromHash, type PanelHandoff, type PanelKind } from '../../shared/panel-window'
import { panelContext } from './panel-window-context'
import { frontHost } from './front-host'
import { hostOf } from './hosts'
import type { HostKey } from '../../shared/backend-location'

export function thisPanelKind(): PanelKind | null {
  return panelKindFromHash(location.hash)
}

function filesSnapshot(host: HostKey): PanelHandoff['files'] {
  return FilesSnapshot.parse({ ...exportFileTabs(host), filesFolders: useWindow.getState().filesFolders })
}

function handoff(host: HostKey): PanelHandoff {
  const kind = thisPanelKind()
  const location = useWindow.getState().gitLocation
  return {
    host: (kind === 'git' ? location?.host : null) ?? host,
    context: panelContext(useWindow.getState()),
    ...(kind === 'git' ? { gitLocation: location && { project: location.project, workspace: location.workspace } } : {}),
    files: kind === 'files' ? filesSnapshot(host) : null,
    terminalId: kind === 'terminal' ? useWindow.getState().activeTerminalId : null,
    browserTabId: kind === 'browser' ? useBrowserTabs.of(host).getState()[ALL_TABS]?.selectedId ?? null : null
  }
}

// The panel window asking to sit in the dock again, with the tabs and selection it holds.
export function dockThisPanel(host: HostKey): void {
  const kind = thisPanelKind()
  if (!kind) return
  dockPanelWindow({ docked: kind, ...handoff(host) })
}

// Git actions that need the workspace bring their destination back with the panel.
export function dockGitWithNavigation(host: HostKey, gitNavigation: NonNullable<PanelHandoff['gitNavigation']>): void {
  dockPanelWindow({ docked: 'git', ...handoff(host), gitNavigation })
}

export function hideThisPanel(host: HostKey): void {
  hidePanelWindow(handoff(host))
}

function focusAddress(): void {
  const focus = (tries: number) => {
    const bar = document.querySelector<HTMLInputElement>('.browser-url')
    if (bar) bar.focus()
    else if (tries > 0) setTimeout(() => focus(tries - 1), 50)
  }
  focus(20)
}

// Whose files, tabs or repository main's window speaks of.
function hostTold(command: PanelCommand): HostKey {
  if (command.type !== 'focus-address' && command.host) return command.host
  const conversation = 'scope' in command ? command.scope?.conversationId : command.type === 'focus-conversation' ? command.conversationId : command.type === 'select-terminal' ? command.id : null
  return hostOf(conversation) ?? frontHost()
}

function apply(host: HostKey, command: PanelCommand): void {
  if (command.type === 'context') {
    useWindow.setState({
      lastHost: host,
      section: command.section,
      selectedConversationId: command.selectedConversationId,
      selectedId: command.selectedId,
      selectedDiscussionId: command.selectedDiscussionId,
      settingsOpen: command.settingsOpen,
      marketOpen: command.marketOpen,
      overviewOpen: command.overviewOpen,
      inboxOpen: command.inboxOpen,
      worktreesOpen: command.worktreesOpen,
      routinesOpen: command.routinesOpen
    })
    return
  }
  if (command.type === 'show-git') {
    useWindow.setState({ gitLocation: command.location && { ...command.location, host } })
    return
  }
  if (command.type === 'focus-address') {
    focusAddress()
    return
  }
  if (command.type === 'focus-conversation') {
    focusBrowserConversation(host, command.conversationId)
    return
  }
  if (command.type === 'focus-tab') {
    focusBrowserTab(host, command.tabId, ALL_TABS)
    return
  }
  if (command.type === 'select-terminal') {
    useWindow.setState({ activeTerminalId: command.id })
    return
  }
  if (command.type === 'show-files') {
    showFilesPanel(host, command.scope)
    return
  }
  if (command.type === 'open-file') {
    showResolvedFile(host, command.scope, command.file, command.line)
    return
  }
  if (command.type === 'reveal-folder') {
    updateFileTabs(host, fileScopeKey(command.scope), (state) => revealedFolder({ ...state, tree: true }, command.scope.roots, command.folder))
    showFilesPanel(host, command.scope)
    return
  }
  importFileTabs(host, command.snapshot)
  useWindow.setState({ filesFolders: command.snapshot.filesFolders && { ...command.snapshot.filesFolders, host } })
}

// Commands from the main window. Registered before the first paint, so the opening snapshot is not
// missed, and followed once it is known which host the panel is of.
export function startPanelWindowPage(known: Promise<void>): void {
  if (!thisPanelKind()) return
  document.documentElement.dataset.window = 'panel'
  onPanelCommand((raw) => {
    const parsed = PanelCommand.safeParse(raw)
    if (parsed.success) void known.then(() => apply(hostTold(parsed.data), parsed.data))
  })
  onPanelRequestClose(() => void known.then(() => hideThisPanel(frontHost())))
}

export function quoteFromPanel(conversationId: string, text: string, note?: string): Promise<boolean> {
  return sendPanelQuote({ conversationId, text, ...(note === undefined ? {} : { note }) })
}
