import { expect, it } from 'vitest'
import type { ExternalSession, WorkbenchPreview } from '@antumi/protocol'
import { bringSources, HISTORY, historyProjects, isPicked, isTicked, pickedProjects, tickSource, workbenchProjects, type BringSource } from './bring-over'

const DAY = 24 * 60 * 60 * 1000
const NOW = 100 * DAY
const session = (sessionId: string, project: string, daysAgo: number, change: Partial<ExternalSession> = {}): ExternalSession => ({
  agent: 'claude', sessionId, cwd: project, projectGroupPath: project, title: sessionId, firstPrompt: '', startedAt: 0, updatedAt: NOW - daysAgo * DAY,
  status: 'new', conversationId: null, problem: null, ...change
})
const several = (count: number, project: string, daysAgo = 1) => Array.from({ length: count }, (_, index) => session(`${project}-${index}`, project, daysAgo + index))
const choices = { off: [], projects: {} }

it('ticks the projects worked in often, at most five sessions of each, and lists the others unticked', () => {
  const projects = historyProjects([...several(7, '/app'), ...several(2, '/once'), ...several(3, '/api', 2)], () => true)
  expect(projects.map(({ path, usual, sessions }) => [path, usual, sessions.length])).toEqual([['/app', true, 5], ['/once', false, 2], ['/api', true, 3]])
  expect(projects[0]?.sessions[0]?.sessionId).toBe('/app-0')
})

it('does not take a folder outside git for a project, and offers the latest few when none stands out', () => {
  const loose = several(4, '/home').map((each) => ({ ...each, projectGroupPath: undefined }))
  expect(historyProjects([...loose, ...several(3, '/app')], () => true).filter((project) => project.usual).map(({ path }) => path)).toEqual(['/app'])
  const few = historyProjects(['/a', '/b', '/c', '/d'].map((path, index) => session(path, path, index)), () => true)
  expect(few.filter((project) => project.usual).map(({ path }) => path)).toEqual(['/a', '/b', '/c'])
})

it('leaves out sessions already here, whose folder is gone or whose agent cannot go on with them', () => {
  const sessions = [session('here', '/a', 1, { status: 'imported' }), session('gone', '/b', 1, { problem: 'missing-cwd' }), session('off', '/c', 1, { agent: 'codex' })]
  expect(historyProjects(sessions, (agent) => agent !== 'codex')).toEqual([])
})

it('takes the projects of another app that are still there, with the last month of their sessions', () => {
  const preview: WorkbenchPreview = { remote: 0, unread: [], projects: [
    { path: '/app', name: 'App', status: 'new', setup: { command: 'pnpm i', variables: [], problem: null }, sessions: [session('old', '/app', 31), session('new', '/app', 2)] },
    { path: '/known', name: 'Known', status: 'added', setup: { command: 'x', variables: [], problem: 'configured' }, sessions: [] },
    { path: '/gone', name: 'Gone', status: 'missing', setup: null, sessions: [] }
  ] }
  expect(workbenchProjects(preview, () => true, NOW).map(({ path, isNew, hasSetup, sessions }) => [path, isNew, hasSetup, sessions.map((each) => each.sessionId)]))
    .toEqual([['/app', true, true, ['new']], ['/known', false, false, []]])
})

it('waits for both searches, and offers nothing that was dealt with before', () => {
  const found = { workbenches: [{ id: 'orca', name: 'Orca', directory: '/orca' }], previews: {}, sessions: several(3, '/app'), handled: [], usable: () => true, now: NOW }
  expect(bringSources({ ...found, workbenches: null })).toBeNull()
  expect(bringSources({ ...found, sessions: null })).toBeNull()
  expect(bringSources(found)?.map(({ id, projects }) => [id, projects?.length])).toEqual([['orca', undefined], [HISTORY, 1]])
  expect(bringSources({ ...found, handled: ['orca', HISTORY] })).toEqual([])
  expect(bringSources({ ...found, sessions: [] })?.map(({ id }) => id)).toEqual(['orca'])
})

it('unticks a project in every source, and ticks those of a source again with it', () => {
  const projects = historyProjects([...several(3, '/app'), ...several(3, '/api')], () => true)
  const source: BringSource = { id: HISTORY, name: null, agents: ['claude'], projects }
  const none = { off: [], projects: { '/app': false, '/api': false, '/elsewhere': false } }
  expect(pickedProjects(projects, { off: [], projects: { '/app': false } }).map(({ path }) => path)).toEqual(['/api'])
  expect(isTicked(source, choices)).toBe(true)
  expect(isTicked(source, none)).toBe(false)
  expect(tickSource(source, true, none)).toEqual({ off: [], projects: { '/elsewhere': false } })
  expect(isTicked(source, tickSource(source, false, choices))).toBe(false)
  expect(projects.every((project) => isPicked(project, choices))).toBe(true)
})
