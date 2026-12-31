import { StrictMode, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist-mono/wght.css'
import './styles.css'
import { startAppearance } from './appearance'
import { startBackgroundRest } from './background-rest'
import { startCodeFont } from './code-font'
import { startCloseBehavior } from './close-behavior'
import { followDesktopPet } from './desktop-pet-window-state'
import { followRequestPopup } from './request-popup-window-state'
import { startHostConnection } from './core-store'
import { useWindow } from './window-store'
import { startDesktopPetHost } from './desktop-pet-host'
import { startPanelWindowHost } from './panel-window-host'
import { startPluginPanels } from './plugin-panel-arrivals'
import { thisPanelKind } from './panel-window-kind'
import { startPanelWindowPage } from './panel-window-page'
import { inOverviewWindow } from './overview-window-kind'
import { startOverviewWindowHost } from './overview-window-host'
import { startOverviewWindowPage } from './overview-window-page'
import { followChatDeliveries } from './chat-deliveries'
import { followComposerDrafts } from './composer-drafts'
import { followInitialMessages } from './initial-messages'
import { CloseConfirmDialog } from './components/CloseConfirmDialog'
import { AddPullRequestDialog } from './components/AddPullRequestDialog'
import { AddConnectorDialog } from './components/AddConnectorDialog'
import { ConfirmDialog } from './components/ConfirmDialog'
import { ContactAuthorDialog } from './components/ContactAuthor'
import { WindowErrorBoundary } from './components/WindowErrorBoundary'
import { ServerFolderDialog } from './components/ServerFolderDialog'
import { applyTitleBar, onConversationLinked } from './desktop-bridge'
import { openLinkedConversation } from './linked-conversation'
import { startInboxSeen } from './inbox-news'
import { closeAllOf } from './host-leaving'
import { startHostLinks } from './host-links'
import { onHostLeaving } from './hosts'
import { startNotifications, startWindowNotifications } from './notifications'
import { startDisabledAgentsMirror } from './installed-agents'
import { startUnattendedWidenedNotice } from './unattended-widened'
import { startHostFilters } from './host-filter'
import { startProjectKeys } from './project-keys'
import { startProjectColorsMirror } from './project-colors'
import { followHostPreferences } from './host-preferences'
import { followNewWorkHost } from './new-work-host'
import { followPreferences } from './preferences'
import { followDismissedPetFailures } from './pet-dismissed-failures'
import { startUnsavedEditRetries } from './unsaved-edits'
import { startUiLanguage } from './language'
import { languageReady } from './i18n'
import { HostsKnown } from './components/HostScopes'
import { startWindowHosts } from './window-host'
import { startWebFiles } from './web-files'
import { startWorktreeUpdates } from './worktree-store'

// The card of waiting requests (main's request-popup.ts) is this page too, with only what it needs:
// the main window alone tells the user things, counts on the dock and keeps worktrees current.
const popup = location.hash === '#request-popup'
const desktopPet = location.hash === '#desktop-pet'
const panelKind = thisPanelKind()
const overviewWindow = inOverviewWindow()
// The pet's playground (components/PetPlayground.tsx): the stage with a stand-in for the app, no core.
const settingsPreview = import.meta.env.DEV && ['#pet-settings', '#settings'].includes(location.hash)
const playground = location.hash === '#pet-playground' || settingsPreview
if (settingsPreview) useWindow.setState({ settingsOpen: true, settingsSection: location.hash === '#pet-settings' ? 'pet' : 'appearance' })
if (window.antumi?.platform) document.documentElement.dataset.platform = window.antumi.platform

// The main window and the overview's own both hold chats: what is typed and sent in one is known to
// the other.
function followSentElsewhere(): void {
  followChatDeliveries()
  followInitialMessages()
  followComposerDrafts()
}

startUiLanguage()
followPreferences()
followHostPreferences()
followNewWorkHost()
followDismissedPetFailures()

onHostLeaving(closeAllOf)
startHostLinks()
startHostFilters()

// Everything that is of a host starts once that host is up: at once on this machine, and on a server
// when the connection to it is, before which there is nothing to show of it.
//
// Outside React so StrictMode's double-mount can't start two loops.
if (playground) {
  const connects = new URLSearchParams(location.search).has('port')
  void startWindowHosts((host) => connects ? startHostConnection(host, 'requests') : () => {})
  startAppearance()
  startBackgroundRest()
  startCodeFont()
} else if (desktopPet) {
  document.documentElement.dataset.window = 'desktop-pet'
  const stopDesktopPet = followDesktopPet()
  window.addEventListener('beforeunload', stopDesktopPet, { once: true })
  void startWindowHosts((host) => startHostConnection(host, 'pet'))
  startAppearance()
  startCodeFont()
} else if (popup) {
  document.documentElement.dataset.window = 'request-popup'
  followRequestPopup()
  void startWindowHosts((host) => startHostConnection(host, 'requests'))
  startAppearance()
  startCodeFont()
} else if (panelKind) {
  startPanelWindowPage(startWindowHosts((host) => startHostConnection(host)))
  startAppearance()
  startBackgroundRest()
  startCodeFont()
} else if (overviewWindow) {
  window.addEventListener('beforeunload', startOverviewWindowPage(), { once: true })
  followSentElsewhere()
  startProjectKeys()
  void startWindowHosts((host) => startHostConnection(host))
  startAppearance()
  startBackgroundRest()
  startCodeFont()
} else {
  startAppearance()
  startBackgroundRest()
  startCodeFont()
  applyTitleBar()
  startCloseBehavior()
  // What speaks for every host at once, told by each as it comes and goes.
  startWindowNotifications()
  onConversationLinked(openLinkedConversation)
  startProjectKeys()
  startPanelWindowHost()
  startOverviewWindowHost()
  followSentElsewhere()
  startPluginPanels()
  window.addEventListener('beforeunload', startDesktopPetHost(), { once: true })
  void startWindowHosts((host) => {
    const stops = [
      startHostConnection(host),
      startUnsavedEditRetries(host),
      startWorktreeUpdates(host),
      startWebFiles(host),
      startNotifications(host),
      startInboxSeen(host),
      startDisabledAgentsMirror(host),
      startUnattendedWidenedNotice(host),
      startProjectColorsMirror(host)
    ]
    return () => stops.forEach((stop) => stop())
  })
}

// Load only the window mode requested by location.hash so secondary windows and the main window
// never parse each other's bundles.
async function loadWindowView(): Promise<ComponentType> {
  if (desktopPet) return (await import('./components/DesktopPetWindow')).DesktopPetWindow
  if (settingsPreview) {
    const { SettingsPage } = await import('./components/SettingsPage')
    return () => <div className="app"><SettingsPage /></div>
  }
  if (playground) return (await import('./components/PetPlayground')).PetPlayground
  if (popup) return (await import('./components/RequestPopup')).RequestPopup
  if (panelKind) {
    const { PanelWindow } = await import('./components/PanelWindow')
    return () => <PanelWindow kind={panelKind} />
  }
  if (overviewWindow) return (await import('./components/OverviewOwnWindow')).OverviewOwnWindow
  return (await import('./App')).App
}

const root = document.getElementById('root')
if (!root) {
  throw new Error('missing #root')
}
const windowViewReady = loadWindowView()
// A language that is not bundled arrives as its own chunk: render once it is in, never in another.
void Promise.all([languageReady(), windowViewReady]).then(([, View]) => createRoot(root).render(
  <StrictMode>
    <WindowErrorBoundary>
      <HostsKnown>
        {desktopPet
          ? <View />
          : (
            <>
              <View />
              <AddPullRequestDialog />
              <AddConnectorDialog />
              <ConfirmDialog />
              <CloseConfirmDialog />
              <ServerFolderDialog />
            </>
          )}
      </HostsKnown>
    </WindowErrorBoundary>
    {!desktopPet && <ContactAuthorDialog />}
  </StrictMode>
))
