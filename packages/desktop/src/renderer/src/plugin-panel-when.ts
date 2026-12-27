import { pullRequestPageHost, type PluginInfo, type PluginPanelWhen, type TaskSource } from '@antumi/protocol'
import { pluginViewEntries } from './plugin-view-surfaces'
import { isPluginPanel, MAX_UTILITY_PANELS, pluginPanelKind, type PluginPanelKind, type UtilityPanelKind } from './utility-panel-order'

// The plugin panels Antumi shows by itself (a view's `when`, docs/PLUGINS.md): which ask to be shown,
// and what arriving at a task or conversation does to the dock.

export type AutoPanels = {
  // The task or conversation in front, null on any other page.
  visit: string | null
  // Those that asked to be shown on this visit, shown or not: each has one try, so nothing pops up later.
  tried: readonly PluginPanelKind[]
  // Those open because Antumi opened them, until the user has a hand in it.
  shown: readonly PluginPanelKind[]
  // Where the user put which panel away (putAwayKey), for as long as the window lives.
  putAway: readonly string[]
}
export const NO_AUTO_PANELS: AutoPanels = { visit: null, tried: [], shown: [], putAway: [] }

// asking: the panels whose condition holds there; null while its host's plugins are not known.
// split: it shows beside another conversation, where a panel opening by itself would take the room
// the two need.
export type Arrival = { visit: string | null; asking: readonly PluginPanelKind[] | null; split?: boolean }
// order: what is open. inspectorOpen: the one beside this page, which a panel opening would close.
export type Dock = { order: readonly UtilityPanelKind[]; maximized: UtilityPanelKind | undefined; inspectorOpen: boolean }

const putAwayKey = (visit: string, kind: PluginPanelKind) => `${visit} ${kind}`

export function panelWhenHolds(when: PluginPanelWhen | undefined, source: Pick<TaskSource, 'provider' | 'url'> | null | undefined): boolean {
  if (!when?.source || !source) return false
  const { providers, pullRequest } = when.source
  return (!providers || providers.includes(source.provider))
    && (pullRequest === undefined || pullRequest === (pullRequestPageHost(source.url) !== null))
}

export function panelsAsking(plugins: readonly PluginInfo[], source: Pick<TaskSource, 'provider' | 'url'> | null | undefined): PluginPanelKind[] {
  return pluginViewEntries(plugins, 'panel', 'en').filter(({ view }) => panelWhenHolds(view.when, source)).map(({ plugin, view }) => pluginPanelKind(plugin, view.id))
}

// The user came to another page, or the plugins changed: what to open and close, only ever closing
// what Antumi opened and only opening where there is room.
export function arrived(before: AutoPanels, { visit, asking, split = false }: Arrival, dock: Dock): { autoPanels: AutoPanels; open: PluginPanelKind[]; close: PluginPanelKind[] } {
  const moved = visit !== before.visit
  // Its host is away for a moment: everything stays as it is.
  if (!moved && asking === null) return { autoPanels: before, open: [], close: [] }
  const wanted = asking ?? []
  const shown = before.shown.filter((kind) => dock.order.includes(kind))
  // Beside another conversation, one Antumi opened goes too, asked for there or not.
  const close = split ? shown : moved ? shown.filter((kind) => !wanted.includes(kind)) : []
  const covered = split || dock.inspectorOpen || (dock.maximized !== undefined && !(isPluginPanel(dock.maximized) && close.includes(dock.maximized)))
  const room = covered ? 0 : Math.max(0, MAX_UTILITY_PANELS - dock.order.length + close.length)
  const open = wanted.filter((kind) => !dock.order.includes(kind)
    && (moved || !before.tried.includes(kind))
    && !(visit !== null && before.putAway.includes(putAwayKey(visit, kind)))).slice(0, room)
  return { autoPanels: { ...before, visit, tried: wanted, shown: [...shown.filter((kind) => !close.includes(kind)), ...open] }, open, close }
}

// The user opened or closed a panel: it is theirs now, and one closed is not shown here again.
export function toggledByUser(before: AutoPanels, kind: PluginPanelKind, open: boolean): AutoPanels {
  const { visit, putAway } = before
  const key = !open && visit !== null ? putAwayKey(visit, kind) : null
  return { ...before, shown: before.shown.filter((each) => each !== kind), putAway: key === null || putAway.includes(key) ? putAway : [...putAway, key] }
}
