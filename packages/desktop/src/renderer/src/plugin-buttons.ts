import type { PluginDisplayIcon, PluginInfo } from '@antumi/protocol'
import { menuGroups, type PluginCommandGroup } from './plugin-command-run'

// How many places Antumi's own controls spare in each, the menu of the rest among them. Fixed, so
// installing one more plugin never moves or squeezes what is already there.
const SLOTS = { titlebar: 3, composer: 2, composerHeader: 2, composerActions: 2 } as const
export type PluginButtonPlace = keyof typeof SLOTS
// The places inside the input's own toolbar, which a narrow chat empties into the + menu.
const TOOLBAR_PLACES = ['composer', 'composerActions'] as const satisfies readonly PluginButtonPlace[]
export type PluginButton = { pluginId: string; plugin: string; command: string; title: string; icon: PluginDisplayIcon | null; draft?: true }

function shownGroups(plugins: readonly PluginInfo[] | null, place: PluginButtonPlace, supported: boolean, hidden: readonly string[], draftOnly: boolean): PluginCommandGroup[] {
  const groups = menuGroups(plugins, place, supported).filter((group) => !hidden.includes(group.pluginId))
  return draftOnly ? groups.map((group) => ({ ...group, items: group.items.filter((item) => item.draft) })).filter((group) => group.items.length > 0) : groups
}

// The buttons plugins put in a place: the ones that fit, and every one of them for the menu beside.
// draftOnly: a new conversation's composer, with nothing to act on yet but what is written in it.
// Each plugin's first comes before anyone's second, so a plugin listing many hides no other.
export function pluginButtons(plugins: readonly PluginInfo[] | null, place: PluginButtonPlace, supported: boolean, hidden: readonly string[], draftOnly = false): { inline: PluginButton[]; groups: PluginCommandGroup[]; more: boolean } {
  const groups = shownGroups(plugins, place, supported, hidden, draftOnly)
  const icons = new Map(plugins?.map((plugin) => [plugin.id, plugin.icon ?? null]))
  const inTurn = groups
    .flatMap((group) => group.items.map((item, turn) => ({ turn, button: { pluginId: group.pluginId, plugin: group.plugin, command: item.id, title: item.title, icon: item.icon ?? icons.get(group.pluginId) ?? null, ...(item.draft ? { draft: item.draft } : {}) } })))
    .sort((a, b) => a.turn - b.turn)
    .map(({ button }) => button)
  const more = inTurn.length > SLOTS[place]
  return { inline: inTurn.slice(0, more ? SLOTS[place] - 1 : SLOTS[place]), groups, more }
}

// What the + menu lists for the toolbar's buttons: a command put in both places, once.
export function toolbarGroups(plugins: readonly PluginInfo[] | null, supported: boolean, hidden: readonly string[], draftOnly = false): PluginCommandGroup[] {
  const merged = new Map<string, PluginCommandGroup>()
  for (const group of TOOLBAR_PLACES.flatMap((place) => shownGroups(plugins, place, supported, hidden, draftOnly))) {
    const items = merged.get(group.pluginId)?.items ?? []
    merged.set(group.pluginId, { ...group, items: [...items, ...group.items.filter((item) => !items.some((each) => each.id === item.id))] })
  }
  return [...merged.values()]
}

export const hasPluginButtons = (plugin: PluginInfo): boolean => Object.entries(plugin.menus ?? {}).some(([place, ids]) => place in SLOTS && ids.length > 0)
