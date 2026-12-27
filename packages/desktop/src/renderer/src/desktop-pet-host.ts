import { canShowDesktopPet, onDesktopPetAction, onDesktopPetMiniChanged, onDesktopPetPositionSaved, pickFolder, syncDesktopPet, tellDesktopPetAttention, tellDesktopPetViewing } from './desktop-bridge'
import { openConversationDraft, openConversationTarget, selectTask, visibleConversationIds } from './core-store'
import { setSettingsOpen, useWindow } from './window-store'
import { setPreference, usePreferences } from './preferences'
import { unseenConversations } from './attention'
import type { PetWindowConfig } from '../../shared/desktop-pet'
import { hostForNew, hostWithProject } from './front-host'
import { coreOf, followCores, hostKeys } from './hosts'

export function startDesktopPetHost(): () => void {
  if (!canShowDesktopPet()) return () => {}
  let stopped = false
  let sent = ''
  let attentionKey: string | null = null
  let viewingKey: string | null = null
  const sync = () => {
    const p = usePreferences.getState()
    const config: PetWindowConfig = { mode: p.petMode, size: p.petSize, rememberPosition: p.petRememberPosition,
      savedPosition: p.petSavedPosition, edgeSnap: p.petEdgeSnap, miniEdge: p.petMiniEdge }
    const key = JSON.stringify(config)
    if (key === sent) return
    sent = key
    syncDesktopPet(config)
  }
  const attention = () => {
    if (usePreferences.getState().petMode !== 'desktop') { attentionKey = null; return }
    const unseen = hostKeys().flatMap((host) => unseenConversations(coreOf(host).getState()))
    const key = unseen.join('\n')
    if (key === attentionKey) return
    attentionKey = key
    tellDesktopPetAttention(unseen)
  }
  const viewing = () => {
    if (usePreferences.getState().petMode !== 'desktop') { viewingKey = null; return }
    const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function' ? document.hasFocus() : false
    const ids = focused ? [...new Set(hostKeys().flatMap((host) => [...visibleConversationIds(useWindow.getState(), coreOf(host).getState())]))] : []
    const key = ids.join('\n')
    if (key === viewingKey) return
    viewingKey = key
    tellDesktopPetViewing(ids)
  }
  sync()
  attention()
  viewing()
  const hasWindowEvents = typeof window !== 'undefined' && typeof window.addEventListener === 'function'
  if (hasWindowEvents) {
    window.addEventListener('focus', viewing)
    window.addEventListener('blur', viewing)
  }
  const unsubscribes = [
    () => {
      if (hasWindowEvents) {
        window.removeEventListener('focus', viewing)
        window.removeEventListener('blur', viewing)
      }
    },
    usePreferences.subscribe((next, prev) => {
      sync()
      if (next.petMode !== prev.petMode) { attention(); viewing() }
      else if (next.splitPanes !== prev.splitPanes) viewing()
    }),
    followCores((_host, next, prev) => {
      if (next.conversations !== prev.conversations || next.tasks !== prev.tasks || next.unseen !== prev.unseen || next.squadRuns !== prev.squadRuns) attention()
      if (next.tasks !== prev.tasks || next.conversations !== prev.conversations) viewing()
    }, () => { attention(); viewing() }),
    useWindow.subscribe((next, prev) => {
      if (
        next.section !== prev.section ||
        next.selectedConversationId !== prev.selectedConversationId ||
        next.selectedId !== prev.selectedId ||
        next.view !== prev.view ||
        next.taskMemberConversationId !== prev.taskMemberConversationId ||
        next.settingsOpen !== prev.settingsOpen ||
        next.marketOpen !== prev.marketOpen ||
        next.worktreesOpen !== prev.worktreesOpen ||
        next.routinesOpen !== prev.routinesOpen ||
        next.overviewOpen !== prev.overviewOpen ||
        next.inboxOpen !== prev.inboxOpen ||
        next.conversationDraft !== prev.conversationDraft
      ) viewing()
    }),
    onDesktopPetPositionSaved((position) => {
      if (usePreferences.getState().petRememberPosition) setPreference('petSavedPosition', position)
    }),
    onDesktopPetMiniChanged((edge) => setPreference('petMiniEdge', edge)),
    onDesktopPetAction((action) => {
      if (action.kind === 'open-target') {
        if (action.target.kind === 'task') selectTask(action.target.id)
        else openConversationTarget(action.target.id)
      } else if (action.kind === 'new-conversation') openConversationDraft(action.projectPath ? hostWithProject(action.projectPath) : hostForNew(), action.projectPath ? [action.projectPath] : undefined)
      else if (action.kind === 'pick-project-new-conversation') {
        const host = hostForNew()
        void pickFolder(host).then((picked) => { if (!stopped && picked) openConversationDraft(host, [picked]) }).catch(() => {})
      } else if (action.kind === 'open-settings') setSettingsOpen(true, action.section)
    })
  ]
  return () => { stopped = true; unsubscribes.forEach((unsubscribe) => unsubscribe()) }
}
