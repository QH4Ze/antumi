import { afterEach, beforeEach, expect, it } from 'vitest'
import { PluginInfo } from '@antumi/protocol'
import { receivePlugins, selectConversation, selectTask } from './core-store'
import { coreOf, hostKeys, removeHost } from './hosts'
import { startPluginPanels } from './plugin-panel-arrivals'
import { BOX, byId, chat, connected, fakeCore, HERE, outOfReach, task, uuid } from './test-two-hosts'
import { pluginPanelKind } from './utility-panel-order'
import { usePreferences } from './preferences'
import { setConversationInspectorOpen, setSettingsOpen, toggleGitPanel, togglePluginPanel, togglePortsPanel, useWindow } from './window-store'

const REVIEW = pluginPanelKind('a.one', 'review')
const plugin = () => PluginInfo.parse({
  id: 'a.one', version: '1.0.0', enabled: true, problem: null, sources: [], versions: ['1.0.0'], origin: { kind: 'bundled' },
  views: [{ id: 'review', slot: 'panel', title: 'Review', render: 'declarative', when: { source: { providers: ['github'], pullRequest: true } } }]
})
const from = (page: string) => ({ source: { provider: 'github', instance: 'default', name: 'GitHub', key: 'o/r#7', url: `https://github.com/o/r/${page}/7` } })
const order = () => useWindow.getState().utilityPanelOrder
const rpc = () => fakeCore({}, ['plugin-views']).rpc

let stop = () => {}
beforeEach(() => {
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState({ splitPanes: [] })
  connected(HERE, { rpc: rpc(), plugins: [plugin()], conversations: byId(chat(1, 'PR', from('pull')), chat(2, 'Issue', from('issues')), chat(3, 'Other PR', from('pull'))), tasks: byId(task(4, 'PR task', from('pull'))) })
  connected(BOX, { rpc: rpc(), plugins: [plugin()], conversations: byId(chat(5, 'PR there', from('pull'))) })
  stop = startPluginPanels()
})
afterEach(() => {
  stop()
  for (const host of hostKeys()) removeHost(host)
})

it('shows the panel beside a pull request and puts it away beside anything else', () => {
  selectConversation(uuid(1))
  expect(order()).toEqual([REVIEW])
  selectConversation(uuid(3))
  expect(order()).toEqual([REVIEW])
  selectConversation(uuid(2))
  expect(order()).toEqual([])
  selectTask(uuid(4))
  expect(order()).toEqual([REVIEW])
  selectTask(null)
  expect(order()).toEqual([])
})

it('leaves two conversations shown side by side their room', () => {
  usePreferences.setState({ splitPanes: [uuid(1), uuid(3)] })
  selectConversation(uuid(1))
  expect(order()).toEqual([])
  selectConversation(uuid(3))
  expect(order()).toEqual([])
  // One already shown is put away as a second conversation comes beside the one in front.
  usePreferences.setState({ splitPanes: [] })
  selectConversation(uuid(2))
  selectConversation(uuid(1))
  expect(order()).toEqual([REVIEW])
  usePreferences.setState({ splitPanes: [uuid(1), uuid(3)] })
  expect(order()).toEqual([])
  // A panel the user opened by hand there stays.
  togglePluginPanel(HERE, 'a.one', 'review')
  expect(order()).toEqual([REVIEW])
  selectConversation(uuid(3))
  expect(order()).toEqual([REVIEW])
})

it('does not show it again where the user closed it, nor close one they opened', () => {
  selectConversation(uuid(1))
  togglePluginPanel(HERE, 'a.one', 'review')
  selectConversation(uuid(2))
  selectConversation(uuid(1))
  expect(order()).toEqual([])
  togglePluginPanel(HERE, 'a.one', 'review')
  selectConversation(uuid(2))
  expect(order()).toEqual([REVIEW])
})

it('never takes the place of what the user has open', () => {
  selectConversation(uuid(2))
  togglePortsPanel()
  toggleGitPanel()
  selectConversation(uuid(1))
  expect(order()).toEqual(['ports', 'git'])
  toggleGitPanel()
  receivePlugins(HERE, [plugin()])
  expect(order()).toEqual(['ports'])
  selectConversation(uuid(3))
  expect(order()).toEqual(['ports', REVIEW])
  selectConversation(uuid(2))
  setConversationInspectorOpen(true)
  selectConversation(uuid(1))
  expect(order()).toEqual([])
  expect(useWindow.getState().conversationInspectorOpen).toBe(true)
})

it('comes back after settings, which put the whole dock away', () => {
  selectConversation(uuid(1))
  setSettingsOpen(true)
  expect(order()).toEqual([])
  setSettingsOpen(false)
  expect(order()).toEqual([REVIEW])
})

it('follows the plugin list, and waits while its host is away', () => {
  receivePlugins(HERE, [])
  selectConversation(uuid(1))
  expect(order()).toEqual([])
  receivePlugins(HERE, [plugin()])
  expect(order()).toEqual([REVIEW])
  outOfReach(HERE)
  expect(order()).toEqual([REVIEW])
  coreOf(HERE).setState({ rpc: rpc() })
  expect(order()).toEqual([REVIEW])
  receivePlugins(HERE, [])
  expect(order()).toEqual([])
})

it('goes over to the other computer with the user', () => {
  selectConversation(uuid(1))
  selectConversation(uuid(5))
  expect(order()).toEqual([REVIEW])
  receivePlugins(HERE, [])
  expect(order()).toEqual([REVIEW])
  togglePluginPanel(BOX, 'a.one', 'review')
  expect(order()).toEqual([])
})

it('works nothing out while neither the page nor the plugins change', () => {
  selectConversation(uuid(1))
  const { autoPanels } = useWindow.getState()
  coreOf(HERE).setState((s) => ({ conversations: { ...s.conversations, [uuid(1)]: chat(1, 'Renamed', from('pull')) } }))
  togglePortsPanel()
  expect(useWindow.getState().autoPanels).toBe(autoPanels)
})
