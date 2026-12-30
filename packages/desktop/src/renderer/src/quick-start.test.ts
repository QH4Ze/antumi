import { container, elements, handler } from './test-dom'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentProfile } from '@antumi/protocol'
import { OverviewQuickStart } from './components/OverviewQuickStart'
import { openOverviewChat } from './core-store'
import { useHostPreferences } from './host-preferences'
import { HostScope } from './host-scope'
import type { CoreState } from './host-store'
import { coreOf, removeHost } from './hosts'
import { setLocale } from './i18n'
import { useInitialMessages } from './initial-messages'
import { defaultStartAgent, startableAgents, startNamesMode, startWithAgent } from './quick-start'
import { byId, chat, connected, fakeCore, HERE, uuid } from './test-two-hosts'
import { useWindow } from './window-store'

const FEATURES = ['agent-profiles', 'chat-options', 'agent-permissions', 'read-only-by-instruction', 'deferred-conversation-start', 'deferred-workspace']
const agent = (n: number, name: string, patch: object = {}) => AgentProfile.parse({ id: uuid(n), name, agent: 'claude', capability: 'develop', archivedAt: null, createdAt: n, updatedAt: n, ...patch })
const settings = (defaultPermissionMode: string | null): Partial<CoreState> => {
  const state = coreOf(HERE).getState()
  return { chatSettingsStatus: 'ready', chatSettings: { ...(state.chatSettings ?? Object.assign({})), defaultPermissionMode } }
}

beforeEach(() => {
  setLocale('en')
  useWindow.setState(useWindow.getInitialState(), true)
  useInitialMessages.setState({}, true)
})
afterEach(() => {
  useHostPreferences.of(HERE).setState({ pinnedAgentIds: [], overviewAgentId: null })
  removeHost(HERE)
})

describe('whom to start with', () => {
  const [old, latest, archived, channel] = [agent(1, 'Old'), agent(2, 'Latest'), agent(3, 'Archived', { archivedAt: 1 }), agent(4, 'Channel', { audience: 'channels' })]
  const profiles = byId(old, latest, archived, channel)

  it('offers the user\'s own, the pinned ones first, and none put away or made for a chat platform', () => {
    expect(startableAgents(profiles, []).map((each) => each.name)).toEqual(['Latest', 'Old'])
    expect(startableAgents(profiles, [archived.id, old.id, channel.id]).map((each) => each.name)).toEqual(['Old', 'Latest'])
  })

  it('starts on the one used last while it is still there, else the first', () => {
    const offered = startableAgents(profiles, [old.id])
    expect(defaultStartAgent(offered, latest.id)?.name).toBe('Latest')
    expect(defaultStartAgent(offered, archived.id)?.name).toBe('Old')
    expect(defaultStartAgent([], latest.id)).toBeNull()
  })
})

describe('which mode the start names', () => {
  it('leaves to core what it reads off the agent, and names only the default for new conversations', () => {
    expect(startNamesMode(agent(1, 'A'), FEATURES)).toBe(true)
    expect(startNamesMode(agent(1, 'A', { permissions: { mode: 'bypass' } }), FEATURES)).toBe(false)
    expect(startNamesMode(agent(1, 'A', { capability: 'readOnly' }), FEATURES)).toBe(false)
  })

  it('names those an older core does not read', () => {
    expect(startNamesMode(agent(1, 'A', { permissions: { mode: 'bypass' } }), ['chat-options'])).toBe(true)
    expect(startNamesMode(agent(1, 'A', { capability: 'readOnly' }), ['chat-options'])).toBe(true)
    expect(startNamesMode(agent(1, 'A'), [])).toBe(false)
  })
})

describe('a start', () => {
  const made = chat(9, 'New', { profile: agent(1, 'Reviewer') })
  const core = (answers = {}) => fakeCore({ 'conversations.create': () => made, 'conversations.continue': () => made, 'conversations.send': () => ({ ok: true }), ...answers }, FEATURES)

  it('sends the agent, no project and the default mode, and shows the chat before the agent is up', async () => {
    const { rpc, params } = core()
    connected(HERE, { rpc, agentProfiles: byId(agent(1, 'Reviewer', { model: 'opus' })) })
    coreOf(HERE).setState(settings('acceptEdits'))
    expect(await startWithAgent(HERE, uuid(1), 'Look at this', openOverviewChat)).toBe(true)
    expect(params('conversations.create')).toEqual([{ agent: 'claude', profileId: uuid(1), projectPaths: [], allowBypass: true, deferStart: true, deferWorkspace: true, permissionMode: 'acceptEdits' }])
    expect(useWindow.getState()).toMatchObject({ overviewOpen: true, overviewChat: { id: uuid(9) }, selectedConversationId: null })
    await vi.waitFor(() => expect(params('conversations.send')).toEqual([expect.objectContaining({ id: uuid(9), text: 'Look at this' })]))
  })

  it('waits for the default mode to be read, and starts nothing where it cannot be', async () => {
    const { rpc, methods } = core()
    connected(HERE, { rpc, agentProfiles: byId(agent(1, 'Reviewer')), chatSettingsStatus: 'loading' })
    const starting = startWithAgent(HERE, uuid(1), 'Hi', () => {})
    await Promise.resolve()
    expect(methods()).not.toContain('conversations.create')
    coreOf(HERE).setState({ chatSettingsStatus: 'failed' })
    expect(await starting).toBe(false)
    expect(methods()).not.toContain('conversations.create')
    expect(useWindow.getState().error).toContain('default permission mode')
  })

  it('keeps what was typed when it fails, and remembers the agent once one starts', async () => {
    let fail = true
    const { rpc } = core({ 'conversations.create': () => (fail ? new Error('no room') : made) })
    connected(HERE, { rpc, agentProfiles: byId(agent(1, 'Reviewer', { permissions: { mode: 'ask' } }), agent(2, 'Writer')) })
    useHostPreferences.of(HERE).setState({ pinnedAgentIds: [uuid(1)] })
    const page = container()
    const root = createRoot(page.element)
    act(() => root.render(createElement(HostScope, { host: HERE }, createElement(OverviewQuickStart))))
    const input = () => {
      const found = elements(page.node, (each) => each.getAttribute('aria-label') === 'First message of a new conversation')[0]
      if (!found) throw new Error('no input')
      return found
    }
    const form = elements(page.node, (each) => each.getAttribute('class') === 'overview-start')[0]
    if (!form) throw new Error('no form')
    const submit = () => act(async () => { handler(form, 'onSubmit')({ preventDefault() {} }); await new Promise((done) => setTimeout(done, 0)) })
    expect(input().getAttribute('placeholder')).toBe('Message Reviewer to start a new conversation')
    act(() => handler(input(), 'onChange')({ target: { value: 'Hello' } }))
    await submit()
    expect(useWindow.getState()).toMatchObject({ overviewChat: null, error: expect.stringContaining('no room') })
    expect(useHostPreferences.of(HERE).getState().overviewAgentId).toBeNull()
    fail = false
    await submit()
    expect(useWindow.getState().overviewChat).toEqual({ id: uuid(9) })
    expect(useHostPreferences.of(HERE).getState().overviewAgentId).toBe(uuid(1))
    act(() => root.unmount())
  })
})
