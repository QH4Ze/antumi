import { t, useLocale } from './i18n'
import { Activity, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { selectTask, useCore, useSplitPanes } from './core-store'
import { BesideScope, ConfigurationScope, EachHost, FrontScope, ItemScope, OpenedScope } from './components/HostScopes'
import { useEachHost } from './host-scope'
import { conversationDraftKey, maximizedUtilityPanel, setSettingsOpen, useWindow, type DraftCarry } from './window-store'
import { InboxEntry } from './components/InboxEntry'
import { ProjectTrustDialog } from './components/ProjectTrustDialog'
import { SquadsEntry } from './components/Squads'
import { SidebarTasks } from './components/SidebarTasks'
import { ConversationList } from './components/ConversationList'
import { Sidebar } from './components/Sidebar'
import { TitleBar } from './components/TitleBar'
import { canShowPet, compactTitleBar } from './desktop-bridge'
import { COLLAPSED_NAVIGATION_WIDTH, NAMED_NAVIGATION_WIDTH } from './sidebar-width'
import { ConversationView } from './components/ConversationView'
import { ConversationDraft } from './components/ConversationDraft'
import { EnvironmentNotice } from './components/EnvironmentNotice'
import { StaleDaemonNotice } from './components/StaleDaemonNotice'
import { BackendLocationOverlay } from './components/BackendLocationOverlay'
import { StatusBar } from './components/StatusBar'
import { isPluginPanel } from './utility-panel-order'
import { RoutinesEntry } from './components/RoutinesEntry'
import { PluginPageEntries } from './components/PluginPageEntries'
import { PluginPageStack } from './components/PluginPageStack'
import { MarketEntry } from './components/MarketEntry'
import { useMenuCollapsed } from './components/SidebarNavigation'
import { BackendLocationMenu } from './components/BackendLocationMenu'
import { OverviewEntry } from './components/OverviewEntry'
import { StatsEntry, useStatsShown } from './components/StatsEntry'
import { useFirstRunSetup, useWelcoming } from './setup-controller'
import { useFeatureTour } from './feature-tour-controller'
import { usePreferences } from './preferences'
import { WindowBrand } from './components/WindowBrand'
import { ErrorToast } from './components/ErrorToast'
import { PluginCommandNotice } from './components/PluginCommandNotice'
import { useHostPreferences, type HostPreferences } from './host-preferences'
import { usePortPolling } from './port-state'
import { useUpdateFeed } from './update-state'
import { useMaintenancePolling } from './maintenance-updates'
import { ReleaseNotesDialog } from './components/ReleaseNotesDialog'
import { useBackendLocationFeed } from './backend-location-state'
import { useStaleDaemonFeed } from './stale-daemon-state'
import { AppDanmaku } from './components/AppDanmaku'
import { closesSettings, escapesMarket, modalOverlayOpen, recordingPanelShortcut, usePanelShortcuts } from './panel-shortcuts'

const AgentsView = lazy(() => import('./components/AgentProfiles').then((m) => ({ default: m.AgentsView })))
const NewTaskDialog = lazy(() => import('./components/NewTaskDialog').then((m) => ({ default: m.NewTaskDialog })))
const SettingsPage = lazy(() => import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const SourceInboxView = lazy(() => import('./components/SourceInboxView').then((m) => ({ default: m.SourceInboxView })))
const SourceLoginDialog = lazy(() => import('./components/SourceLoginDialog').then((m) => ({ default: m.SourceLoginDialog })))
const TaskDetail = lazy(() => import('./components/TaskDetail').then((m) => ({ default: m.TaskDetail })))
const TaskBoard = lazy(() => import('./components/TaskBoard').then((m) => ({ default: m.TaskBoard })))
const TaskChat = lazy(() => import('./components/TaskChat').then((m) => ({ default: m.TaskChat })))
const ConversationSplit = lazy(() => import('./components/ConversationSplit').then((m) => ({ default: m.ConversationSplit })))
const UtilityPanelDock = lazy(() => import('./components/UtilityPanelDock').then((m) => ({ default: m.UtilityPanelDock })))
const SearchPalette = lazy(() => import('./components/SearchPalette').then((m) => ({ default: m.SearchPalette })))
const WorktreeManager = lazy(() => import('./components/WorktreeManager').then((m) => ({ default: m.WorktreeManager })))
const RoutinesView = lazy(() => import('./components/RoutinesView').then((m) => ({ default: m.RoutinesView })))
const PluginMarketPage = lazy(() => import('./components/PluginMarketPage').then((m) => ({ default: m.PluginMarketPage })))
const DiscussionView = lazy(() => import('./components/DiscussionView').then((m) => ({ default: m.DiscussionView })))
const DiscussionDraft = lazy(() => import('./components/DiscussionDraft').then((m) => ({ default: m.DiscussionDraft })))
const SaveDiscussionPresetDialog = lazy(() => import('./components/SaveDiscussionPresetDialog').then((m) => ({ default: m.SaveDiscussionPresetDialog })))
const WelcomePage = lazy(() => import('./components/WelcomePage').then((m) => ({ default: m.WelcomePage })))
const StatsView = lazy(() => import('./components/StatsView').then((m) => ({ default: m.StatsView })))
const OverviewView = lazy(() => import('./components/OverviewView').then((m) => ({ default: m.OverviewView })))
const GuideView = lazy(() => import('./components/GuideView').then((m) => ({ default: m.GuideView })))
const SetupGuide = lazy(() => import('./components/SetupGuide').then((m) => ({ default: m.SetupGuide })))
const FeatureTour = lazy(() => import('./components/FeatureTour').then((m) => ({ default: m.FeatureTour })))
const TaskLaunchDialog = lazy(() => import('./components/TaskLaunchDialog').then((m) => ({ default: m.TaskLaunchDialog })))
const AppPet = lazy(() => import('./components/AppPet').then((m) => ({ default: m.AppPet })))

// Esc goes from a task's details back to the board (its chat stays, as any chat does), unless it is
// meant for what has the focus: typing, a terminal, or a menu or dialog, which close first.
function leavesTask(event: KeyboardEvent): boolean {
  const s = useWindow.getState()
  const w = useWindow.getState()
  if (event.defaultPrevented || s.section !== 'tasks' || s.selectedId === null || s.view === 'chat') return false
  if (s.settingsOpen || s.marketOpen || w.newTaskOpen || w.taskLaunchId || s.worktreesOpen || s.routinesOpen || s.overviewOpen || s.inboxOpen) return false
  const typing = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"], .xterm, [role="menu"], dialog')
  return !typing && !modalOverlayOpen()
}

// A settings link is a round trip for a form, not a request to restart it.
// Hidden activities disconnect effects (including modal dialogs and keyboard listeners).
// carry: what a draft is opened with, read only as it mounts. One that changes while settings covers
// the page asks for a new draft (the Git panel's, say), so the page is not the one to come back to.
export function WorkspacePage({ settingsOpen, draft, carry = null, children }: { settingsOpen: boolean; draft: boolean; carry?: DraftCarry | null; children: ReactNode }) {
  const [kept, setKept] = useState({ carry, covered: settingsOpen, visit: 0 })
  if (kept.carry !== carry || kept.covered !== settingsOpen) {
    setKept({ carry, covered: settingsOpen, visit: kept.covered && kept.carry !== carry ? kept.visit + 1 : kept.visit })
  }
  if (!draft) return settingsOpen ? null : children
  return <Activity key={kept.visit} mode={settingsOpen ? 'hidden' : 'visible'}>{children}</Activity>
}

const projectNames = (state: HostPreferences) => state.projectNames

// What is asked of every host for as long as it is here.
function HostUpkeep() {
  useMaintenancePolling()
  return null
}

// What is asked of the host the bars speak of.
function FrontUpkeep() {
  usePortPolling()
  useFirstRunSetup()
  return null
}

function SignIn() {
  return useCore((s) => s.login !== null) ? <Suspense fallback={null}><SourceLoginDialog /></Suspense> : null
}

function ActiveSetupGuide() {
  return usePreferences((s) => s.setup.status === 'active') ? <Suspense fallback={null}><SetupGuide /></Suspense> : null
}

function ActiveFeatureTour() {
  return useFeatureTour((s) => s.step !== null) ? <Suspense fallback={null}><FeatureTour /></Suspense> : null
}

function ActiveAppPet() {
  return usePreferences((s) => s.petMode === 'in-app' && s.petLevel !== 'off') ? <Suspense fallback={null}><AppPet /></Suspense> : null
}

export function App() {
  usePanelShortcuts()
  useLocale((state) => state.language)
  // projectName reads them outside React, as t reads the language.
  useEachHost(useHostPreferences.of, projectNames)
  useUpdateFeed()
  useBackendLocationFeed()
  useStaleDaemonFeed()
  const selectedId = useWindow((s) => s.selectedId)
  const section = useWindow((s) => s.section)
  const selectedConversationId = useWindow((s) => s.selectedConversationId)
  const splitPanes = useSplitPanes()
  const conversationDraft = useWindow((s) => s.conversationDraft)
  const conversationDraftFrom = useWindow((s) => s.conversationDraftFrom)
  const draftProfileId = useWindow((s) => s.draftProfileId)
  const draftCarry = useWindow((s) => s.conversationDraftCarry)
  const productHelpDraft = draftCarry?.productHelp === true
  const selectedDiscussionId = useWindow((s) => s.selectedDiscussionId)
  const pluginPage = useWindow((s) => s.pluginPage)
  const draftMode = useWindow((s) => s.conversationDraftMode)
  const discussionDraftFrom = useWindow((s) => s.discussionDraftFrom)
  const discussionDraftPreset = useWindow((s) => s.discussionDraftPreset)
  const saveDiscussionPresetTarget = useWindow((s) => s.saveDiscussionPresetTarget)
  const view = useWindow((s) => s.view)
  const error = useWindow((s) => s.error)
  const overviewChatOpen = useWindow((s) => s.overviewChat !== null)
  const newTaskHost = useWindow((s) => s.newTaskHost)
  const draftHost = useWindow((s) => s.conversationDraftHost)
  const newTaskOpen = useWindow((s) => s.newTaskOpen)
  const taskLaunchId = useWindow((s) => s.taskLaunchId)
  const settingsOpen = useWindow((s) => s.settingsOpen)
  const gitPanelOpen = useWindow((s) => s.gitPanelOpen)
  const worktreesOpen = useWindow((s) => s.worktreesOpen)
  const routinesOpen = useWindow((s) => s.routinesOpen)
  const overviewOpen = useWindow((s) => s.overviewOpen)
  const statsShown = useStatsShown()
  const guideOpen = useWindow((s) => s.guideOpen)
  const inboxOpen = useWindow((s) => s.inboxOpen)
  const terminalPanelOpen = useWindow((s) => s.terminalPanelOpen)
  const browserPanelOpen = useWindow((s) => s.browserPanelOpen)
  const portsPanelOpen = useWindow((s) => s.portsPanelOpen)
  const filesPanelOpen = useWindow((s) => s.filesPanelOpen)
  const devicesPanelOpen = useWindow((s) => s.devicesPanelOpen)
  const search = useWindow((s) => s.search)
  const utilityPanelOrder = useWindow((s) => s.utilityPanelOrder)
  const marketOpen = useWindow((s) => s.marketOpen)
  const marketMenuWide = useWindow((s) => s.marketMenuWide)
  // The market given the whole window: no sidebar, title bar or status bar.
  const focused = useWindow((s) => s.marketOpen && s.marketFocused && !s.settingsOpen)
  const menuCollapsed = useMenuCollapsed()
  const welcoming = useWelcoming()
  const maximizedUtility = useWindow(maximizedUtilityPanel)
  const editingDraft = !marketOpen && !overviewOpen && !inboxOpen && !worktreesOpen &&
    (routinesOpen || (section === 'conversations' && !selectedConversationId && conversationDraft))

  // With the menu collapsed to icons, the title bar, the icons and the status bar frame the pages,
  // which sit on a card below the title bar.
  const framed = !welcoming && menuCollapsed && !settingsOpen && !focused && !maximizedUtility
  useEffect(() => { compactTitleBar(framed) }, [framed])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || recordingPanelShortcut()) return
      if (event.key === 'Escape' && closesSettings(event)) {
        // The page under it may bring back its dialog at once, which this key would then cancel.
        event.preventDefault()
        setSettingsOpen(false)
      } else if (event.key === 'Escape' && escapesMarket(event)) {
        event.preventDefault()
      } else if (event.key === 'Escape' && leavesTask(event)) {
        selectTask(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Files dragged anywhere but a drop target are swallowed here rather than opened by the window.
  useEffect(() => {
    const swallow = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) {
        event.preventDefault()
      }
    }
    window.addEventListener('dragover', swallow)
    window.addEventListener('drop', swallow)
    return () => {
      window.removeEventListener('dragover', swallow)
      window.removeEventListener('drop', swallow)
    }
  }, [])

  return (
    <div className="app" data-framed={framed || undefined} data-focused={focused || undefined} style={{ '--sidebar-navigation-width': `${!menuCollapsed ? 0 : marketOpen && marketMenuWide ? NAMED_NAVIGATION_WIDTH : COLLAPSED_NAVIGATION_WIDTH}px` }}>
      {welcoming ? <FrontScope><Suspense fallback={null}><WelcomePage /></Suspense></FrontScope> : <main className="workspace" data-utility-maximized={maximizedUtility}>
        {settingsOpen && <ConfigurationScope><Suspense fallback={null}><SettingsPage /></Suspense></ConfigurationScope>}
        {!settingsOpen && (
            <Sidebar>
              {!menuCollapsed && <>
                <BackendLocationMenu />
                <OverviewEntry />
                <InboxEntry />
                <PluginPageEntries afterInbox />
                <RoutinesEntry />
                <StatsEntry />
                <PluginPageEntries />
                <SquadsEntry />
              </>}
              <EachHost><EnvironmentNotice /></EachHost>
              <StaleDaemonNotice />
              {!menuCollapsed && <SidebarTasks />}
              <ConversationList />
              {!menuCollapsed && <MarketEntry />}
            </Sidebar>
        )}
        <WorkspacePage settingsOpen={settingsOpen} draft={editingDraft} carry={draftCarry}>
          <Suspense fallback={null}>
            {marketOpen ? (
              <ConfigurationScope><PluginMarketPage /></ConfigurationScope>
            ) : overviewOpen ? (
              guideOpen ? <FrontScope><GuideView /></FrontScope> : statsShown ? <StatsView /> : <OverviewView />
            ) : inboxOpen ? (
              <SourceInboxView />
            ) : worktreesOpen ? (
              <ConfigurationScope><WorktreeManager /></ConfigurationScope>
            ) : routinesOpen ? (
              <RoutinesView />
            ) : section === 'squads' ? (
              <ConfigurationScope><AgentsView /></ConfigurationScope>
            ) : section === 'plugin' ? (
              // Drawn by PluginPageStack below, which keeps it loaded across these switches.
              pluginPage ? null :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAConversation')}</div></section>
            ) : section === 'discussions' ? (
              selectedDiscussionId ? <ItemScope id={selectedDiscussionId}><DiscussionView key={selectedDiscussionId} id={selectedDiscussionId} /></ItemScope> :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAGroupChat')}</div></section>
            ) : section === 'conversations' ? (
              splitPanes && selectedConversationId ? <BesideScope id={selectedConversationId}><ConversationSplit panes={splitPanes} active={selectedConversationId} /></BesideScope> :
              selectedConversationId ? <ItemScope id={selectedConversationId}><ConversationView key={selectedConversationId} id={selectedConversationId} /></ItemScope> :
                conversationDraft && draftMode === 'group' ? (
                  <OpenedScope host={draftHost}><DiscussionDraft
                    key={discussionDraftFrom ? `from:${discussionDraftFrom.discussion.id}` : discussionDraftPreset ? `preset:${discussionDraftPreset.key}` : 'blank'}
                    from={discussionDraftFrom?.discussion ?? null}
                    preset={discussionDraftPreset?.preset ?? null}
                  /></OpenedScope>
                ) :
                conversationDraft ? <OpenedScope host={draftHost}><ConversationDraft key={productHelpDraft ? 'antumi-help' : conversationDraftKey(draftProfileId, conversationDraftFrom)} /></OpenedScope> :
                <section className="detail-empty"><div className="detail-empty-body">{t('App.chooseOrCreateAConversation')}</div></section>
            ) : selectedId && view === 'chat' ? (
              <ItemScope id={selectedId}><TaskChat key={selectedId} taskId={selectedId} /></ItemScope>
            ) : selectedId ? (
              <ItemScope id={selectedId}><TaskDetail key={selectedId} taskId={selectedId} /></ItemScope>
            ) : (
              <TaskBoard />
            )}
          </Suspense>
        </WorkspacePage>
        <PluginPageStack open={!settingsOpen && !marketOpen && !overviewOpen && !inboxOpen && !worktreesOpen && !routinesOpen && section === 'plugin' ? pluginPage : null} />
        {(portsPanelOpen || browserPanelOpen || terminalPanelOpen || filesPanelOpen || gitPanelOpen || devicesPanelOpen || utilityPanelOrder.some(isPluginPanel)) && (
          <FrontScope><Suspense fallback={null}><UtilityPanelDock
            open={{ browser: browserPanelOpen, terminal: terminalPanelOpen, ports: portsPanelOpen, files: filesPanelOpen, git: gitPanelOpen, devices: devicesPanelOpen }}
            maximized={maximizedUtility}
            order={utilityPanelOrder}
          /></Suspense></FrontScope>
        )}
      </main>}
      <EachHost><HostUpkeep /></EachHost>
      <FrontScope><FrontUpkeep />{!welcoming && <ActiveSetupGuide />}</FrontScope>
      <FrontScope><ReleaseNotesDialog /></FrontScope>
      {/* After the workspace: where drag regions overlap, the later one wins, and the sidebar and
          pane headers under it are drag regions. */}
      {framed && <FrontScope><TitleBar /></FrontScope>}
      {!welcoming && !settingsOpen && !focused && !maximizedUtility && <WindowBrand />}
      {!welcoming && !focused && <FrontScope><StatusBar panelsInTitleBar={framed} /></FrontScope>}
      {search && <FrontScope><Suspense fallback={null}><SearchPalette initial={search} /></Suspense></FrontScope>}
      {newTaskOpen && <OpenedScope host={newTaskHost}><Suspense fallback={null}><NewTaskDialog /></Suspense></OpenedScope>}
      {taskLaunchId && <ItemScope id={taskLaunchId}><Suspense fallback={null}><TaskLaunchDialog key={taskLaunchId} taskId={taskLaunchId} /></Suspense></ItemScope>}
      {saveDiscussionPresetTarget && <ItemScope id={saveDiscussionPresetTarget.id}><Suspense fallback={null}><SaveDiscussionPresetDialog key={saveDiscussionPresetTarget.id} discussion={saveDiscussionPresetTarget} /></Suspense></ItemScope>}
      <EachHost><SignIn /><ProjectTrustDialog /></EachHost>
      {error && !overviewChatOpen && !newTaskOpen && !taskLaunchId && !saveDiscussionPresetTarget && <ErrorToast message={error} />}
      <PluginCommandNotice />
      <BackendLocationOverlay />
      <FrontScope><ActiveFeatureTour /></FrontScope>
      {canShowPet() && !welcoming && <ActiveAppPet />}
      <AppDanmaku />
    </div>
  )
}
