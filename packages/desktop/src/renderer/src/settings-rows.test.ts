import { container, elements, FakeElement, handler } from './test-dom'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HostKey } from '../../shared/backend-location'
import { startCloseBehavior } from './close-behavior'
import { SettingsPage } from './components/SettingsPage'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { usePreferences } from './preferences'
import { tellHosts, told } from './test-hosts-told'
import { connectedWithSettings } from './test-settings-core'
import { BOX, HERE, outOfReach } from './test-two-hosts'
import { useUpdate } from './update-state'
import { useWindow } from './window-store'

// Every row of the sections that have settings of this computer beside those of the one chosen. A row
// added to one of them fails here until it is in a list. It is this computer's when what it shows and
// changes is in preferences.ts, or is kept by the app's own main process (then named by what it is in
// brackets); it is the chosen computer's when it is in host-preferences.ts or goes over the RPC.
const ROWS: Record<string, { own: Record<string, string>; chosen: string[] }> = {
  usage: {
    own: { showUsage: 'Show usage', usageDisplay: 'Percentage display', quotaAdvice: 'Quota advice and alerts' },
    chosen: ['Show service-wide reset announcements']
  },
  notifications: { own: { notifications: 'System notifications', island: 'Island at the top of the screen' }, chosen: [] },
  danmaku: {
    own: {
      'danmaku.enabled': 'Enable danmaku', 'danmaku.scope': 'Broadcast scope', 'danmaku.tone': 'Persona & tone', 'danmaku.customPrompt': 'Custom persona prompt',
      'danmaku.skin': 'Visual skin', 'danmaku.presentation': 'Display style', 'danmaku.areaPercent': 'Display area', 'danmaku.maxVisible': 'Max on screen',
      'danmaku.density': 'Density', 'danmaku.sizePreset': 'Bubble size', 'danmaku.fontSize': 'Font size', 'danmaku.opacity': 'Opacity', 'danmaku.speed': 'Speed',
      'danmaku.source': 'Content source', 'danmaku.hourlyAiLimit': 'Hourly AI request cap'
    },
    chosen: ['Commentary model', 'Danmaku token usage', 'Saved AI corpus']
  },
  webhooks: { own: {}, chosen: ['Webhook'] },
  general: {
    own: { language: 'Interface language', '[login item]': 'Launch Antumi at login', '[close behavior]': 'When closing the window', pauseBackgroundAnimations: 'Background animations' },
    chosen: ['Attachments and images', 'Automatic clearing']
  },
  conversation: {
    own: { translateTo: 'Translate to', autoTranslate: 'Auto-translate', promptEnhance: 'Enhance prompt', promptEnhanceRequirements: 'Enhancement requirements' },
    chosen: [
      'Conversation title naming', 'Automatically archive inactive conversations', 'Inactivity period', 'Worktree location', 'Clean up unused worktrees automatically',
      'Clean up after', 'All worktrees', 'Accept tasks once their PR merges', 'Model for quick tasks'
    ]
  },
  projects: { own: { projectIconStyle: 'Project icons' }, chosen: [] },
  browser: { own: { openBrowserOnTab: 'Show browser automatically when Agent opens a page' }, chosen: ['Browser', 'Always allowed sites'] },
  about: {
    own: { '[app version]': 'Desktop version', '[updates]': 'Updates', '[automatic updates]': 'Automatic background updates', '[pre-releases]': 'Include pre-releases', '[protocol built in]': 'Protocol version' },
    chosen: ['Antumi core', 'Git']
  }
}

let root: Root
let page: FakeElement

const classed = (name: string) => (element: FakeElement) => (element.getAttribute('class') ?? '').split(' ').includes(name)
const has = (element: FakeElement, name: string) => elements(element, classed(name)).length > 0
const children = (element: FakeElement) => element.childNodes.filter((child) => child instanceof FakeElement)
const markOf = (element: FakeElement) => elements(element, classed('this-computer-mark'))[0]?.textContent ?? ''

// What names each row, or a group that has no rows of the usual kind, by whether it says it is this computer's.
function rows(): { own: string[]; chosen: string[] } {
  const own: string[] = []
  const chosen: string[] = []
  const walk = (element: FakeElement, marked: boolean) => {
    if (classed('settings-row-label')(element)) { (marked ? own : chosen).push(element.textContent); return }
    const title = children(element).find(classed('settings-subsection-title'))
    const titled = title !== undefined && has(title, 'this-computer-mark')
    if (titled && !has(element, 'settings-row-label')) own.push(title.textContent.replace(markOf(title), ''))
    const heading = classed('settings-row-heading')(element) && has(element, 'this-computer-mark')
    for (const child of children(element)) walk(child, marked || titled || heading)
  }
  walk(page, false)
  return { own, chosen }
}

async function show(host: HostKey, settingsSection: string): Promise<void> {
  useWindow.setState({ settingsSection })
  await act(async () => { root.render(createElement(HostScope, { key: host, host }, createElement(SettingsPage))) })
  // The danmaku page is loaded when it opens, and a list once its core answers.
  await act(async () => { await new Promise((done) => setTimeout(done, 0)) })
}

beforeEach(async () => {
  const bridge = new Proxy({ platform: 'win32', web: undefined }, { get: (known, name) => name in known ? Reflect.get(known, name) : async () => null })
  // Said by main, not by a core: a close button that asks, and an app that updates itself.
  Reflect.set(bridge, 'getCloseBehavior', async () => ({ supported: true, behavior: 'ask' }))
  Reflect.set(window, 'antumi', bridge)
  await import('./components/DanmakuSettings')
  startCloseBehavior()
  useUpdate.setState({ state: { current: '1.0.0', status: 'none', latest: null, canInstall: true, progress: null, error: null, blockers: [], checkedAt: null, automatic: true, prerelease: false, skipped: null } })
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  usePreferences.setState((now) => ({ danmaku: { ...now.danmaku, tone: 'custom', source: 'hybrid' } }))
  for (const host of [HERE, BOX]) connectedWithSettings(host)
  tellHosts(told(HERE), told(BOX))
  const made = container()
  page = made.node
  root = createRoot(made.element)
})
afterEach(() => {
  act(() => root.unmount())
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

describe.each(Object.entries(ROWS))('%s', (section, { own, chosen }) => {
  it('marks this computer\'s rows, and no other, while another computer is chosen', async () => {
    await show(BOX, section)
    expect(rows().own.toSorted()).toEqual(Object.values(own).toSorted())
    expect(rows().chosen.toSorted()).toEqual(chosen.toSorted())
  })

  it('marks none while this computer is chosen', async () => {
    await show(HERE, section)
    expect(rows().own).toEqual([])
    expect(rows().chosen.toSorted()).toEqual([...Object.values(own).filter((label) => label !== 'Visual skin'), ...chosen].toSorted())
  })
})

it('keeps this computer\'s rows, and what was in the others, while the chosen one is out of reach', async () => {
  await show(BOX, 'projects')
  expect(page.textContent).toContain('/code/app')
  act(() => { outOfReach(BOX); tellHosts(told(HERE), told(BOX, 'interrupted')) })
  expect(page.textContent).toContain('box can’t be reached')
  expect(rows().own).toEqual(['Project icons'])
  act(() => { connectedWithSettings(BOX); tellHosts(told(HERE), told(BOX)) })
  expect(page.textContent).not.toContain('can’t be reached')
  expect(page.textContent).toContain('/code/app')
})

it('marks a search result that is a row of this computer\'s', async () => {
  await show(BOX, 'conversation')
  const search = async (query: string) => {
    const input = elements(page, (element) => element.tagName === 'INPUT')[0]
    if (!input) throw new Error('no search')
    await act(async () => { handler(input, 'onChange')({ target: { value: query } }) })
    return Object.fromEntries(elements(page, classed('settings-nav-item')).map((item) => [item.textContent.replace(markOf(item), ''), has(item, 'this-computer-mark')]))
  }
  expect(await search('auto-translate')).toEqual({ Chats: true })
  expect(await search('naming')).toMatchObject({ Chats: false })
  expect(await search('system notifications')).toEqual({ Notifications: true })
  expect(await search('ntfy')).toMatchObject({ Notifications: false, Phone: false })
  expect(await search('attachments')).toMatchObject({ General: false })
})
