import { shownPanes, splitPanesOf } from './conversation-split'
import { coreOf, followCores, hostOf } from './hosts'
import { panelsAsking } from './plugin-panel-when'
import { panelTarget, PLUGIN_VIEWS_FEATURE } from './plugin-view-surfaces'
import { usePreferences } from './preferences'
import { arrivePluginPanels, useWindow } from './window-store'
import type { PluginInfo } from '@antumi/protocol'

type Seen = { visit: string | null; plugins: readonly PluginInfo[] | null; split: boolean }

function inFront(): Seen & { arrive: () => void } {
  const w = useWindow.getState()
  // These lie over what is selected, and the user is looking at them.
  const covered = w.settingsOpen || w.marketOpen || w.overviewOpen || w.inboxOpen || w.worktreesOpen || w.routinesOpen
  const id = covered ? null : w.section === 'tasks' ? w.selectedId : w.section === 'conversations' ? w.selectedConversationId : null
  const host = hostOf(id)
  const { tasks, conversations, rpc, plugins: listed } = coreOf(host).getState()
  const target = id === null ? null : panelTarget({ section: w.section, selectedId: w.selectedId, selectedConversationId: w.selectedConversationId, tasks, conversations })
  const plugins = target && rpc?.features.includes(PLUGIN_VIEWS_FEATURE) ? listed : null
  const visit = target && `${target.kind}:${target.id}`
  const split = target?.kind === 'conversation' && shownPanes(splitPanesOf(usePreferences.getState().splitPanes), target.id) !== null
  return {
    visit, plugins, split,
    arrive: () => {
      const source = target && (target.kind === 'task' ? tasks : conversations)[target.id]?.source
      arrivePluginPanels(host, { visit, asking: target === null ? [] : plugins && panelsAsking(plugins, source), split })
    }
  }
}

// Shows and puts away the panels plugins ask to have shown by themselves, as the user goes from one
// task or conversation to another and as the plugin list changes: nothing is worked out in between.
export function startPluginPanels(): () => void {
  let seen: Seen = { visit: null, plugins: null, split: false }
  const look = () => {
    const { visit, plugins, split, arrive } = inFront()
    if (visit === seen.visit && plugins === seen.plugins && split === seen.split) return
    // Before the dock changes, which is told here again.
    seen = { visit, plugins, split }
    arrive()
  }
  look()
  const offWindow = useWindow.subscribe(look)
  // Where two conversations are put side by side, or apart again.
  const offPreferences = usePreferences.subscribe((next, previous) => { if (next.splitPanes !== previous.splitPanes) look() })
  const offCores = followCores((_host, next, previous) => {
    if (next.plugins !== previous.plugins || next.rpc !== previous.rpc || next.tasks !== previous.tasks || next.conversations !== previous.conversations) look()
  }, look)
  return () => { offWindow(); offPreferences(); offCores() }
}
