import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { SettingsPage } from './components/SettingsPage'
import { openHostSettings } from './front-host'
import { HostScope } from './host-scope'
import { hostKeys, removeHost } from './hosts'
import { setLocale } from './i18n'
import { tellHosts, told } from './test-hosts-told'
import { connectedWithSettings } from './test-settings-core'
import { BOX, connected, fakeCore, HERE, outOfReach } from './test-two-hosts'
import { renderToStaticMarkup } from './test-host'
import { useWindow } from './window-store'

vi.hoisted(() => {
  const matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  // As the desktop app gives them: a pet, a microphone, notifications, places to connect to.
  const bridge = new Proxy({ platform: 'darwin', web: undefined }, { get: (known, name) => name in known ? Reflect.get(known, name) : async () => null })
  vi.stubGlobal('window', { antumi: bridge, matchMedia, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('matchMedia', matchMedia)
  vi.stubGlobal('navigator', { userAgent: 'Mac', platform: 'MacIntel' })
})
vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})

const THIRD: typeof HERE = 'ssh:third.example.com'

const draw = (host = HERE) => renderToStaticMarkup(createElement(HostScope, { host }, createElement(SettingsPage)))
const navigation = (page: string) => page.split('<main')[0] ?? ''
const main = (page: string) => page.split('<main')[1] ?? ''
const titles = (part: string) => [...part.matchAll(/class="settings-nav-item"[^>]*><svg.*?<\/svg>([^<]*)/gs)].map((match) => match[1]?.replace('&amp;', '&'))

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  connected(HERE, { rpc: fakeCore({}, ['webhook-notices', 'attachment-sweep']).rpc })
  connected(BOX, { rpc: fakeCore({}, ['webhook-notices', 'agent-accounts']).rpc })
  tellHosts(told(HERE), told(BOX))
})
afterEach(() => {
  tellHosts()
  for (const host of hostKeys()) removeHost(host)
})

// Every section there is, by whose its values are. A new one fails here until it is in a list: it is
// this computer's where nothing of it is read from a core or kept by one, and mixed where only some of
// its rows are, each of which is then in settings-rows.test.ts.
const COMPUTER = ['Appearance', 'Pet', 'Keyboard shortcuts', 'Runtime location', 'Voice', 'Support & feedback']
const HOST = [
  'External agents', 'Accounts', 'Model providers', 'Run & permissions', 'Plugins', 'Task sources', 'Knowledge base',
  'Phone', 'Web access', 'Skills', 'MCP', 'Transfer settings', 'Debug'
]
const MIXED = ['Quota', 'Notifications', 'General', 'Chats', 'Project', 'Browser', 'Updates']

const OWN = 'class="this-computer-mark"'
const sectionOf: Record<string, string> = {
  Appearance: 'appearance', Pet: 'pet', 'Keyboard shortcuts': 'keyboard-shortcuts', 'Runtime location': 'backend-location', Voice: 'voice', 'Support & feedback': 'support',
  'External agents': 'agents', Accounts: 'accounts', 'Model providers': 'model-providers', 'Run & permissions': 'run-permissions', Plugins: 'plugins', 'Task sources': 'sources',
  'Knowledge base': 'knowledge', Phone: 'mobile', 'Web access': 'web-access', Skills: 'skills', MCP: 'mcp', 'Transfer settings': 'config-transfer', Debug: 'debug',
  Quota: 'usage', Notifications: 'notifications', General: 'general', Chats: 'conversation', Project: 'projects', Browser: 'browser', Updates: 'about'
}
const open = (host: typeof HERE, title: string) => {
  useWindow.setState({ settingsSection: sectionOf[title] ?? title })
  return main(draw(host))
}
const headed = (page: string) => page.slice(page.indexOf('<section'), page.indexOf('</header>'))

beforeEach(() => {
  connectedWithSettings(HERE)
  connectedWithSettings(BOX)
})

it('has every section in one class, and marks this computer\'s own while another is chosen', () => {
  const page = navigation(draw(BOX))
  expect(titles(page).toSorted()).toEqual([...COMPUTER, ...HOST, ...MIXED].toSorted())
  const marked = page.split('class="settings-nav-item"').slice(1).filter((item) => item.includes(OWN)).map((item) => titles(`class="settings-nav-item"${item}`)[0])
  expect(marked.toSorted()).toEqual(COMPUTER.toSorted())
})

it('says beside a title whose the section is while another computer is chosen', () => {
  for (const title of COMPUTER) {
    const header = headed(open(BOX, title))
    expect(header, title).toContain(`${title.replace('&', '&amp;')}</h2><span id="settings-host" ${OWN}`)
    expect(header, title).not.toContain('configuration-mark')
  }
  for (const title of [...HOST, ...MIXED]) {
    const header = headed(open(BOX, title))
    expect(header, title).toMatch(/<\/h2><span id="settings-host" class="configuration-mark">.*?Computer.*?box/)
    expect(header, title).toContain('settings-host"')
    expect(header, title).not.toContain(OWN)
  }
  for (const title of [...COMPUTER, ...HOST]) expect(open(BOX, title).split('</header>')[1], title).not.toContain(OWN)
})

it('leaves no mark anywhere while this computer is the one chosen, and adds only the choice', () => {
  const chooser = /<div class="settings-place">.*?(?=<nav)/s
  const both = navigation(draw())
  expect(both).toMatch(chooser)
  for (const title of [...COMPUTER, ...HOST, ...MIXED]) {
    const page = open(HERE, title)
    expect(page, title).not.toContain(OWN)
    expect(page, title).not.toContain('configuration-mark')
    expect(page, title).not.toContain('settings-host')
  }
  useWindow.setState({ settingsSection: null })
  tellHosts(told(HERE), told(BOX, 'off', { on: false }))
  // React's own ids count what is drawn before them.
  const plain = (page: string) => page.replace(/_R_\w*_/g, '')
  expect(plain(both).replace(chooser, '')).toBe(plain(navigation(draw())))
})

it('keeps the choice over the list, out of what scrolls', () => {
  const page = navigation(draw(BOX))
  const choice = page.indexOf('Computer: box · Connected')
  expect(page).toContain('Showing')
  expect(choice).toBeGreaterThan(page.indexOf('type="search"'))
  expect(choice).toBeLessThan(page.indexOf('<nav class="settings-groups"'))
})

it('marks this computer\'s sections where it is not connected at all', () => {
  removeHost(HERE)
  tellHosts(told(HERE, 'off', { on: false }), told(BOX), told(THIRD))
  connectedWithSettings(THIRD)
  expect(navigation(draw(BOX))).toContain(OWN)
  expect(navigation(draw(THIRD))).toContain(OWN)
})

it('shows no choice on one computer', () => {
  tellHosts(told(HERE), told(BOX, 'off', { on: false }))
  const page = navigation(draw())
  expect(page).not.toContain('settings-place')
  expect(page).not.toContain('aria-haspopup')
  expect(page).not.toContain(OWN)
})

it('says how a computer out of reach stands in place of its settings, and leads to its row', () => {
  outOfReach(BOX)
  tellHosts(told(HERE), told(BOX, 'interrupted'))
  useWindow.setState({ settingsSection: 'accounts' })
  const page = main(draw(BOX))
  expect(page).toContain('box can’t be reached')
  expect(page).toContain('Connection lost')
  expect(page).toContain('>Details</button>')
  // This computer's own are there whichever it is.
  useWindow.setState({ settingsSection: 'appearance' })
  expect(main(draw(BOX))).not.toContain('can’t be reached')
})

it('keeps this computer\'s rows in a section that has both while the chosen computer is out of reach', () => {
  outOfReach(BOX)
  tellHosts(told(HERE), told(BOX, 'interrupted'))
  for (const [title, own] of [['Quota', 'Percentage display'], ['General', 'Background animations'], ['Chats', 'Auto-translate'], ['Chats', 'Enhance prompt'], ['Project', 'Project icons'], ['Browser', 'Show browser automatically'], ['Updates', 'Desktop version']] as const) {
    const page = open(BOX, title)
    expect(page, title).toContain(own)
    expect(page.split('box can’t be reached'), title).toHaveLength(2)
  }
  expect(open(BOX, 'Chats')).not.toContain('Model for quick tasks')
  expect(open(BOX, 'archived-conversations')).toContain('can’t be reached')
  // Nothing on this tab is the chosen computer's.
  expect(open(BOX, 'Notifications')).not.toContain('can’t be reached')
  expect(open(BOX, 'webhooks')).toContain('can’t be reached')
})

it('shows a computer that has no such section its first one, never this computer\'s', () => {
  connected(HERE, { rpc: fakeCore({}, []).rpc })
  useWindow.setState({ settingsSection: 'accounts' })
  expect(main(draw(BOX))).toMatch(/<h2[^>]*>Accounts</)
  expect(main(draw(HERE))).toMatch(/<h2[^>]*>Quota</)
})

it.each([['webhooks', 'Notifications'], ['danmaku', 'Notifications'], ['storage', 'General'], ['git', 'Updates'], ['window-tray', 'General']])('opens a link to %s on the page that has it', (section, title) => {
  openHostSettings(HERE, section)
  expect(main(draw())).toMatch(new RegExp(`<h2[^>]*>${title}<`))
})

it('says on which computer an account\'s sign-in file cannot be read', () => {
  useWindow.setState({ settingsSection: 'accounts' })
  const page = (host: typeof HERE) => {
    connected(host, {
      rpc: fakeCore({}, ['agent-accounts']).rpc,
      environment: { checks: [{ tool: 'codex', status: 'ok', path: '/bin/codex', version: null, signedIn: null }], searchPath: [], checkedAt: 0 },
      accounts: { accounts: [{ id: 'work', agent: 'codex', label: null, email: null, plan: null, signedIn: false, signInUnreadable: true, createdAt: 0 }], active: {}, autoSwitch: false }
    })
    return main(draw(host))
  }
  expect(page(HERE)).toContain('File encryption software on this computer may be blocking it')
  expect(page(BOX)).toContain('File encryption software on box may be blocking it')
})
