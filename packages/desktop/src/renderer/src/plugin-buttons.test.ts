import { describe, expect, it } from 'vitest'
import type { PluginInfo } from '@antumi/protocol'
import { hasPluginButtons, pluginButtons, toolbarGroups } from './plugin-buttons'

const icon = { path: 'M4 4h12' }
const plugin = (id: string, commands: string[], patch: Partial<PluginInfo> = {}): PluginInfo => ({
  id, name: id.toUpperCase(), version: '1.0.0', enabled: true, sources: [], pages: [], versions: ['1.0.0'], origin: { kind: 'local', path: '/x' }, problem: null,
  commands: commands.map((command) => ({ id: command, title: command })), menus: { titlebar: commands, composer: commands }, ...patch
})
const inline = (...args: Parameters<typeof pluginButtons>) => pluginButtons(...args).inline.map((button) => `${button.pluginId}/${button.command}`)

describe('plugin buttons', () => {
  it('shows all that fit, with no menu beside them', () => {
    expect(inline([plugin('a', ['one', 'two']), plugin('b', ['one'])], 'titlebar', true, [])).toEqual(['a/one', 'b/one', 'a/two'])
    expect(pluginButtons([plugin('a', ['one', 'two'])], 'composer', true, []).more).toBe(false)
  })

  it('gives the last place to the menu of them all, and every plugin a turn before a second', () => {
    const plugins = [plugin('a', ['one', 'two', 'three', 'four']), plugin('b', ['one']), plugin('c', ['one'])]
    const title = pluginButtons(plugins, 'titlebar', true, [])
    expect([title.inline.map((button) => button.pluginId), title.more]).toEqual([['a', 'b'], true])
    expect(title.groups.map((group) => [group.pluginId, group.items.length])).toEqual([['a', 4], ['b', 1], ['c', 1]])
    expect(inline(plugins, 'composer', true, [])).toEqual(['a/one'])
  })

  it('leaves out plugins that are off or broken, those the user put away, and an older core', () => {
    const plugins = [plugin('a', ['one']), plugin('off', ['one'], { enabled: false }), plugin('broken', ['one'], { problem: 'x' }), plugin('b', ['one'])]
    expect(inline(plugins, 'titlebar', true, ['a'])).toEqual(['b/one'])
    expect(inline(plugins, 'titlebar', false, [])).toEqual([])
    expect(inline(null, 'titlebar', true, [])).toEqual([])
  })

  it('shows the command\'s icon, else the plugin\'s, else none of its own', () => {
    const own = plugin('a', [], { icon: { path: 'M1 1h1' }, commands: [{ id: 'one', title: 'One', icon }, { id: 'two', title: 'Two' }], menus: { titlebar: ['one', 'two'] } })
    expect(pluginButtons([own, plugin('b', ['one'])], 'titlebar', true, []).inline.map((button) => button.icon)).toEqual([icon, null, { path: 'M1 1h1' }])
  })

  it('knows which plugins have any to hide', () => {
    expect(hasPluginButtons(plugin('a', ['one']))).toBe(true)
    expect(hasPluginButtons(plugin('a', ['one'], { menus: { composerHeader: ['one'] } }))).toBe(true)
    expect(hasPluginButtons(plugin('a', ['one'], { menus: { composerActions: ['one'] } }))).toBe(true)
    expect(hasPluginButtons(plugin('a', ['one'], { menus: { task: ['one'], composerActions: [] } }))).toBe(false)
  })

  it('keeps each place round the composer to the commands put there', () => {
    const one = plugin('a', ['one', 'two', 'three'], { menus: { composer: ['one'], composerHeader: ['two'], composerActions: ['three'] } })
    expect([inline([one], 'composer', true, []), inline([one], 'composerHeader', true, []), inline([one], 'composerActions', true, [])]).toEqual([['a/one'], ['a/two'], ['a/three']])
  })

  it('offers a new conversation only what reads its draft', () => {
    const own = plugin('a', [], { commands: [{ id: 'one', title: 'One' }, { id: 'two', title: 'Two', draft: true }], menus: { composer: ['one'], composerActions: ['one', 'two'] } })
    expect(pluginButtons([own], 'composerActions', true, [], true).inline.map((button) => [button.command, button.draft])).toEqual([['two', true]])
    expect(pluginButtons([own], 'composer', true, [], true).inline).toEqual([])
    expect(toolbarGroups([own], true, [], true).map((group) => group.items.map((item) => item.id))).toEqual([['two']])
  })

  it('lists both ends of the toolbar in the + menu, a command in both once', () => {
    const plugins = [
      plugin('a', ['one', 'two', 'three'], { menus: { composer: ['one', 'two'], composerActions: ['two', 'three'], composerHeader: ['one'] } }),
      plugin('b', ['one'], { menus: { composerActions: ['one'] } }), plugin('c', ['one'], { menus: { composerHeader: ['one'] } })
    ]
    const listed = (hidden: string[]) => toolbarGroups(plugins, true, hidden).map((group) => [group.pluginId, group.items.map((item) => item.id)])
    expect(listed([])).toEqual([['a', ['one', 'two', 'three']], ['b', ['one']]])
    expect(listed(['a'])).toEqual([['b', ['one']]])
    expect(toolbarGroups(plugins, false, [])).toEqual([])
  })
})
