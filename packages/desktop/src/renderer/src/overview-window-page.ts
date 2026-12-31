import type { BesideChat, OverviewExit } from '../../shared/overview-window'
import { openedAgentProfile } from './agent-profile-editor-state'
import { keepUnseenHere, replaceUnseen } from './core-store'
import { onOverviewUnseen, sendOverviewEvent } from './desktop-bridge'
import { useFileTabs, fileScopeKey } from './file-tabs'
import { configurationHost } from './front-host'
import { coreOf, followCores, hostKeys, hostOf } from './hosts'
import { BESIDE, sendExitsTo } from './overview-leave'
import { openOverview, useWindow, type WindowState } from './window-store'

const onOverview = (w: WindowState) => w.overviewOpen && w.overviewView === 'now' && !w.settingsOpen && !w.marketOpen && !w.guideOpen

// Where a page this window has none of was to be opened, as told to the window that has it.
export function exitOf(w: WindowState): OverviewExit | null {
  if (w.settingsOpen) return { to: 'settings', host: configurationHost(), section: w.settingsSection }
  if (w.routinesOpen) return { to: w.routinesTab, host: w.routinesHost ?? configurationHost() }
  if (w.section === 'conversations') return w.selectedConversationId ? { to: 'chat', id: w.selectedConversationId } : null
  if (w.section === 'discussions') return w.selectedDiscussionId ? { to: 'discussion', id: w.selectedDiscussionId } : null
  if (w.section === 'squads') {
    const host = configurationHost()
    const agent = w.agentProfilesTab === 'profiles' ? openedAgentProfile(host) : null
    return agent === 'new' ? { to: 'newAgent', host } : agent ? { to: 'agent', host, ...agent } : { to: 'squad', id: w.selectedSquadId }
  }
  if (w.section !== 'tasks' || !w.selectedId) return null
  const chat = w.taskMemberConversationId ?? (w.view === 'chat' ? coreOf(hostOf(w.selectedId)).getState().tasks[w.selectedId]?.conversationId : null)
  return chat ? { to: 'chat', id: chat } : { to: 'task', id: w.selectedId }
}

function besideOf(w: WindowState, id: string): BesideChat | undefined {
  if (w.conversationInspectorOpen) return { kind: 'inspector', tab: w.conversationInspectorTab, call: w.agentCallFocus }
  if (w.inspectorOpen) return { kind: 'inspector', tab: w.taskInspectorTab, call: w.agentCallFocus }
  if (w.terminalPanelOpen) return { kind: 'terminal', id: w.activeTerminalId }
  if (w.browserPanelOpen) return { kind: 'browser' }
  if (w.gitPanelOpen) return { kind: 'git' }
  if (!w.filesPanelOpen) return undefined
  const host = hostOf(id)
  const conversation = coreOf(host).getState().conversations[id]
  if (!host || !conversation) return undefined
  const scope = { conversationId: id, roots: conversation.projectPaths.length ? conversation.projectPaths : [conversation.workspacePath] }
  const open = useFileTabs.of(host).getState()[fileScopeKey(scope)]
  const tab = open?.tabs.find((each) => each.file.path === open.active)
  return tab && { kind: 'open-file', path: tab.file.path, line: tab.line }
}

// The chat and the pages behind it lead to many others, and open panels beside themselves. None of it
// is here: once what was clicked has said all of where it goes, the main window is sent there, and this
// one is the overview again.
function followPagesOut(): () => void {
  let queued = false
  let chat: string | null = null
  return useWindow.subscribe((next, previous) => {
    if (next.overviewChat) chat = next.overviewChat.id
    if (queued || (onOverview(next) && !BESIDE.some((panel) => next[panel]))) return
    const from = previous.overviewChat?.id ?? chat
    queued = true
    queueMicrotask(() => {
      const w = useWindow.getState()
      const page = onOverview(w) ? null : exitOf(w)
      const id = page ? page.to === 'chat' ? page.id : null : onOverview(w) ? from : null
      const beside = id === null ? undefined : besideOf(w, id)
      openOverview()
      useWindow.setState({ overviewChat: null, inspectorOpen: false, conversationInspectorOpen: false, filesPanelOpen: false, terminalPanelOpen: false, browserPanelOpen: false, gitPanelOpen: false })
      queued = false
      const exit = id === null ? page : { to: 'chat' as const, id, ...(beside ? { beside } : {}) }
      if (exit) sendOverviewEvent({ type: 'leave', exit })
    })
  })
}

const unseenIds = () => hostKeys().flatMap((host) => Object.keys(coreOf(host).getState().unseen))

// What is unread is the main window's to say, and what is looked at here is told to it. With no main
// window this one keeps count itself, and hands on what it counted once there is one again.
function followUnseen(): () => void {
  let told: readonly string[] | null = null
  let applying = false
  const apply = () => {
    if (!told) return
    applying = true
    replaceUnseen(told)
    applying = false
  }
  const offTold = onOverviewUnseen((unseen) => {
    const own = told === null ? unseenIds().filter((id) => !unseen?.includes(id)) : []
    told = unseen
    keepUnseenHere(unseen === null)
    if (unseen && own.length > 0) sendOverviewEvent({ type: 'unread', ids: own })
    apply()
  })
  const offCores = followCores((_host, next, previous) => {
    if (applying || !told) return
    if (next.unseen !== previous.unseen) {
      const read = Object.keys(previous.unseen).filter((id) => !next.unseen[id])
      if (read.length > 0) {
        told = told.filter((id) => !read.includes(id))
        sendOverviewEvent({ type: 'read', ids: read })
      }
    }
    // One told of before its host had listed it.
    if (next.conversations !== previous.conversations && told.some((id) => next.conversations[id] && !next.unseen[id])) apply()
  }, apply)
  return () => { offTold(); offCores() }
}

export function startOverviewWindowPage(): () => void {
  document.documentElement.dataset.window = 'overview'
  sendExitsTo((exit) => sendOverviewEvent({ type: 'leave', exit }))
  const stops = [
    followPagesOut(),
    followUnseen(),
    useWindow.subscribe((next, previous) => {
      const id = next.overviewChat?.id ?? null
      if (id !== (previous.overviewChat?.id ?? null)) sendOverviewEvent({ type: 'viewing', id })
    })
  ]
  // A page loaded anew has nothing open.
  sendOverviewEvent({ type: 'viewing', id: null })
  return () => {
    sendExitsTo(null)
    stops.forEach((stop) => stop())
  }
}
