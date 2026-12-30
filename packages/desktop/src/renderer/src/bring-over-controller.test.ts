import { beforeEach, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { ExternalSessionRef, type Environment, type ExternalSession, type WorkbenchPreview } from '@antumi/protocol'

vi.hoisted(() => vi.stubGlobal('window', { antumi: undefined, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {} }))

import { bringSources, HISTORY } from './bring-over'
import { bringOver, openBringSource, tickBringProject, useBringOver } from './bring-over-controller'
import { loadExternalSessions, useExternalSessions } from './external-sessions'
import { setHostPreference, useHostPreferences } from './host-preferences'
import { registerHost } from './hosts'
import { usePreferences } from './preferences'
import { SetupProgress } from './setup-progress'
import { chat, connected, fakeCore, HERE } from './test-two-hosts'
import { useWindow } from './window-store'

const environment: Environment = { checks: [{ tool: 'claude', status: 'ok', signedIn: true, version: '1.0.0', path: '/bin/claude' }], checkedAt: 0, searchPath: [] }
const session = (sessionId: string, project: string): ExternalSession => ({
  agent: 'claude', sessionId, cwd: project, projectGroupPath: project, title: sessionId, firstPrompt: '', startedAt: 0, updatedAt: Date.now(), status: 'new', conversationId: null, problem: null
})
const sessions = ['a1', 'a2', 'a3'].map((id, index) => ({ ...session(id, '/app'), updatedAt: Date.now() - index * 1000 }))
const preview: WorkbenchPreview = { remote: 0, unread: [], projects: [
  { path: '/app', name: 'App', status: 'new', setup: { command: 'pnpm i', variables: [], problem: null }, sessions },
  { path: '/quiet', name: 'Quiet', status: 'new', setup: null, sessions: [] }
] }
const workbenches = [{ id: 'orca', name: 'Orca', directory: '/orca' }, { id: 't3code', name: 'T3 Code', directory: '/t3' }]
const Asked = z.object({ sessions: z.array(ExternalSessionRef) })
const ids = (params: unknown) => Asked.parse(params).sessions.map((each) => each.sessionId)

// Registered before its stores are asked for: those of an unknown host are not kept.
registerHost(HERE)
const store = useBringOver.of(HERE)
const sources = () => bringSources({ workbenches, previews: {}, sessions, handled: useHostPreferences.of(HERE).getState().broughtOver, usable: () => true, now: Date.now() }) ?? []

function start(answers: Parameters<typeof fakeCore>[0]) {
  const core = fakeCore({
    'workbenchImports.preview': () => preview,
    'workbenchImports.import': () => ({ projects: ['/app', '/quiet'], setups: [], failed: [] }),
    'sessionImports.import': (params) => ({ conversations: ids(params).map((id) => chat(Number(id.slice(1)), id)) }),
    ...answers
  }, ['workbench-import', 'session-import'])
  connected(HERE, { rpc: core.rpc, environment })
  return core
}

beforeEach(() => {
  store.setState(store.getInitialState(), true)
  store.setState({ workbenches })
  setHostPreference(HERE, 'broughtOver', [])
  usePreferences.setState({ setup: SetupProgress.parse({ status: 'active' }) })
  useExternalSessions.of(HERE).setState({ sessions, sources: undefined, loading: false })
  useWindow.setState({ error: null })
})

it.each(['open', 'import'])('only requests history project details on explicit %s', async (action) => {
  const core = start({ 'sessionImports.list': (params) => z.object({ discoverOnly: z.literal(true) }).safeParse(params).success
    ? { sessions: [], sources: ['claude'] } : { sessions } })
  await loadExternalSessions(HERE)
  const state = useExternalSessions.of(HERE).getState()
  const list = bringSources({
    workbenches: [], previews: {}, sessions: state.sessions, historyAgents: state.sources,
    handled: [], usable: () => true, now: Date.now()
  })
  const source = list?.[0]
  if (!source) throw new Error('Missing history source')
  expect(source).toMatchObject({ id: HISTORY, agents: ['claude'], projects: null })
  expect(core.params('sessionImports.list')).toEqual([{ discoverOnly: true }])
  if (action === 'open') {
    await openBringSource(HERE, source)
    expect(useExternalSessions.of(HERE).getState()).toMatchObject({ sessions, sources: undefined })
    expect(core.params('sessionImports.import')).toHaveLength(0)
  } else {
    await bringOver(HERE, [source])
    expect(core.params('sessionImports.import').map(ids)).toEqual([['a3', 'a2', 'a1']])
  }
  expect(core.params('sessionImports.list')).toEqual([{ discoverOnly: true }, {}])
})

it('brings a project found in several places once, and leaves its setup command behind', async () => {
  const core = start({ 'workbenchImports.preview': (params) => JSON.stringify(params).includes('orca') ? preview : { ...preview, projects: [] } })
  await bringOver(HERE, sources())
  expect(core.params('workbenchImports.import')).toEqual([{ id: 'orca', projects: ['/app', '/quiet'], setups: [] }])
  expect(core.params('sessionImports.import').map(ids)).toEqual([['a3', 'a2', 'a1']])
  const { outcome, running } = store.getState()
  expect(running).toBeNull()
  expect(outcome).toMatchObject({ projects: 2, sessions: 3, setups: [{ name: 'Orca', count: 1 }], unread: [], missed: 0 })
  expect(outcome?.recent).toHaveLength(1)
  expect(outcome?.recent[0]?.sessionId).toBe('a1')
  expect(outcome?.recent[0]?.conversationId).not.toBeNull()
  expect(useExternalSessions.of(HERE).getState().sessions?.every((each) => each.status === 'imported')).toBe(true)
  expect(usePreferences.getState().setup.sessionChoice).toBe('resumed')
  expect(sources()).toEqual([])
})

it('does not let the histories make up for what an app has just brought', async () => {
  // Seven in one project and one in another: the app brings five, and the histories only those same.
  const many = [...Array(7).keys()].map((index) => ({ ...session(`a${index + 1}`, '/app'), updatedAt: Date.now() - (index + 1) * 1000 }))
  const other = { ...session('b9', '/once'), updatedAt: Date.now() - 1500 }
  const came = new Set<string>()
  const core = start({
    'workbenchImports.preview': (params) => ({ ...preview, projects: JSON.stringify(params).includes('orca') ? [{ path: '/app', name: 'App', status: 'new', setup: null, sessions: many }] : [] }),
    'sessionImports.list': () => ({ sessions: [...many, other].map((each) => ({ ...each, status: came.has(each.sessionId) ? 'imported' : 'new' })) }),
    'sessionImports.import': (params) => {
      ids(params).forEach((id) => came.add(id))
      return { conversations: ids(params).map((id) => chat(Number(id.slice(1)), id)) }
    }
  })
  await bringOver(HERE, bringSources({ workbenches, previews: {}, sessions: [], historyAgents: ['claude'], handled: [], usable: () => true, now: Date.now() }) ?? [])
  expect(core.params('sessionImports.import').map(ids)).toEqual([['a5', 'a4', 'a3', 'a2', 'a1']])
  expect(store.getState().outcome).toMatchObject({ sessions: 5, missed: 0 })
})

it('goes on past a session that cannot be brought, saying how many were left', async () => {
  start({ 'sessionImports.import': (params) => ids(params).includes('a2') ? new Error('empty') : { conversations: ids(params).map((id) => chat(Number(id.slice(1)), id)) } })
  await bringOver(HERE, sources().filter(({ id }) => id === HISTORY))
  expect(store.getState().outcome).toMatchObject({ sessions: 2, missed: 1 })
  expect(useWindow.getState().error).toBeNull()
})

it('brings nothing of a project the user unticked, wherever it is found', async () => {
  const core = start({})
  tickBringProject(HERE, { path: '/app', name: 'App', isNew: true, sessions, hasSetup: true, usual: true }, false)
  await bringOver(HERE, sources())
  expect(core.params('workbenchImports.import')[0]).toEqual({ id: 'orca', projects: ['/quiet'], setups: [] })
  expect(core.methods()).not.toContain('sessionImports.import')
})

it('names an app it could not read and offers it again, and keeps the list when none could be', async () => {
  start({ 'workbenchImports.preview': () => ({ projects: [], remote: 0, unread: ['/orca/profile'] }) })
  await bringOver(HERE, sources())
  expect(store.getState().outcome).toMatchObject({ sessions: 3, unread: ['Orca', 'T3 Code'] })
  expect(useHostPreferences.of(HERE).getState().broughtOver).toEqual([HISTORY])
  store.setState({ outcome: null })
  start({ 'workbenchImports.preview': () => new Error('unreadable') })
  await bringOver(HERE, sources().filter(({ id }) => id !== HISTORY))
  expect(store.getState()).toMatchObject({ outcome: null, running: null })
  expect(useWindow.getState().error).toContain('unreadable')
})
