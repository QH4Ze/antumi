import './test-dom'
import { createElement, type FunctionComponent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StateCreator } from 'zustand'
import { AgentProfile, createRpcClient, Task, type RpcConnection, type SourceDescriptor } from '@antumi/protocol'
import packageJson from '../../../package.json'
import { AgentsView } from './components/AgentProfiles'
import { ConversationDraft } from './components/ConversationDraft'
import { DiscussionDraft } from './components/DiscussionDraft'
import { NewTaskDialog } from './components/NewTaskDialog'
import { SettingsPage } from './components/SettingsPage'
import { openQuickAdd, TaskQuickAdd } from './components/TaskQuickAdd'
import { WorktreeManager } from './components/WorktreeManager'
import { setLocale } from './i18n'
import { useHostPreferences } from './host-preferences'
import { setPreference } from './preferences'
import { usePreferences } from './preferences'
import { renderToStaticMarkup, TEST_HOST, testCore } from './test-host'
import { useWindow } from './window-store'

// Where a host is chosen, a window on one host shows no choice and looks as it did before there was
// one: these were taken then.

vi.hoisted(() => { process.env.TZ = 'UTC' })

vi.mock('zustand', async (importOriginal) => {
  const zustand = await importOriginal<typeof import('zustand')>()
  const live = <T>(initializer: StateCreator<T>) => {
    const store = zustand.create(initializer)
    return Object.assign((selector?: (state: T) => unknown) => selector ? selector(store.getState()) : store.getState(), store)
  }
  return { ...zustand, create: <T>(initializer?: StateCreator<T>) => initializer ? live(initializer) : live }
})
vi.mock('./components/MarkdownEditor', () => ({
  MarkdownEditor: ({ value }: { value: string }) => createElement('textarea', { defaultValue: value })
}))

const NOW = Date.UTC(2026, 11, 23, 4)
const id = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`
const profile = AgentProfile.parse({ id: id(80), name: 'Reviewer', description: '', instructions: '', agent: 'claude', archivedAt: null, createdAt: 1, updatedAt: 1 })
const task = Task.parse({
  id: id(1), title: 'Task', details: '', status: 'pending', repos: [{ path: '/code/app', baseBranch: 'main', branch: null, worktreePath: null }], dependsOn: [], agent: 'claude', createdAt: 1, updatedAt: 1
})
const source: SourceDescriptor = {
  provider: 'jira', name: 'Jira', settings: [{ key: 'site', type: 'url', label: 'Jira site', required: false }],
  instances: [{ instance: 'default', enabled: true, settings: {}, credential: { configured: false, source: null, account: null } }]
}
const FEATURES = [
  'agent-accounts', 'agent-profiles', 'agent-proxy', 'attachment-sweep', 'browser', 'chat-commands', 'chat-images', 'chat-options', 'coding-rules', 'config-transfer',
  'conversation-archive', 'conversation-worktrees', 'discussion-attachments', 'discussion-formats', 'discussion-requirements', 'discussions', 'environment', 'keep-awake',
  'knowledge-base', 'mcp-servers', 'mobile', 'model-providers', 'plugins', 'provider-selection-v2', 'session-import', 'skills-library', 'squads', 'task-profiles',
  'web-access', 'webhook-notices', 'wire-log', 'workbench-import', 'worktrees'
]

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.spyOn(Math, 'random').mockReturnValue(0)
  setLocale('en')
  const rpc: RpcConnection = { ...createRpcClient(() => {}), features: FEATURES, close: () => {}, closed: new Promise(() => {}) }
  testCore.setState({
    ...testCore.getInitialState(), connection: 'connected', rpc, sources: [source], plugins: [], modelProviders: [],
    tasks: { [task.id]: task }, agentProfiles: { [profile.id]: profile },
    chatSettings: { promptSuggestions: true, userTodos: true, maxConcurrentAgents: 5, defaultPermissionMode: null, isolatedHistory: false }, chatSettingsStatus: 'ready',
    environment: { checkedAt: 1, searchPath: [], checks: [
      { tool: 'git', status: 'ok', version: '2.50.0', path: '/usr/bin/git', signedIn: null },
      { tool: 'claude', status: 'ok', version: '2.0.0', path: '/bin/claude', signedIn: true },
      { tool: 'codex', status: 'ok', version: '1.0.0', path: '/bin/codex', signedIn: true }
    ] }
  }, true)
  usePreferences.setState(usePreferences.getInitialState(), true)
  useHostPreferences.of(TEST_HOST).setState(useHostPreferences.of(TEST_HOST).getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
})
afterEach(() => {
  testCore.setState(testCore.getInitialState(), true)
  useWindow.setState(useWindow.getInitialState(), true)
  vi.restoreAllMocks()
  vi.useRealTimers()
})

// One element a line, so a difference reads as one, with an icon's drawing left out. React's ids tell
// where in the tree of components one was made: they are counted instead.
function draw<P extends object>(component: FunctionComponent<P>, props: P): string {
  const ids: string[] = []
  const counted = (id: string) => `id${(ids.includes(id) ? ids : (ids.push(id), ids)).indexOf(id)}`
  return renderToStaticMarkup(createElement(component, props))
    .replace(/(<svg[^>]*>).*?<\/svg>/gs, '$1').replaceAll('><', '>\n<').replaceAll(packageJson.version, '<version>').replace(/_R_\w+?_(?=\W|-)/g, counted)
}

describe('a window on one host', () => {
  it('draws the settings navigation as before', () => {
    expect(draw(SettingsPage, {}).split('<main')[0]).toMatchSnapshot()
  })

  it.each(['notifications', 'webhooks', 'general', 'about', 'usage'])('draws the settings page %s as before', (settingsSection) => {
    useWindow.setState({ settingsSection })
    expect(draw(SettingsPage, {}).split('<main')[1]).toMatchSnapshot()
  })

  it.each(['profiles', 'squads', 'discussions'] as const)('draws the agents page %s as before', (agentProfilesTab) => {
    useWindow.setState({ section: 'squads', agentProfilesTab })
    expect(draw(AgentsView, {})).toMatchSnapshot()
  })

  it('draws the worktrees page as before', () => {
    expect(draw(WorktreeManager, {})).toMatchSnapshot()
  })

  it('draws the new conversation page as before', () => {
    setPreference('firstThingsHidden', true)
    useWindow.setState({ section: 'conversations', conversationDraft: true, conversationDraftHost: TEST_HOST, conversationDraftProjects: { paths: ['/code/app'] } })
    expect(draw(ConversationDraft, {})).toMatchSnapshot()
  })

  it('draws the new group chat page as before', () => {
    useWindow.setState({ section: 'conversations', conversationDraft: true, conversationDraftHost: TEST_HOST, conversationDraftMode: 'group' })
    expect(draw(DiscussionDraft, { from: null })).toMatchSnapshot()
  })

  it('draws the new task dialog as before', () => {
    useWindow.setState({ newTaskOpen: true, newTaskHost: TEST_HOST, newTaskDraft: { title: 'A task', repos: ['/code/app'], agent: 'claude' } })
    expect(draw(NewTaskDialog, {})).toMatchSnapshot()
  })

  it('draws the quick add as before', () => {
    openQuickAdd(TEST_HOST)
    expect(draw(TaskQuickAdd, { onCreated: () => {} })).toMatchSnapshot()
  })
})
